/**
 * Lobby beacon: newcomer discovery that does not depend on Gun.
 *
 * Brand-new and guest users have an empty Connection Library, so the only
 * way they learned about online peers was the Global Cell presence beacons
 * on the public Gun relays. When every relay is down (Dec 2026: relay.peer.ooo,
 * gun.eco and e2e.we-share.io all refused connections), newcomers heard
 * nobody and could only join through an invite link.
 *
 * The lobby uses the PeerJS signaling server the mesh is already on:
 *
 *   - A few fixed lobby ids (`swarm-lobby-v1-0` … `-3`) exist on the signaling
 *     server. Any online node may hold one: the first node to register an id
 *     owns it until it lets go or leaves, and the server frees it then.
 *   - A node with fewer than `LOBBY_TARGET_LINKS` links opens a short-lived
 *     probe peer, connects to every lobby id it does not hold, sends its real
 *     mesh peer id and gets the holder's real peer id back, with some of the
 *     peers the holder is connected to. It dials the holder and a few of those
 *     through `dialViaBus` (backoff and cooldowns apply), only while
 *     Auto-connect is on, so newcomers spread out instead of all hanging off
 *     the holder.
 *   - Isolated nodes also hold a lobby id, so two newcomers find each other.
 *   - A connected holder steps aside after `LOBBY_HOLD_MS` and rests, so the
 *     first node online is not everybody's first contact for good. It asks the
 *     other holders first and goes only when one promises to stay, so holders
 *     cannot all leave at once, however slowly their messages travel.
 *
 * Only the probing side dials; a holder just answers.
 */

import { DEFAULT_ICE_SERVERS } from './iceServers';
import { getSwarmMeshStandalone } from './swarmMesh.standalone';

export const LOBBY_SLOT_COUNT = 4;
export const LOBBY_ID_PREFIX = 'swarm-lobby-v1-';
/** Tick that checks the mesh state and schedules claims and probes. */
export const LOBBY_TICK_MS = 5_000;
/** An isolated node probes the lobby this often. */
export const LOBBY_PROBE_INTERVAL_MS = 15_000;
/** A connected node that holds no slot tries to claim one this often. */
export const LOBBY_CLAIM_INTERVAL_CONNECTED_MS = 60_000;
/** Below this many links a node keeps asking the lobby for more peers. */
export const LOBBY_TARGET_LINKS = 3;
/** First wait between probes of a node with too few links; doubles until its number of links changes. */
export const LOBBY_PROBE_INTERVAL_CONNECTED_MS = 60_000;
export const LOBBY_PROBE_INTERVAL_MAX_MS = 10 * 60_000;
/** A connected holder lets somebody else take over after this long. */
export const LOBBY_HOLD_MS = 3 * 60_000;
/** After stepping aside a node leaves the slots to others for this long. */
export const LOBBY_REST_MS = 2 * 60_000;
/** A holder who promised to stay keeps its slot this long: until the other may be back. */
export const LOBBY_COVER_MS = LOBBY_REST_MS + LOBBY_CLAIM_INTERVAL_CONNECTED_MS;
/** Connected peers a holder names in its answer. */
export const LOBBY_SHARED_PEERS = 8;
/** Peers dialed from one probe, holders included. */
export const LOBBY_DIALS_PER_PROBE = 5;
/** Of those, how many may come from one holder's list. */
export const LOBBY_DIALS_PER_LIST = 3;
/** An isolated node that holds no slot retries this often. */
export const LOBBY_CLAIM_INTERVAL_ISOLATED_MS = 20_000;
/** A probe peer is torn down after this long. */
export const LOBBY_PROBE_TTL_MS = 10_000;

const LOG = '[Lobby]';

export function lobbySlotId(index: number): string {
  return `${LOBBY_ID_PREFIX}${index}`;
}

export interface LobbyHello {
  type: 'lobby-hello';
  peerId: string;
  /** Peers the holder is connected to. Absent from older versions. */
  peers?: string[];
  /** From a holder that wants to step aside: will you stay? */
  leaving?: boolean;
  /** The answer to `leaving`. Absent from older versions, which never let go. */
  covers?: boolean;
}

const PEER_ID = /^peer-[A-Za-z0-9_-]{4,64}$/;

