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
 *     mesh peer id and gets each holder's real peer id back, with some of the
 *     peers the holder is connected to. It dials the holders and a few of
 *     those, so newcomers spread out instead of all hanging off one holder.
 *   - Both ends dial, whichever gets through first: the holder dials the
 *     newcomer back, and asks the peers it named to do the same.
 *   - Isolated nodes also hold a lobby id, so two newcomers find each other.
 *   - While Auto-connect is off or the mesh is not online, a node neither
 *     holds, claims nor probes a slot.
 *
 * Slots rotate, so the first node online is not everybody's contact for good:
 *
 *   - A connected holder steps aside after `LOBBY_HOLD_MS` and rests. It asks
 *     another holder first and goes only when that one promises to stay, so they
 *     cannot all leave at once, however slowly their messages travel. It asks
 *     the one who came last: a promise costs that one nothing, while the ones
 *     who have held longer stay free to go.
 *   - A connected node that finds every slot taken asks the holder who has held
 *     longest to hand its slot over. Holders say how long they have held, not
 *     since when, so clocks need not agree. Isolated nodes do not ask: one that
 *     cannot connect to anybody never lets go, and would block the slot.
 *
 * Holders that don't answer hide nobody. A slot belongs to whoever registered it,
 * also when a hello never gets through to them (a network that lets no direct
 * connection in, a computer that hangs), and a few of those closed the lobby to
 * every newcomer (January 2027):
 *
 *   - The hello travels with the dial as well, over the signaling server. A
 *     holder that hears it there dials back and tells its peers, even when no
 *     connection to the probe comes about.
 *   - Behind the first slots stand more rows of them (`LOBBY_ROWS`). When nobody
 *     in a row answers although it is taken, the next row is asked, and a slot
 *     there is claimed.
 */

import { DEFAULT_ICE_SERVERS } from './iceServers';
import { getSwarmMeshStandalone } from './swarmMesh.standalone';

export const LOBBY_SLOT_COUNT = 4;
/** Rows of that many slots. One is only used while nobody in the rows before it answers. */
export const LOBBY_ROWS = 3;
export const LOBBY_ID_PREFIX = 'swarm-lobby-v1-';
/** Tick that checks the mesh state and schedules claims and probes. */
export const LOBBY_TICK_MS = 5_000;
/** An isolated node probes the lobby this often. */
export const LOBBY_PROBE_INTERVAL_MS = 15_000;
/** An isolated node that holds no slot tries to claim one this often. */
export const LOBBY_CLAIM_INTERVAL_ISOLATED_MS = 20_000;
/** Below this many links a node keeps asking the lobby for more peers. */
export const LOBBY_TARGET_LINKS = 3;
/**
 * First waits of a connected node between probes and between claims. Both
 * double until its number of links changes: the signaling server is shared.
 */
export const LOBBY_PROBE_INTERVAL_CONNECTED_MS = 60_000;
export const LOBBY_CLAIM_INTERVAL_CONNECTED_MS = 60_000;
export const LOBBY_INTERVAL_MAX_MS = 10 * 60_000;
/** A connected holder lets somebody else take over after this long. */
export const LOBBY_HOLD_MS = 50_000;
/** After giving up a slot a connected node leaves the slots to others for this long. */
export const LOBBY_REST_MS = 40_000;
/** First wait between asking the other holders to take over; doubles up to the longest while none can. */
export const LOBBY_ASK_INTERVAL_MS = 30_000;
export const LOBBY_ASK_INTERVAL_MAX_MS = 2 * 60_000;
/** Connected peers a holder names in its answer. */
export const LOBBY_SHARED_PEERS = 8;
/** Peers dialed from one probe, holders included. */
export const LOBBY_DIALS_PER_PROBE = 5;
/** Of those, how many may come from one holder's list: the first ones, which the holder tells to dial too. */
export const LOBBY_DIALS_PER_LIST = 3;
/** How long a probe waits for the slots to answer, and for a holder it asks to hand over. */
export const LOBBY_PROBE_TTL_MS = 10_000;
/** A holder who promised to stay does not leave for this long; the one it promised waits no longer than a probe for it. */
export const LOBBY_COVER_MS = 3 * LOBBY_PROBE_TTL_MS;
/** A holder who handed over closes its slot peer after this long, once its answer is out. */
export const LOBBY_FLUSH_MS = 400;
/** The server takes a moment to free the slot: the one taking over tries this often, this many times. */
export const LOBBY_TAKEOVER_RETRY_MS = 1_000;
export const LOBBY_TAKEOVER_TRIES = 8;

