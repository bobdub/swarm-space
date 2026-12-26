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
 *     owns it until it leaves, and the server frees it then.
 *   - An isolated node (0 connections) opens a short-lived probe peer, connects
 *     to every lobby id it does not hold, sends its real mesh peer id and gets
 *     the holder's real peer id back. It then dials the holder through
 *     `dialViaBus` (backoff and cooldowns apply), only while Auto-connect is on.
 *   - Isolated nodes also hold a lobby id, so two newcomers find each other.
 *
 * Only the isolated side dials; a holder just answers, so the pair never
 * offers at once (glare).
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
}

/** Parse a lobby hello; anything else (or a malformed id) is ignored. */
export function parseLobbyHello(raw: unknown): LobbyHello | null {
  let msg: unknown = raw;
  if (typeof raw === 'string') {
    try { msg = JSON.parse(raw); } catch { return null; }
  }
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as { type?: unknown; peerId?: unknown };
  if (m.type !== 'lobby-hello' || typeof m.peerId !== 'string') return null;
  if (!/^peer-[A-Za-z0-9_-]{4,64}$/.test(m.peerId)) return null;
  return { type: 'lobby-hello', peerId: m.peerId };
}

/** Slots to try claiming: every free one in random order when isolated, else one. */
export function slotsToClaim(isolated: boolean, random: () => number = Math.random): number[] {
  const order = Array.from({ length: LOBBY_SLOT_COUNT }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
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
  private held: { slot: number; peer: LobbyPeer; server: string } | null = null;
  private claiming = false;
  private probing = false;
  private nextClaimAt = 0;
  private nextProbeAt = 0;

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
    const isolated = mesh.getConnectedPeerIds().length === 0;
    const t = this.now();
    // Holding a slot only answers; probing dials, so it follows Auto-connect.
    const canDial = mesh.isAutoConnectEnabled();
    if (!this.held && !this.claiming && t >= this.nextClaimAt) {
      this.nextClaimAt = t + (isolated ? LOBBY_CLAIM_INTERVAL_ISOLATED_MS : LOBBY_CLAIM_INTERVAL_CONNECTED_MS);
      void this.claim(slotsToClaim(isolated));
    }
    if (isolated && canDial && !this.probing && t >= this.nextProbeAt) {
      this.nextProbeAt = t + LOBBY_PROBE_INTERVAL_MS;
      void this.probe();
    }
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
        this.held = { slot, peer, server };
        console.log(`${LOG} 🛎️ Holding lobby slot ${slot}`);
        settle(true);
      });
      peer.on('error', () => {
        if (!settled) { settle(false); return; }
        if (this.held?.peer === peer) this.release('lobby slot error');
      });
      const lost = () => { if (this.held?.peer === peer) this.release('lobby slot lost'); };
      peer.on('disconnected', lost);
      peer.on('close', lost);
      peer.on('connection', (conn) => this.answer(conn));
    });
  }

  /** A probe reached our slot: tell it who we really are. */
  private answer(conn: LobbyConn): void {
    const close = setTimeout(() => { try { conn.close(); } catch { /* ignore */ } }, LOBBY_PROBE_TTL_MS);
    conn.on('data', (raw) => {
      const hello = parseLobbyHello(raw);
      let mesh: LobbyMesh;
      try { mesh = this.mesh(); } catch { return; }
      if (!hello || hello.peerId === mesh.getPeerId() || mesh.isBlocked(hello.peerId)) return;
      try { conn.send(JSON.stringify({ type: 'lobby-hello', peerId: mesh.getPeerId() } satisfies LobbyHello)); } catch { /* ignore */ }
      console.log(`${LOG} 👋 Newcomer ${hello.peerId.slice(0, 16)} found us through the lobby`);
    });
    conn.on('close', () => clearTimeout(close));
  }

  /** Isolated: ask every lobby slot we don't hold who is behind it, and dial them. */
  private async probe(): Promise<void> {
    this.probing = true;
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
    const finish = () => {
      clearTimeout(ttl);
      try { peer.destroy(); } catch { /* ignore */ }
      this.probing = false;
    };
    const ttl = setTimeout(finish, LOBBY_PROBE_TTL_MS);
    peer.on('error', () => { /* a free slot answers peer-unavailable; ignore */ });
    peer.on('open', () => {
      for (let slot = 0; slot < LOBBY_SLOT_COUNT; slot++) {
        if (this.held?.slot === slot) continue;
        let conn: LobbyConn;
        try { conn = peer.connect(lobbySlotId(slot), { reliable: true }); } catch { continue; }
        conn.on('open', () => {
          try { conn.send(JSON.stringify({ type: 'lobby-hello', peerId: selfId } satisfies LobbyHello)); } catch { /* ignore */ }
        });
        conn.on('data', (raw) => {
          const hello = parseLobbyHello(raw);
          try { conn.close(); } catch { /* ignore */ }
          if (!hello || hello.peerId === selfId || dialed.has(hello.peerId)) return;
          dialed.add(hello.peerId);
          const m = this.mesh();
          // Recheck: Auto-connect may have been switched off while the probe ran.
          if (!m.isAutoConnectEnabled() || m.isBlocked(hello.peerId) || m.getConnectedPeerIds().includes(hello.peerId)) return;
          console.log(`${LOG} 🔗 Lobby slot ${slot} → dialing ${hello.peerId.slice(0, 16)}`);
          m.dialViaBus(hello.peerId, 'exchange');
        });
        conn.on('error', () => { /* slot empty or holder gone */ });
      }
    });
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