/** Parse a lobby hello; anything else (or a malformed id) is ignored. */
export function parseLobbyHello(raw: unknown): LobbyHello | null {
  let msg: unknown = raw;
  if (typeof raw === 'string') {
    try { msg = JSON.parse(raw); } catch { return null; }
  }
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as { type?: unknown; peerId?: unknown; peers?: unknown; leaving?: unknown; covers?: unknown };
  if (m.type !== 'lobby-hello' || typeof m.peerId !== 'string') return null;
  if (!PEER_ID.test(m.peerId)) return null;
  const hello: LobbyHello = { type: 'lobby-hello', peerId: m.peerId };
  if (Array.isArray(m.peers)) {
    const valid = m.peers.slice(0, LOBBY_SHARED_PEERS).filter((id): id is string => typeof id === 'string' && PEER_ID.test(id));
    hello.peers = [...new Set(valid)];
  }
  if (m.leaving === true) hello.leaving = true;
  if (typeof m.covers === 'boolean') hello.covers = m.covers;
  return hello;
}

function shuffled<T>(items: T[], random: () => number = Math.random): T[] {
  const order = [...items];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Slots to try claiming: every free one in random order when isolated, else one. */
export function slotsToClaim(isolated: boolean, random: () => number = Math.random): number[] {
  const order = shuffled(Array.from({ length: LOBBY_SLOT_COUNT }, (_, i) => i), random);
  return isolated ? order : order.slice(0, 1);
}

// ── PeerJS glue ───────────────────────────────────────────────────────

interface LobbyConn {
  peer: string;
  open?: boolean;
  on(event: 'open' | 'close' | 'error', fn: () => void): void;
  on(event: 'data', fn: (data: unknown) => void): void;
  send(data: unknown): void;
  close(): void;
}

interface LobbyPeer {
  destroyed?: boolean;
  on(event: 'open' | 'close' | 'disconnected', fn: () => void): void;
  on(event: 'error', fn: (err: { type?: string }) => void): void;
  on(event: 'connection', fn: (conn: LobbyConn) => void): void;
  connect(id: string, options?: Record<string, unknown>): LobbyConn;
  destroy(): void;
}

export type LobbyPeerFactory = (id: string) => Promise<LobbyPeer>;

export interface LobbyMesh {
  getPhase(): string;
  getPeerId(): string;
  getConnectedPeerIds(): string[];
  getSignalingEndpoint(): { id: string };
  isBlocked(id: string): boolean;
  isAutoConnectEnabled(): boolean;
  dialViaBus(id: string, source?: 'exchange' | 'manual'): boolean;
}

async function defaultPeerFactory(id: string): Promise<LobbyPeer> {
  const Peer = (await import('peerjs')).default;
  const { host, port, secure, path } = getSwarmMeshStandalone().getSignalingEndpoint();
  // Same ICE servers as the mesh, so networks that need its TURN can still reach the lobby.
  return new Peer(id, { debug: 0, host, port, secure, path, config: { iceServers: DEFAULT_ICE_SERVERS } }) as unknown as LobbyPeer;
}

export class LobbyBeacon {
  private timer: ReturnType<typeof setInterval> | null = null;
  private held: { slot: number; peer: LobbyPeer; server: string; since: number } | null = null;
  private claiming = false;
  private probing = false;
  private nextClaimAt = 0;
  private nextProbeAt = 0;
  /** Next wait between probes while connected to a few peers only. */
  private probeWait = LOBBY_PROBE_INTERVAL_CONNECTED_MS;
  private lastLinks = 0;
  /** We stepped aside: leave the slots to others until then. */
  private restUntil = 0;
  /** We promised a holder who left that we stay. */
  private coverUntil = 0;
  /** The probe under way also asks the other holders whether we may leave. */
  private asking = false;

  constructor(
    private readonly mesh: () => LobbyMesh = () => getSwarmMeshStandalone(),
    private readonly makePeer: LobbyPeerFactory = defaultPeerFactory,
    private readonly now: () => number = () => Date.now(),
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), LOBBY_TICK_MS);
    this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.release('stopping');
  }

  /** Slot this node holds, or null (for diagnostics and tests). */
  heldSlot(): number | null {
    return this.held?.slot ?? null;
  }

  tick(): void {
    let mesh: LobbyMesh;
    try { mesh = this.mesh(); } catch { return; }
    if (mesh.getPhase() !== 'online' || !mesh.getPeerId()) {
      this.release('mesh not online');
      return;
    }
    // Slots belong to one signaling server: follow the mesh when it changes.
    if (this.held && this.held.server !== mesh.getSignalingEndpoint().id) {
      this.release('the mesh changed servers');
      this.nextClaimAt = 0;
    }
    const links = mesh.getConnectedPeerIds().length;
    const isolated = links === 0;
    const t = this.now();
    if (links !== this.lastLinks) {
      this.lastLinks = links;
      this.probeWait = LOBBY_PROBE_INTERVAL_CONNECTED_MS;
      // Just cut off: ask now. Newly connected: give the mesh a moment to introduce us first.
      this.nextProbeAt = isolated ? t : t + this.probeWait;
    }
    if (!this.held && !this.claiming && t >= this.nextClaimAt && (isolated || t >= this.restUntil)) {
      this.nextClaimAt = t + (isolated ? LOBBY_CLAIM_INTERVAL_ISOLATED_MS : LOBBY_CLAIM_INTERVAL_CONNECTED_MS);
      void this.claim(slotsToClaim(isolated));
    }
    // Holding a slot only answers; looking for more peers dials, so it follows Auto-connect.
    const wantsPeers = links < LOBBY_TARGET_LINKS && mesh.isAutoConnectEnabled();
    if ((wantsPeers || this.isDueToStepAside(links)) && !this.probing && t >= this.nextProbeAt) {
      this.nextProbeAt = t + (isolated ? LOBBY_PROBE_INTERVAL_MS : wantsPeers ? this.probeWait : LOBBY_PROBE_INTERVAL_CONNECTED_MS);
      void this.probe();
    }
  }

  private isDueToStepAside(links: number): boolean {
    return links > 0 && this.held !== null && this.now() >= this.coverUntil && this.now() - this.held.since >= LOBBY_HOLD_MS;
  }

  private async claim(slots: number[]): Promise<void> {
    this.claiming = true;
    try {
      for (const slot of slots) {
        if (!this.timer || this.held) return;
        if (await this.tryHold(slot)) return;
      }
    } finally {
      this.claiming = false;
    }
  }

  private async tryHold(slot: number): Promise<boolean> {
    const server = this.mesh().getSignalingEndpoint().id;
    let peer: LobbyPeer;
    try { peer = await this.makePeer(lobbySlotId(slot)); } catch { return false; }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (!ok) { try { peer.destroy(); } catch { /* ignore */ } }
        resolve(ok);
      };
      const timeout = setTimeout(() => settle(false), LOBBY_PROBE_TTL_MS);
      peer.on('open', () => {
        if (!this.timer || this.held) { settle(false); return; }
        this.held = { slot, peer, server, since: this.now() };
        console.log(`${LOG} 🛎️ Holding lobby slot ${slot}`);
        settle(true);
      });
      peer.on('error', (err) => {
        if (!settled) { settle(false); return; }
        // A probe that already left again says nothing about our slot.
        if (err?.type === 'peer-unavailable') return;
        if (this.held?.peer === peer) this.release('lobby slot error');
      });
      const lost = () => { if (this.held?.peer === peer) this.release('lobby slot lost'); };
      peer.on('disconnected', lost);
      peer.on('close', lost);
      peer.on('connection', (conn) => this.answer(conn));
    });
  }

  /** A probe reached our slot: tell it who we really are, and who else is here. */
  private answer(conn: LobbyConn): void {
    const close = setTimeout(() => { try { conn.close(); } catch { /* ignore */ } }, LOBBY_PROBE_TTL_MS);
    conn.on('data', (raw) => {
      const hello = parseLobbyHello(raw);
      let mesh: LobbyMesh;
      try { mesh = this.mesh(); } catch { return; }
      if (!hello || hello.peerId === mesh.getPeerId() || mesh.isBlocked(hello.peerId)) return;
      const others = mesh.getConnectedPeerIds().filter((id) => id !== hello.peerId && !mesh.isBlocked(id));
      const reply: LobbyHello = {
        type: 'lobby-hello',
        peerId: mesh.getPeerId(),
        peers: shuffled(others).slice(0, LOBBY_SHARED_PEERS),
      };
      if (hello.leaving) reply.covers = this.promiseToStay(hello.peerId, mesh.getPeerId());
      try { conn.send(JSON.stringify(reply)); } catch { /* ignore */ }
      console.log(`${LOG} 👋 Newcomer ${hello.peerId.slice(0, 16)} found us through the lobby`);
    });
    conn.on('close', () => clearTimeout(close));
  }

  /**
   * Another holder wants to leave. Promising binds us before our answer goes
   * out. When both ask at once the lower peer id leaves, so exactly one does.
   */
  private promiseToStay(askerId: string, selfId: string): boolean {
    if (!this.held || (this.asking && selfId < askerId)) return false;
    this.coverUntil = this.now() + LOBBY_COVER_MS;
    return true;
  }

  /**
   * Ask every lobby slot we don't hold who is behind it. With too few links,
   * dial them and some of the peers they name; as a holder whose time is up,
   * step aside if one of them can take over.
   */
  private async probe(): Promise<void> {
    this.probing = true;
    this.asking = false;
    let mesh: LobbyMesh;
    let peer: LobbyPeer;
    try {
      mesh = this.mesh();
      peer = await this.makePeer(`lobbyprobe-${Math.random().toString(36).slice(2, 12)}`);
    } catch {
      this.probing = false;
      return;
    }
    const selfId = mesh.getPeerId();
    const dialed = new Set<string>();
    let covered = false;
    this.asking = this.isDueToStepAside(mesh.getConnectedPeerIds().length);
    const hello: LobbyHello = { type: 'lobby-hello', peerId: selfId, ...(this.asking ? { leaving: true } : {}) };
    const finish = () => {
      try { peer.destroy(); } catch { /* ignore */ }
      this.probing = false;
      if (this.lastLinks > 0) this.probeWait = Math.min(this.probeWait * 2, LOBBY_PROBE_INTERVAL_MAX_MS);
      if (this.asking && covered) this.stepAside();
      this.asking = false;
    };
    setTimeout(finish, LOBBY_PROBE_TTL_MS);
    peer.on('error', () => { /* a free slot answers peer-unavailable; ignore */ });
    peer.on('open', () => {
      for (let slot = 0; slot < LOBBY_SLOT_COUNT; slot++) {
        if (this.held?.slot === slot) continue;
        let conn: LobbyConn;
        try { conn = peer.connect(lobbySlotId(slot), { reliable: true }); } catch { continue; }
        conn.on('open', () => {
          try { conn.send(JSON.stringify(hello)); } catch { /* ignore */ }
        });
        conn.on('data', (raw) => {
          const answer = parseLobbyHello(raw);
          try { conn.close(); } catch { /* ignore */ }
          if (!answer || answer.peerId === selfId) return;
          if (answer.covers !== false) covered = true;
          this.dialFrom(answer, slot, dialed);
        });
        conn.on('error', () => { /* slot empty or holder gone */ });
      }
    });
  }

  /** Dial a holder and a few of the peers it is connected to. */
  private dialFrom(hello: LobbyHello, slot: number, dialed: Set<string>): void {
    const m = this.mesh();
    // Recheck: Auto-connect may have been switched off while the probe ran.
    if (!m.isAutoConnectEnabled() || m.getConnectedPeerIds().length >= LOBBY_TARGET_LINKS) return;
    const connected = m.getConnectedPeerIds();
    const isNew = (id: string) => id !== m.getPeerId() && !dialed.has(id) && !m.isBlocked(id) && !connected.includes(id);
    const listed = shuffled((hello.peers ?? []).filter((id) => id !== hello.peerId && isNew(id))).slice(0, LOBBY_DIALS_PER_LIST);
    for (const id of [hello.peerId, ...listed]) {
      if (!isNew(id) || dialed.size >= LOBBY_DIALS_PER_PROBE) continue;
      dialed.add(id);
      console.log(`${LOG} 🔗 Lobby slot ${slot} → dialing ${id.slice(0, 16)}${id === hello.peerId ? '' : ' (connected to the holder)'}`);
      m.dialViaBus(id, 'exchange');
    }
  }

  /**
   * Our turn is over and another holder stays. Checked again here, because we
   * may have promised somebody to stay while we were asking.
   */
  private stepAside(): void {
    let links = 0;
    try { links = this.mesh().getConnectedPeerIds().length; } catch { return; }
    if (!this.isDueToStepAside(links)) return;
    this.restUntil = this.now() + LOBBY_REST_MS;
    this.release('stepping aside for another node');
  }

  private release(reason: string): void {
    const held = this.held;
    if (!held) return;
    this.held = null;
    try { held.peer.destroy(); } catch { /* ignore */ }
    console.log(`${LOG} Released lobby slot ${held.slot} (${reason})`);
  }
}

let instance: LobbyBeacon | null = null;

export function getLobbyBeacon(): LobbyBeacon {
  if (!instance) instance = new LobbyBeacon();
  return instance;
}