/** A holder waits this long for a hello over the connection before it goes by the one that came with the dial. */
export const LOBBY_UNHEARD_MS = 4_000;

const LOG = '[Lobby]';

export function lobbySlotId(index: number): string {
  return `${LOBBY_ID_PREFIX}${index}`;
}

export interface LobbyHello {
  type: 'lobby-hello';
  peerId: string;
  /** Peers the holder is connected to. Absent from older versions. */
  peers?: string[];
  /** Whether the sender is looking for peers, so dialing it helps. Absent from older versions. */
  wants?: boolean;
  /** How long the sender has held its slot. Absent from older versions, which never hand over. */
  heldMs?: number;
  /** From a holder that wants to step aside: will you stay? */
  leaving?: boolean;
  /** The answer to `leaving`. Absent from older versions, which never let go. */
  covers?: boolean;
  /** Asks a holder to hand its slot over to the sender. */
  replace?: boolean;
  /** The answer to `replace`. */
  released?: boolean;
}

const PEER_ID = /^peer-[A-Za-z0-9_-]{4,64}$/;

/** Parse a lobby hello; anything else (or a malformed id) is ignored. */
export function parseLobbyHello(raw: unknown): LobbyHello | null {
  let msg: unknown = raw;
  if (typeof raw === 'string') {
    try { msg = JSON.parse(raw); } catch { return null; }
  }
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as Record<keyof LobbyHello, unknown>;
  if (m.type !== 'lobby-hello' || typeof m.peerId !== 'string') return null;
  if (!PEER_ID.test(m.peerId)) return null;
  const hello: LobbyHello = { type: 'lobby-hello', peerId: m.peerId };
  if (Array.isArray(m.peers)) {
    const valid = m.peers.slice(0, LOBBY_SHARED_PEERS).filter((id): id is string => typeof id === 'string' && PEER_ID.test(id));
    hello.peers = [...new Set(valid)];
  }
  if (typeof m.heldMs === 'number' && Number.isFinite(m.heldMs) && m.heldMs >= 0) hello.heldMs = m.heldMs;
  for (const key of ['wants', 'leaving', 'covers', 'replace', 'released'] as const) {
    const value = m[key];
    if (typeof value === 'boolean') hello[key] = value;
  }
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

/** Every slot of a row, in the order to try claiming them. */
export function slotsToClaim(random: () => number = Math.random, row = 0): number[] {
  return shuffled(Array.from({ length: LOBBY_SLOT_COUNT }, (_, i) => row * LOBBY_SLOT_COUNT + i), random);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ── PeerJS glue ───────────────────────────────────────────────────────

interface LobbyConn {
  peer: string;
  /** What the other side sent along with its dial. */
  metadata?: unknown;
  open?: boolean;
  on(event: 'open' | 'close' | 'error', fn: () => void): void;
  on(event: 'data', fn: (data: unknown) => void): void;
  send(data: unknown): void;
  close(): void;
}

interface LobbyPeer {
  destroyed?: boolean;
  on(event: 'open' | 'close' | 'disconnected', fn: () => void): void;
  on(event: 'error', fn: (err: { type?: string; message?: string }) => void): void;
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
  /** Disconnected on purpose, by the person here or by that peer. */
  isKeptApart(id: string): boolean;
  isAutoConnectEnabled(): boolean;
  /** Dial over PeerJS, and knock over Gun at the same time. */
  dialViaBus(id: string, source?: 'exchange' | 'manual'): boolean;
  /** Dial back a newcomer who is dialing us. Applies every limit itself. */
  knockBack(newcomerId: string): boolean;
  /** Tell a connected peer, over our link, to dial a newcomer who is dialing them. */
  relayKnock(viaPeerId: string, newcomerId: string): boolean;
}

/** A holder that answered a probe, and the connection to ask it more on. */
interface Holder { slot: number; heldMs?: number; peerId: string; conn: LobbyConn; reply?: (hello?: LobbyHello) => void }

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
  /** Cuts short whatever the probe under way is waiting for. */
  private endWait: (() => void) | null = null;
  private nextClaimAt = 0;
  private nextProbeAt = 0;
  /** Next waits while connected; see LOBBY_INTERVAL_MAX_MS. */
  private claimWait = LOBBY_CLAIM_INTERVAL_CONNECTED_MS;
  private probeWait = LOBBY_PROBE_INTERVAL_CONNECTED_MS;
  private lastLinks = 0;
  /** When to ask the other holders next, on its own clock: probes may be ten minutes apart. */
  private nextAskAt = 0;
  private askWait = LOBBY_ASK_INTERVAL_MS;
  /** We gave our slot up: leave the slots to others until then. */
  private restUntil = 0;
  /** We promised a holder who left that we stay. */
  private coverUntil = 0;
  /** Free slots behind a row that is taken but silent, from the last probe. */
  private spare: number[] = [];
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
    this.endWait?.();
    this.release('stopping');
  }

  /** Slot this node holds, or null (for diagnostics and tests). */
  heldSlot(): number | null {
    return this.held?.slot ?? null;
  }

  /**
   * The mesh, if we may use the lobby now. Being its contact brings
   * connections, which a node with Auto-connect off declines.
   */
  private ready(): LobbyMesh | null {
    if (!this.timer) return null;
    try {
      const mesh = this.mesh();
      return mesh.getPhase() === 'online' && mesh.getPeerId() && mesh.isAutoConnectEnabled() ? mesh : null;
    } catch { return null; }
  }

  tick(): void {
    const mesh = this.ready();
    if (!mesh) {
      this.endWait?.();
      this.release('mesh not online or Auto-connect off');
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
      this.claimWait = LOBBY_CLAIM_INTERVAL_CONNECTED_MS;
      this.probeWait = LOBBY_PROBE_INTERVAL_CONNECTED_MS;
      this.nextClaimAt = Math.min(this.nextClaimAt, t + (isolated ? LOBBY_CLAIM_INTERVAL_ISOLATED_MS : this.claimWait));
      // Just cut off: ask now. Newly connected: give the mesh a moment to introduce us first.
      this.nextProbeAt = isolated ? t : t + this.probeWait;
    }
    // A connected node does one thing at a time: a claim may end in a probe of its own.
    if (!this.held && !this.claiming && t >= this.nextClaimAt && (isolated || (t >= this.restUntil && !this.probing))) {
      this.nextClaimAt = t + (isolated ? LOBBY_CLAIM_INTERVAL_ISOLATED_MS : this.claimWait);
      if (!isolated) this.claimWait = Math.min(this.claimWait * 2, LOBBY_INTERVAL_MAX_MS);
      void this.seekSlot(isolated);
    }
    if (this.probing || (this.claiming && !isolated)) return;
    const asks = this.mayLeave(links) && t >= this.nextAskAt;
    if (asks) {
      this.nextAskAt = t + this.askWait;
      this.askWait = Math.min(this.askWait * 2, LOBBY_ASK_INTERVAL_MAX_MS);
    }
    if (asks || (links < LOBBY_TARGET_LINKS && t >= this.nextProbeAt)) void this.probe();
  }

  /** Held long enough, connected, and not bound by a promise to stay. */
  private mayLeave(links: number): boolean {
    const t = this.now();
    return links > 0 && this.held !== null && t >= this.coverUntil && t - this.held.since >= LOBBY_HOLD_MS;
  }

  /** Claim a free slot; when connected and all are taken, take over the one held longest. */
  private async seekSlot(isolated: boolean): Promise<void> {
    this.claiming = true;
    try {
      if (await this.claim([...slotsToClaim(), ...(isolated ? this.spare : [])]) || isolated) return;
      const server = this.ready()?.getSignalingEndpoint().id;
      const { free, released } = await this.probe(true);
      if (released === null) { await this.claim(shuffled(free)); return; }
      for (let i = 0; i < LOBBY_TAKEOVER_TRIES; i++) {
        await sleep(LOBBY_TAKEOVER_RETRY_MS);
        if (this.ready()?.getSignalingEndpoint().id !== server || await this.claim([released])) return;
      }
    } finally {
      this.claiming = false;
    }
  }

  /** Try slots in turn; true once we hold one. */
  private async claim(slots: number[]): Promise<boolean> {
    for (const slot of slots) {
      if (this.held || !this.ready()) break;
      if (await this.tryHold(slot)) break;
    }
    return this.held !== null;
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
        // Too late, or things changed while the slot was opening.
        if (settled || this.held || this.ready()?.getSignalingEndpoint().id !== server) { settle(false); return; }
        this.held = { slot, peer, server, since: this.now() };
        this.nextAskAt = 0;
        this.askWait = LOBBY_ASK_INTERVAL_MS;
        this.claimWait = LOBBY_CLAIM_INTERVAL_CONNECTED_MS;
        console.log(`${LOG} 🛎️ Holding lobby slot ${slot}`);
        settle(true);
      });
      peer.on('error', (err) => {
        if (!settled) { settle(false); return; }
        // A probe that already left again says nothing about our slot.
        if (err?.type === 'peer-unavailable') return;
        if (this.held?.peer === peer) this.release(`lobby slot error: ${err?.type}`);
      });
      const lost = () => { if (this.held?.peer === peer) this.release('lobby slot lost'); };
      peer.on('disconnected', lost);
      peer.on('close', lost);
      peer.on('connection', (conn) => this.answer(conn, peer));
    });
  }

  /** A probe reached our slot: tell it who we really are, and who else is here. */
  private answer(conn: LobbyConn, peer: LobbyPeer): void {
    // Long enough for a hello and a request to hand over after it.
    const close = setTimeout(() => { try { conn.close(); } catch { /* ignore */ } }, 2 * LOBBY_PROBE_TTL_MS);
    let knocked = false;
    const othersFor = (mesh: LobbyMesh, id: string) => shuffled(mesh.getConnectedPeerIds().filter((each) => each !== id && !mesh.isBlocked(each) && !mesh.isKeptApart(each))).slice(0, LOBBY_SHARED_PEERS);
    const knock = (mesh: LobbyMesh, newcomerId: string, others: string[]) => {
      if (knocked) return;
      knocked = true;
      console.log(`${LOG} 👋 Newcomer ${newcomerId.slice(0, 16)} found us through the lobby`);
      mesh.knockBack(newcomerId);
      for (const id of others.slice(0, LOBBY_DIALS_PER_LIST)) mesh.relayKnock(id, newcomerId);
    };
    // This connection may never open: what came with the dial has to do then.
    let told: string[] | null = null;
    const unheard = setTimeout(() => {
      const hello = parseLobbyHello(conn.metadata);
      const mesh = this.ready();
      if (!hello?.wants || !mesh || this.held?.peer !== peer || hello.peerId === mesh.getPeerId() || mesh.isBlocked(hello.peerId)) return;
      told = othersFor(mesh, hello.peerId);
      knock(mesh, hello.peerId, told);
    }, LOBBY_UNHEARD_MS);
    conn.on('data', (raw) => {
      const hello = parseLobbyHello(raw);
      const mesh = this.ready();
      if (hello) clearTimeout(unheard);
      if (!hello || !mesh || mesh.isBlocked(hello.peerId)) return;
      // Our own probe, sent before we got this slot: do not keep it waiting.
      if (hello.peerId === mesh.getPeerId()) { try { conn.close(); } catch { /* ignore */ } return; }
      const reply: LobbyHello = { type: 'lobby-hello', peerId: mesh.getPeerId() };
      if (hello.replace) reply.released = this.handOver(mesh.getConnectedPeerIds().length);
      const held = this.held?.peer === peer ? this.held : null;
      // Handed over and about to close: silence, then the close, shows the slot as free.
      if (!held && !hello.replace) return;
      if (held) reply.heldMs = Math.max(0, this.now() - held.since);
      if (hello.leaving) reply.covers = this.promiseToStay(hello.peerId, mesh.getPeerId());
      if (!hello.replace) reply.peers = told ?? othersFor(mesh, hello.peerId); // the ones told to dial, if they were
      try { conn.send(JSON.stringify(reply)); } catch { /* ignore */ }
      // Older versions do not say whether they are looking; a holder who wants to leave mostly is not.
      if (hello.replace || !(hello.wants ?? !hello.leaving)) return;
      knock(mesh, hello.peerId, reply.peers ?? []);
    });
    conn.on('close', () => clearTimeout(close));
  }

  /**
   * Another holder wants to leave. Promising binds us before our answer goes
   * out, and one promise at a time: else all could leave on the word of one.
   * When both ask at once the lower peer id leaves, so exactly one does.
   */
  private promiseToStay(askerId: string, selfId: string): boolean {
    const t = this.now();
    if (!this.held || t < this.coverUntil || (this.asking && selfId < askerId)) return false;
    this.coverUntil = t + LOBBY_COVER_MS;
    return true;
  }

  /**
   * Somebody asks for our slot. It is given up at once, so nobody else gets a
   * yes, but the slot peer has to live until that yes has left.
   */
  private handOver(links: number): boolean {
    const held = this.held;
    if (!held || !this.mayLeave(links)) return false;
    this.held = null;
    this.restUntil = this.now() + LOBBY_REST_MS;
    setTimeout(() => { try { held.peer.destroy(); } catch { /* ignore */ } }, LOBBY_FLUSH_MS);
    console.log(`${LOG} Handed over lobby slot ${held.slot}`);
    return true;
  }

  /**
   * Ask every lobby slot we don't hold who is behind it. With too few links,
   * dial them and some of the peers they name; as a holder whose time is up,
   * step aside if one of them stays. With `takeover`, ask for the slot held
   * longest, unless one turns out to be free.
   */
  private async probe(takeover = false): Promise<{ free: number[]; released: number | null }> {
    const free: number[] = [];
    let released: number | null = null;
    const links = this.ready()?.getConnectedPeerIds().length;
    if (links === undefined || this.probing) return { free, released };
    this.probing = true;
    if (links < LOBBY_TARGET_LINKS) {
      this.nextProbeAt = this.now() + (links === 0 ? LOBBY_PROBE_INTERVAL_MS : this.probeWait);
      if (links > 0) this.probeWait = Math.min(this.probeWait * 2, LOBBY_INTERVAL_MAX_MS);
    }
    let peer: LobbyPeer | null = null;
    try {
      peer = await this.makePeer(`lobbyprobe-${Math.random().toString(36).slice(2, 12)}`);
      const holders = await this.askRows(peer, free, takeover);
      if (this.asking && await this.askToStay(holders)) this.stepAside();
      if (takeover && free.length === 0) released = await this.askToHandOver(holders);
    } catch { /* no signaling server: try again later */ } finally {
      try { peer?.destroy(); } catch { /* ignore */ }
      this.probing = false;
      this.asking = false;
    }
    return { free, released };
  }

  /** Ask the first row, and the next one for as long as a row is taken and nobody in it answers. */
  private async askRows(peer: LobbyPeer, free: number[], takeover: boolean): Promise<Holder[]> {
    const holders: Holder[] = [];
    const dialed = new Set<string>();
    const opened = new Promise<void>((resolve) => peer.on('open', resolve));
    const links = this.ready()?.getConnectedPeerIds().length ?? 0;
    this.asking = this.mayLeave(links);
    let spare: number[] = [];
    for (let row = 0; row < LOBBY_ROWS; row++) {
      const { answered, silent, empty } = await this.askSlots(peer, opened, row, holders, dialed, takeover);
      free.push(...empty);
      if (row > 0) spare = empty;
      if (answered || !silent || !this.ready()) break;
      console.log(`${LOG} Nobody answers in row ${row} of the lobby`);
    }
    // Somebody has to stand where the next newcomer will look.
    if (spare.length > 0 && !this.held && links === 0) this.nextClaimAt = this.now();
    this.spare = shuffled(spare);
    return holders;
  }

  /** Say hello to every slot of a row, and wait until each has answered, proved empty or run out of time. */
  private async askSlots(
    peer: LobbyPeer, opened: Promise<void>, row: number, holders: Holder[], dialed: Set<string>, takeover: boolean,
  ): Promise<{ answered: boolean; silent: boolean; empty: number[] }> {
    const free: number[] = [];
    let answered = false;
    /** Asked, and neither answered nor free: also when the connection to them failed. */
    const silent = new Set<number>();
    const mesh = this.ready();
    if (!mesh) return { answered, silent: false, empty: free };
    const selfId = mesh.getPeerId();
    const links = mesh.getConnectedPeerIds().length;
    const hello: LobbyHello = { type: 'lobby-hello', peerId: selfId, wants: links < LOBBY_TARGET_LINKS };
    const pending = new Set(slotsToClaim(Math.random, row).filter((slot) => slot !== this.held?.slot));
    await this.waitFor<void>((done) => {
      const settle = (slot: number, empty: boolean) => {
        if (!pending.delete(slot)) return;
        if (empty) { free.push(slot); silent.delete(slot); }
        if (pending.size === 0) done();
      };
      peer.on('error', (err) => {
        // Nobody holds that id. PeerJS says so on the peer, not on the connection.
        if (err?.type !== 'peer-unavailable') return;
        for (const slot of [...pending]) if (err.message?.endsWith(lobbySlotId(slot))) settle(slot, true);
      });
      void opened.then(() => {
        if (!this.ready()) return;
        for (const slot of pending) silent.add(slot);
        for (const slot of [...pending]) {
          let conn: LobbyConn;
          try { conn = peer.connect(lobbySlotId(slot), { reliable: true, metadata: hello }); } catch { settle(slot, false); continue; }
          let holder: Holder | null = null;
          let wasOpen = false;
          conn.on('open', () => {
            wasOpen = true;
            try { conn.send(JSON.stringify(hello)); } catch { /* ignore */ }
          });
          conn.on('data', (raw) => {
            const answer = parseLobbyHello(raw);
            if (!answer) return;
            if (holder) { holder.reply?.(answer); return; }
            if (!pending.has(slot)) return;
            silent.delete(slot);
            if (answer.peerId !== selfId) {
              answered = true;
              // There is more to ask: keep the connection.
              if (takeover || this.asking) {
                holder = { slot, heldMs: answer.heldMs, peerId: answer.peerId, conn };
                holders.push(holder);
              }
              this.dialFrom(answer, slot, dialed);
            }
            settle(slot, false);
            if (!holder) { try { conn.close(); } catch { /* ignore */ } }
          });
          conn.on('error', () => settle(slot, false));
          // Closed without a word: the holder is just leaving. One that never opened says nothing about the slot.
          conn.on('close', () => { settle(slot, wasOpen); holder?.reply?.(); });
        }
      });
    });
    return { answered, silent: silent.size > 0, empty: free };
  }

  /** We want to leave: ask the holders, the latest first, until one promises to stay. */
  private async askToStay(holders: Holder[]): Promise<boolean> {
    // Older versions hold on longest, so they come before everybody.
    for (const holder of holders.sort((a, b) => (a.heldMs ?? -1) - (b.heldMs ?? -1))) {
      const reply = await this.ask(holder, { leaving: true });
      if (reply && reply.covers !== false) return true;
    }
    return false;
  }

  /** Ask the longest holder for its slot, and the next one if it has to stay. */
  private async askToHandOver(holders: Holder[]): Promise<number | null> {
    const due = holders.filter((h) => (h.heldMs ?? 0) >= LOBBY_HOLD_MS);
    due.sort((a, b) => b.heldMs! - a.heldMs! || (a.peerId < b.peerId ? -1 : 1));
    for (const holder of due) {
      const reply = await this.ask(holder, { replace: true });
      if (reply?.released) return holder.slot;
      // No longer holding: somebody else just got that slot. One handover at a time is enough.
      if (reply?.heldMs === undefined) return null;
    }
    return null;
  }

  /** One more question over a connection that has said hello. */
  private async ask(holder: Holder, question: Partial<LobbyHello>): Promise<LobbyHello | undefined> {
    const mesh = this.ready();
    // Cut off meanwhile: we neither leave nor take anybody's slot.
    if (!mesh || mesh.getConnectedPeerIds().length === 0) return undefined;
    return this.waitFor<LobbyHello>((done) => {
      holder.reply = done;
      const hello: LobbyHello = { type: 'lobby-hello', peerId: mesh.getPeerId(), wants: false, ...question };
      try { holder.conn.send(JSON.stringify(hello)); } catch { done(); }
    });
  }

  /** Wait for `done`, at most a probe's time, or until the lobby is off limits. */
  private waitFor<T>(run: (done: (value?: T) => void) => void): Promise<T | undefined> {
    return new Promise((resolve) => {
      const end = (value?: T) => {
        clearTimeout(timeout);
        if (this.endWait === end) this.endWait = null;
        resolve(value);
      };
      const timeout = setTimeout(() => end(), LOBBY_PROBE_TTL_MS);
      this.endWait = end;
      run(end);
    });
  }

  /** Dial a holder and the first few of the peers it is connected to: the holder tells those to dial us too. */
  private dialFrom(hello: LobbyHello, slot: number, dialed: Set<string>): void {
    // Recheck: Auto-connect may have been switched off while the probe ran.
    const m = this.ready();
    if (!m) return;
    const connected = m.getConnectedPeerIds();
    if (connected.length >= LOBBY_TARGET_LINKS) return;
    const isNew = (id: string) => id !== m.getPeerId() && !dialed.has(id) && !connected.includes(id) && !m.isBlocked(id) && !m.isKeptApart(id);
    const listed = (hello.peers ?? []).filter((id) => id !== hello.peerId && isNew(id)).slice(0, LOBBY_DIALS_PER_LIST);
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
    const links = this.ready()?.getConnectedPeerIds().length ?? 0;
    if (!this.mayLeave(links)) return;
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
