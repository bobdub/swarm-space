/**
 * ═══════════════════════════════════════════════════════════════════════
 * GLOBAL CELL — Gun.js Presence Registry & Global Discovery
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Provides a global discovery channel so peers can find each other even
 * without shared library entries or same-page room discovery.
 *
 * Uses two channels:
 *   1. Gun.js graph — writes presence beacons to `swarm-space/presence`
 *   2. BroadcastChannel — fallback for same-origin tab discovery
 *
 * Emits discovered peers via a `global-cell-peers` BroadcastChannel
 * that the SwarmMesh subscribes to for auto-import.
 *
 * Design principles:
 *   - Fully standalone — reads the mesh singleton but owns no state in it
 *   - No PeerJS instances — avoids ID collisions
 *   - Gun.js adapter is imported dynamically (already a dependency)
 *   - Graceful degradation: if Gun.js fails, BroadcastChannel still works
 * ═══════════════════════════════════════════════════════════════════════
 */

import { getSwarmMeshStandalone } from './swarmMesh.standalone';
import { recordP2PDiagnostic } from './diagnostics';
import { GUN_RELAYS } from './gunRelays';
import { getSmoothness, getSmoothedRtt, hasSynapse } from './synapseLayer';
import {
  getNetworkSynapseView,
  noteSynapseAssist,
  SYNAPSE_NETWORK_DAMPING,
  startSynapseExchanger,
  stopSynapseExchanger,
  type SynapseEdge,
} from './synapseExchanger';
import { getShyMode } from './shyMode';

// ── Shared Constants (exported so SwarmMesh uses the same values) ──────

/** Beacon announcement interval in ms (steady state, mesh at target) */
export const GLOBAL_CELL_BEACON_INTERVAL = 45_000;

/** Faster beacon interval used while the mesh is under-connected */
export const GLOBAL_CELL_FAST_BEACON_INTERVAL = 8_000;

/**
 * Emergency beacon interval used when severely under-connected (ρ < ρ*).
 *
 * Derivation (UQRC yield model, see EMERGENCY_PEER_THRESHOLD below):
 *   dρ/dt = 0.25·(1−(1−ρ)^4) / Δt_beacon
 *   At ρ = 0.15 (observed floor): dρ/dt ≈ 0.1195 / Δt_beacon
 *   Target: climb Δρ = 0.125 → ρ* in τ_close = 60 s (Phase 1 window)
 *   Solve: Δt_beacon ≈ 0.96 s, clamped to Gun.js relay floor ≈ 2.5 s.
 */
export const GLOBAL_CELL_EMERGENCY_BEACON_INTERVAL = 2_500;

/** Peers not seen within this window are considered stale / offline */
export const GLOBAL_CELL_STALE_THRESHOLD = 75_000;

/**
 * Helper rotation — connected peers take deterministic 10-minute duty slots
 * as welcomers for newcomers, so at least part of the active mesh always
 * advertises itself without every connected node flooding the relays.
 */
export const HELPER_ROTATION_MS = 600_000;
export const HELPER_DUTY_SLOTS = 3;

/**
 * Deterministic helper duty (pure — exported for tests).
 * - Isolated peers are never helpers (they have no one to rolldown from).
 * - Small meshes (≤2 connections) always help — every connection matters.
 * - Larger meshes rotate: slot = floor(now / 10min); a peer is on duty when
 *   (slot + hash(peerId)) % HELPER_DUTY_SLOTS === 0, so duty rotates through
 *   the mesh and ~1/3 of connected peers welcome at any time.
 */
export function isHelperOnDuty(peerId: string, connectedPeers: number, nowTs = Date.now()): boolean {
  if (!peerId || connectedPeers <= 0) return false;
  if (connectedPeers <= 2) return true;
  let hash = 0;
  for (let i = 0; i < peerId.length; i++) hash = (hash * 31 + peerId.charCodeAt(i)) >>> 0;
  const slot = Math.floor(nowTs / HELPER_ROTATION_MS);
  return (slot + hash) % HELPER_DUTY_SLOTS === 0;
}

/**
 * Waiting-node candidate for Bus selection (pure shape — exported for tests).
 */
export interface BusWaitingCandidate {
  peerId: string;
  sameRoom: boolean;
  remoteConns: number | null;
  helper: boolean;
  lastSeenAt: number;
  smoothness: number;
  waitAgeMs: number;
}

/**
 * Select which waiting peer an isolated node dials (pure — exported for tests).
 * Priority: same room → active helper → most recently active (lastSeenAt desc)
 * → smoothness → deterministic peerId. Recency is the primary signal per the
 * Gun.js flow: the freshest active user in the Cell is the best welcomer.
 */
export function selectWaitingCandidate<T extends BusWaitingCandidate>(candidates: T[]): T | null {
  if (candidates.length === 0) return null;
  return candidates.slice().sort((a, b) =>
    (Number(b.sameRoom) - Number(a.sameRoom)) ||
    (Number(b.helper) - Number(a.helper)) ||
    (b.lastSeenAt - a.lastSeenAt) ||
    (b.smoothness - a.smoothness) ||
    (a.peerId < b.peerId ? -1 : a.peerId > b.peerId ? 1 : 0)
  )[0] ?? null;
}

// ── Internal Constants ────────────────────────────────────────────────

const LOG = '[GlobalCell]';
const PRUNE_INTERVAL = 15_000;
const UNDER_CONNECTED_PRESENCE_INTERVAL = 6_000;
const UNDER_CONNECTED_TARGET_CONNECTIONS = 20;
/**
 * Severe under-connection threshold — derived, not guessed.
 *
 * UQRC yield model on peer-ratio ρ = connectedPeers / N_target:
 *   Triangle yield per dial cycle: T(ρ) = N_dial · [1 − (1 − ρ)^(N_dial−1)]
 *   Net yield (yield − dial cost):  Y(ρ) = N_dial · [ρ − (1 − ρ)^4]
 *   Break-even: Y(ρ*) = 0  ⇔  ρ* = (1 − ρ*)^4
 *   Newton solve:                    ρ* ≈ 0.2754
 *   Integer threshold at N_target=20: N* = ⌈ρ* · 20⌉ = ⌈5.51⌉ = 6
 *
 * Below 6 peers, each dial cycle costs more than it yields — escalate.
 */
const EMERGENCY_PEER_THRESHOLD = 6;
/**
 * Reachability pulse cadence under emergency conditions.
 * Matched to GLOBAL_CELL_EMERGENCY_BEACON_INTERVAL to avoid duplicate broadcasts.
 */
const EMERGENCY_PRESENCE_INTERVAL = 2_500;
const ONLINE_READINESS_POLL_MS = 500;
const GUN_GRAPH_KEY = 'swarm-space/presence';
const BC_EMIT_CHANNEL = 'global-cell-peers';
const BC_BEACON_CHANNEL = 'global-cell-beacon';

/** Debounce window for event-driven Bus evaluation after a new beacon arrives. */
const BUS_EVENT_DEBOUNCE_MS = 300;

/**
 * Knock-back: when a connected peer first hears an unknown peer, it answers
 * with its own beacon so the newcomer learns about it within one relay hop
 * instead of waiting for the next scheduled beacon. Throttled so a burst of
 * newcomers (or a relay replaying history) costs at most one extra beacon
 * per window.
 */
export const KNOCK_BACK_MIN_INTERVAL_MS = 2_500;

/** Knock-back decision (pure — exported for tests). */
export function shouldKnockBack(
  isNew: boolean,
  beaconTs: number,
  localConns: number,
  lastBeaconAt: number,
  nowTs = Date.now(),
): boolean {
  if (!isNew || localConns <= 0) return false;
  // Replayed history from the relay is not a live newcomer.
  if (nowTs - beaconTs > GLOBAL_CELL_STALE_THRESHOLD) return false;
  return nowTs - lastBeaconAt >= KNOCK_BACK_MIN_INTERVAL_MS;
}

/**
 * How long an isolated newcomer may wait before a helper on duty stops
 * waiting for it to dial and dials it instead. The newcomer normally dials
 * first (see shouldLocalDial); the grace keeps both sides from offering at
 * once while it does.
 */
export const NEWCOMER_RESCUE_GRACE_MS = 10_000;

/** Coarse location tag used to prioritise peers sharing the same surface. */
function currentLocationTag(): string {
  try {
    const path = (window.location?.pathname ?? '/').toLowerCase();
    if (path.startsWith('/brain')) return 'brain';
    if (path === '/' || path.startsWith('/index') || path.startsWith('/explore')) return 'explore';
    return path.split('/').filter(Boolean)[0] ?? 'other';
  } catch {
    return 'other';
  }
}


// ── Types ──────────────────────────────────────────────────────────────

interface PresenceBeacon {
  peerId: string;
  trustScore: number;
  ts: number;
  roles?: string[];
  /** Coarse surface tag ('brain' | 'explore' | path root) for same-room priority. */
  location?: string;
  /** Number of live mesh connections this peer currently holds (dial arbitration). */
  conns?: number;
  /** True when this connected peer is on helper duty this rotation slot. */
  helper?: boolean;
}

const BEACON_PEER_ID = /^peer-[A-Za-z0-9_-]{4,64}$/;

/**
 * A Gun payload as an object. Beacons and knocks are written as JSON text,
 * because Gun stores an object as a separate node and the receiver gets only a
 * link to it. Objects still arrive whole from the BroadcastChannel fallback.
 */
function readGunPayload(payload: unknown): Record<string, unknown> | null {
  let value = payload;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

/**
 * Read a presence beacon from Gun field by field: anyone can write to a public
 * relay. A relay also replays the beacons of everyone who was ever here, so one
 * outside the stale window is dropped before it can fill the library.
 */
export function readGunBeacon(payload: unknown, nowTs = Date.now()): PresenceBeacon | null {
  const b = readGunPayload(payload);
  if (!b || typeof b.peerId !== 'string' || !BEACON_PEER_ID.test(b.peerId)) return null;
  if (typeof b.ts !== 'number' || !(Math.abs(nowTs - b.ts) <= GLOBAL_CELL_STALE_THRESHOLD)) return null;
  return {
    peerId: b.peerId,
    trustScore: typeof b.trustScore === 'number' ? clamp01(b.trustScore) : 0,
    ts: b.ts,
    ...(typeof b.location === 'string' ? { location: b.location.slice(0, 64) } : {}),
    ...(typeof b.conns === 'number' && b.conns >= 0 ? { conns: b.conns } : {}),
    ...(b.helper === true ? { helper: true } : {}),
    ...(Array.isArray(b.roles)
      ? { roles: b.roles.slice(0, 8).filter((r): r is string => typeof r === 'string' && r.length <= 64) }
      : {}),
  };
}

interface BusWaitingNode {
  peerId: string;
  firstSeenAt: number;
  lastSeenAt: number;
  trustScore: number;
}

interface GlobalCellPeerEvent {
  type: 'discovered';
  peers: Array<{ peerId: string; trustScore: number; lastSeenAt: number }>;
}

export interface GatewayPeerInfo {
  peerId: string;
  trustScore: number;
  lastSeenAt: number;
}

type GatewayPeersListener = (peers: GatewayPeerInfo[]) => void;

// ── Singleton ──────────────────────────────────────────────────────────

let instance: GlobalCell | null = null;

export const INVITE_KNOCK_TTL_MS = 30_000;

/** Registry slot for one caller→target knock, separate from the caller's presence slot. */
export function inviteKnockSlot(fromPeerId: string, toPeerId: string): string {
  return `${fromPeerId}~knock~${toPeerId}`;
}
/** Knocks are addressed, fresh (≤30s) and deduplicated so relays cannot replay them. */
export function acceptInviteKnock(
  k: { id?: string; from?: string; to?: string; at?: number } | null | undefined,
  selfId: string | null,
  seen: Map<string, number>,
  nowTs: number,
): boolean {
  if (!k || !selfId || k.to !== selfId || !k.id || typeof k.from !== 'string' || !k.from.startsWith('peer-') || k.from === selfId) return false;
  if (typeof k.at !== 'number' || nowTs - k.at > INVITE_KNOCK_TTL_MS || k.at - nowTs > INVITE_KNOCK_TTL_MS) return false;
  for (const [id, at] of seen) if (nowTs - at > INVITE_KNOCK_TTL_MS) seen.delete(id);
  if (seen.has(k.id)) return false;
  seen.set(k.id, nowTs);
  return true;
}

export function getGlobalCell(): GlobalCell {
  if (!instance) instance = new GlobalCell();
  return instance;
}

// ── Global Cell Class ──────────────────────────────────────────────────

class GlobalCell {
  private running = false;
  private beaconTimer: ReturnType<typeof setInterval> | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private discoveryPulseTimer: ReturnType<typeof setInterval> | null = null;
  private readinessTimer: ReturnType<typeof setInterval> | null = null;
  private knownPresence = new Map<string, PresenceBeacon>();
  private emitChannel: BroadcastChannel | null = null;
  private beaconChannel: BroadcastChannel | null = null;
  /** Set only once its start completed, so knocks and registry writes never go to a half-started adapter. */
  private gunAdapter: import('./transports/gunAdapter').GunAdapter | null = null;
  /** Bumped by every start and stop: a Gun start captured under an older value is stale. */
  private gunGeneration = 0;
  private knockListeners = new Set<(callerPeerId: string) => void>();
  private seenKnocks = new Map<string, number>();

  /** Knocks requested before Gun relays were ready (targetPeerId → requestedAt). */
  private pendingKnocks = new Map<string, number>();

  /**
   * Ask a target peer to dial us back so both sides punch simultaneously.
   * Invite links and early manual dials fire while Gun is still starting;
   * those knocks are held (within the knock TTL) and sent once relays are up.
   */
  sendInviteKnock(targetPeerId: string): boolean {
    if (!targetPeerId || !targetPeerId.startsWith('peer-')) return false;
    if (!this.localPeerId) this.localPeerId = getSwarmMeshStandalone().getPeerId();
    if (targetPeerId === this.localPeerId) return false;
    const nowTs = Date.now();
    // One pending knock per target. A repeat keeps the original request time,
    // so the 30 s expiry runs from the first ask; an expired one starts over.
    const pendingAt = this.pendingKnocks.get(targetPeerId);
    const requestedAt = pendingAt !== undefined && nowTs - pendingAt <= INVITE_KNOCK_TTL_MS ? pendingAt : nowTs;
    const adapter = this.gunAdapter;
    if (!this.localPeerId || !adapter || !adapter.canSubmit()) {
      this.pendingKnocks.set(targetPeerId, requestedAt);
      return false;
    }
    const knock = { id: `${this.localPeerId}:${targetPeerId}:${nowTs}`, from: this.localPeerId, to: targetPeerId, at: nowTs };
    // Each caller→target knock gets its own registry slot, so the next presence
    // beacon (or another knock) cannot overwrite it before the relay syncs.
    let sent = false;
    try { sent = adapter.broadcastToAll('invite-knock', JSON.stringify(knock), { slot: inviteKnockSlot(this.localPeerId, targetPeerId) }) === true; } catch { sent = false; }
    if (sent) this.pendingKnocks.delete(targetPeerId);
    else this.pendingKnocks.set(targetPeerId, requestedAt);
    return sent;
  }

  private flushPendingKnocks(): void {
    const nowTs = Date.now();
    for (const [target, requestedAt] of [...this.pendingKnocks.entries()]) {
      if (nowTs - requestedAt > INVITE_KNOCK_TTL_MS) { this.pendingKnocks.delete(target); continue; }
      this.sendInviteKnock(target);
    }
  }

  /** Knocks waiting for a local Gun submission (tests and diagnostics). */
  getPendingKnockTargets(): string[] {
    const nowTs = Date.now();
    return [...this.pendingKnocks.entries()].filter(([, at]) => nowTs - at <= INVITE_KNOCK_TTL_MS).map(([t]) => t);
  }

  onInviteKnock(fn: (callerPeerId: string) => void): () => void {
    this.knockListeners.add(fn);
    return () => { this.knockListeners.delete(fn); };
  }

  // ── Generic registry channels (e.g. public cell listings) ─────────

  private registryHandlers = new Map<string, Set<(fromPeerId: string, payload: unknown) => void>>();
  private attachedRegistryChannels = new Set<string>();
  /** Registry writes requested before Gun relays were ready (slot → entry). */
  private pendingRegistry = new Map<string, { channel: string; payload: unknown }>();

  /**
   * Write one entry into its own registry slot on the Gun presence graph.
   * Writes made before Gun is up are held and flushed once relays connect.
   */
  publishRegistry(channel: string, slot: string, payload: unknown): boolean {
    const adapter = this.gunAdapter;
    let sent = false;
    if (adapter && adapter.canSubmit()) {
      try { sent = adapter.broadcastToAll(channel, payload, { slot }) === true; } catch { sent = false; }
    }
    // Held (latest per slot) until a local submission succeeds.
    if (sent) this.pendingRegistry.delete(slot);
    else this.pendingRegistry.set(slot, { channel, payload });
    return sent;
  }

  /** Listen for registry entries on a channel (works before or after Gun starts). */
  onRegistry(channel: string, fn: (fromPeerId: string, payload: unknown) => void): () => void {
    let set = this.registryHandlers.get(channel);
    if (!set) { set = new Set(); this.registryHandlers.set(channel, set); }
    set.add(fn);
    this.attachRegistryChannel(channel);
    return () => { set!.delete(fn); };
  }

  private attachRegistryChannel(channel: string): void {
    const adapter = this.gunAdapter;
    if (!adapter || this.attachedRegistryChannels.has(channel)) return;
    this.attachedRegistryChannels.add(channel);
    adapter.onMessage(channel, (fromPeerId: string, payload: unknown) => {
      if (this.gunAdapter !== adapter) return;
      this.registryHandlers.get(channel)?.forEach(fn => { try { fn(fromPeerId, payload); } catch { /* ignore */ } });
    });
  }

  private flushRegistry(): void {
    for (const channel of this.registryHandlers.keys()) this.attachRegistryChannel(channel);
    for (const [slot, { channel, payload }] of [...this.pendingRegistry.entries()]) this.publishRegistry(channel, slot, payload);
  }

  private handleInviteKnock(payload: unknown): void {
    const k = readGunPayload(payload) as { id?: string; from?: string; to?: string; at?: number } | null;
    if (!acceptInviteKnock(k, this.localPeerId, this.seenKnocks, Date.now())) return;
    this.knockListeners.forEach(fn => { try { fn(k!.from!); } catch { /* ignore */ } });
  }
  private localPeerId: string | null = null;
  private lastBeaconAt = 0;
  private currentBeaconInterval = GLOBAL_CELL_BEACON_INTERVAL;
  private inEmergency = false;
  private waitingNodes = new Map<string, BusWaitingNode>();
  /** Timestamp of last successful Bus-cycle resolution (Option A or B). */
  private lastBusCycleResolvedAt = 0;
  private busDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private localRoles = new Set<string>();
  private gatewayListeners = new Set<GatewayPeersListener>();

  start(): void {
    if (this.running) return;
    this.running = true;

    const mesh = getSwarmMeshStandalone();
    this.localPeerId = mesh.getPeerId();

    console.log(`${LOG} 🌐 Starting global presence registry (peerId=${this.localPeerId?.slice(0, 16)}, beacon=${GLOBAL_CELL_BEACON_INTERVAL / 1000}s, stale=${GLOBAL_CELL_STALE_THRESHOLD / 1000}s)`);

    // Set up BroadcastChannels
    try {
      this.emitChannel = new BroadcastChannel(BC_EMIT_CHANNEL);
      this.beaconChannel = new BroadcastChannel(BC_BEACON_CHANNEL);
      this.beaconChannel.onmessage = (ev: MessageEvent) => this.handleBeaconMessage(ev.data);
    } catch {
      console.warn(`${LOG} BroadcastChannel unavailable`);
    }

    // Start Gun.js presence (async, non-blocking)
    void this.initGun();

    // Start beacon loop (actual announce waits until mesh is online)
    this.announcePresence();
    this.currentBeaconInterval = GLOBAL_CELL_FAST_BEACON_INTERVAL;
    this.beaconTimer = setInterval(() => {
      this.announcePresence();
      this.adjustBeaconCadence();
    }, this.currentBeaconInterval);
    this.pruneTimer = setInterval(() => this.pruneAndEmit(), PRUNE_INTERVAL);
    this.discoveryPulseTimer = setInterval(() => this.maintainReachabilityPulse(), UNDER_CONNECTED_PRESENCE_INTERVAL);
    this.scheduleOnlinePresenceRetry();
    this.startSynapseMap();
  }

  /**
   * Phase 1 of the Gun neural map: share our live links' topology numbers on
   * this registry and fold everyone else's into the synapse map.
   */
  private startSynapseMap(): void {
    startSynapseExchanger({
      localPeerId: () => this.localPeerId ?? getSwarmMeshStandalone().getPeerId() ?? null,
      publish: (channel, slot, payload) => this.publishRegistry(channel, slot, payload),
      subscribe: (channel, fn) => this.onRegistry(channel, fn),
      isOnline: () => this.isMeshOnline(),
      isShy: () => getShyMode(),
      collect: () => collectLocalSynapses(),
      signer: async () => (await import('./synapseSigner')).getSynapseSigner(),
      knownUserIdOf: (peerId) => libraryUserIdOf(peerId),
    });
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;

    if (this.beaconTimer) { clearInterval(this.beaconTimer); this.beaconTimer = null; }
    if (this.pruneTimer) { clearInterval(this.pruneTimer); this.pruneTimer = null; }
    if (this.discoveryPulseTimer) { clearInterval(this.discoveryPulseTimer); this.discoveryPulseTimer = null; }
    if (this.readinessTimer) { clearInterval(this.readinessTimer); this.readinessTimer = null; }
    this.emitChannel?.close();
    this.emitChannel = null;
    this.beaconChannel?.close();
    this.beaconChannel = null;

    this.gunGeneration++;
    if (this.gunAdapter) {
      try { this.gunAdapter.stop(); } catch { /* ignore */ }
      this.gunAdapter = null;
    }
    // Registry consumers (public listings, synapse map) stay registered and
    // reattach on the next start; knocks belong to the mesh session that ended.
    this.attachedRegistryChannels.clear();
    this.pendingKnocks.clear();
    stopSynapseExchanger();

    if (this.busDebounceTimer) { clearTimeout(this.busDebounceTimer); this.busDebounceTimer = null; }
    this.knownPresence.clear();
    this.waitingNodes.clear();
    this.lastBeaconAt = 0;
    console.log(`${LOG} 🛑 Stopped`);
  }

  // ── Countdown Helper ──────────────────────────────────────────────

  /**
   * Returns the number of milliseconds until the next beacon announcement.
   * Returns 0 if no beacon has been sent yet.
   */
  getNextBeaconInMs(): number {
    if (this.lastBeaconAt === 0 || !this.running) return 0;
    const elapsed = Date.now() - this.lastBeaconAt;
    return Math.max(0, this.currentBeaconInterval - elapsed);
  }

  /**
   * Returns the number of seconds (rounded) until the next beacon.
   */
  getNextBeaconInSeconds(): number {
    return Math.ceil(this.getNextBeaconInMs() / 1000);
  }

  isRunning(): boolean {
    return this.running;
  }

  getKnownPeersCount(): number {
    return this.knownPresence.size;
  }

  /**
   * Return all currently-known (non-stale) peers so SwarmMesh can
   * seed its first cascade without waiting for a BroadcastChannel emit.
   */
  getKnownPeers(): Array<{ peerId: string; trustScore: number; lastSeenAt: number }> {
    const cutoff = Date.now() - GLOBAL_CELL_STALE_THRESHOLD;
    const result: Array<{ peerId: string; trustScore: number; lastSeenAt: number }> = [];
    for (const [, beacon] of this.knownPresence) {
      if (beacon.ts >= cutoff) {
        result.push({ peerId: beacon.peerId, trustScore: beacon.trustScore, lastSeenAt: beacon.ts });
      }
    }
    return result;
  }

  pulsePresence(reason = 'manual-pulse'): void {
    if (!this.running) return;
    console.log(`${LOG} 📣 Presence pulse requested (${reason})`);
    this.announcePresence();
  }

  /**
   * Register a role for this peer (e.g. 'gateway'). Roles are piggybacked
   * on the existing presence beacon so remote peers can discover us.
   */
  setLocalRole(role: string, on: boolean): void {
    const had = this.localRoles.has(role);
    if (on) this.localRoles.add(role); else this.localRoles.delete(role);
    if (this.running && had !== on) {
      console.log(`${LOG} 🎭 Local role '${role}' -> ${on ? 'ON' : 'OFF'}`);
      this.announcePresence();
    }
  }

  /** Return peers whose latest beacon includes the given role. */
  getPeersByRole(role: string): GatewayPeerInfo[] {
    const cutoff = Date.now() - GLOBAL_CELL_STALE_THRESHOLD;
    const out: GatewayPeerInfo[] = [];
    for (const beacon of this.knownPresence.values()) {
      if (beacon.ts < cutoff) continue;
      if (!beacon.roles?.includes(role)) continue;
      out.push({ peerId: beacon.peerId, trustScore: beacon.trustScore, lastSeenAt: beacon.ts });
    }
    return out;
  }

  getGatewayPeers(): GatewayPeerInfo[] {
    return this.getPeersByRole('gateway');
  }

  subscribeGatewayPeers(fn: GatewayPeersListener): () => void {
    this.gatewayListeners.add(fn);
    try { fn(this.getGatewayPeers()); } catch { /* ignore */ }
    return () => { this.gatewayListeners.delete(fn); };
  }

  private emitGatewayPeers(): void {
    if (this.gatewayListeners.size === 0) return;
    const snap = this.getGatewayPeers();
    for (const fn of this.gatewayListeners) {
      try { fn(snap); } catch { /* ignore */ }
    }
  }

  private maintainReachabilityPulse(): void {
    if (!this.running) return;

    const mesh = getSwarmMeshStandalone();
    const stats = mesh.getStats();
    if (stats.phase !== 'online') return;
    if (stats.connectedPeers >= UNDER_CONNECTED_TARGET_CONNECTIONS) return;

    const severelyUnder = stats.connectedPeers < EMERGENCY_PEER_THRESHOLD;
    const minGap = severelyUnder
      ? EMERGENCY_PRESENCE_INTERVAL
      : UNDER_CONNECTED_PRESENCE_INTERVAL;
    if (Date.now() - this.lastBeaconAt < minGap) return;

    console.log(
      `${LOG} ${severelyUnder ? '🚨 EMERGENCY' : '🔁 Under-connected'} reachability pulse ` +
      `(peers=${stats.connectedPeers}/${UNDER_CONNECTED_TARGET_CONNECTIONS})`
    );
    this.announcePresence();

    // Re-scan registry: re-emit known peers so the mesh runs an expansion
    // pass against any cached-but-unreached peer (covers cases where no new
    // Gun event arrived but a cooldown has elapsed).
    const known = this.getKnownPeers();
    if (known.length > 0) {
      const event: GlobalCellPeerEvent = { type: 'discovered', peers: known };
      try { this.emitChannel?.postMessage(event); } catch { /* ignore */ }
      console.log(`${LOG} 🔄 Re-emitted ${known.length} known peer(s) for expansion retry`);
    }

    // Emergency escalation: also poke the beacon cadence so we re-evaluate
    // immediately rather than waiting for the next full beacon tick.
    if (severelyUnder) this.adjustBeaconCadence();
  }

  /**
   * Adapt the beacon cadence: fast (8s) while under-connected, slow (45s)
   * once the mesh has reached its target. Restarts the timer when the
   * cadence flips so we don't have to wait for the current tick to finish.
   */
  private adjustBeaconCadence(): void {
    if (!this.running) return;
    const mesh = getSwarmMeshStandalone();
    const stats = mesh.getStats();
    let desired: number;
    if (stats.connectedPeers >= UNDER_CONNECTED_TARGET_CONNECTIONS) {
      desired = GLOBAL_CELL_BEACON_INTERVAL;
    } else if (stats.connectedPeers < EMERGENCY_PEER_THRESHOLD) {
      desired = GLOBAL_CELL_EMERGENCY_BEACON_INTERVAL;
    } else {
      desired = GLOBAL_CELL_FAST_BEACON_INTERVAL;
    }

    const nowEmergency = stats.connectedPeers < EMERGENCY_PEER_THRESHOLD;
    if (nowEmergency !== this.inEmergency) {
      this.inEmergency = nowEmergency;
      console.log(
        `${LOG} ${nowEmergency ? '🚨 Entering EMERGENCY mode' : '✅ Leaving emergency mode'} ` +
        `(peers=${stats.connectedPeers}, threshold=${EMERGENCY_PEER_THRESHOLD})`
      );
    }

    if (desired === this.currentBeaconInterval) return;

    this.currentBeaconInterval = desired;
    if (this.beaconTimer) clearInterval(this.beaconTimer);
    this.beaconTimer = setInterval(() => {
      this.announcePresence();
      this.adjustBeaconCadence();
    }, this.currentBeaconInterval);
    console.log(`${LOG} ⏱️ Beacon cadence -> ${this.currentBeaconInterval / 1000}s`);
  }

  // ── Gun.js Init ────────────────────────────────────────────────────

  private async initGun(): Promise<void> {
    const generation = ++this.gunGeneration;
    let adapter: import('./transports/gunAdapter').GunAdapter | null = null;
    try {
      const { GunAdapter } = await import('./transports/gunAdapter');
      if (generation !== this.gunGeneration || !this.running) return;
      adapter = new GunAdapter({
        peers: GUN_RELAYS,
        graphKey: GUN_GRAPH_KEY,
        channelName: 'global-cell-gun',
        registryMode: true,
        // Shares relay sockets with the stalled-dial inbox and room graph.
        trafficClass: 'coordination',
      });
      await adapter.start({ peerId: this.localPeerId ?? getSwarmMeshStandalone().getPeerId() });
      if (generation !== this.gunGeneration || !this.running) {
        // stop() ran while Gun was starting: this start owns its adapter and releases it.
        adapter.stop();
        return;
      }
      this.gunAdapter = adapter;

      // Listen for presence messages via Gun
      adapter.onMessage('presence', (_fromPeerId: string, payload: unknown) => {
        if (this.gunAdapter !== adapter) return;
        const beacon = readGunBeacon(payload);
        if (beacon && beacon.peerId !== this.localPeerId) {
          this.recordPresence(beacon);
        }
      });

      adapter.onMessage('invite-knock', (_from: string, payload: unknown) => {
        if (this.gunAdapter === adapter) this.handleInviteKnock(payload);
      });
      this.flushPendingKnocks();
      this.flushRegistry();

      console.log(`${LOG} ✅ Gun.js presence registry active`);
      this.announcePresence();
      this.scheduleOnlinePresenceRetry();
    } catch (err) {
      if (adapter && this.gunAdapter !== adapter) { try { adapter.stop(); } catch { /* ignore */ } }
      console.warn(`${LOG} Gun.js unavailable — using BroadcastChannel only`, err);
    }
  }

  private isMeshOnline(): boolean {
    try {
      return getSwarmMeshStandalone().getStats().phase === 'online';
    } catch {
      return false;
    }
  }

  private scheduleOnlinePresenceRetry(): void {
    if (this.readinessTimer || !this.running) return;

    if (this.isMeshOnline()) {
      this.announcePresence();
      return;
    }

    this.readinessTimer = setInterval(() => {
      if (!this.running) {
        if (this.readinessTimer) {
          clearInterval(this.readinessTimer);
          this.readinessTimer = null;
        }
        return;
      }

      if (!this.isMeshOnline()) return;

      if (this.readinessTimer) {
        clearInterval(this.readinessTimer);
        this.readinessTimer = null;
      }

      console.log(`${LOG} ⚡ Mesh is online — announcing reachability now`);
      this.announcePresence();
    }, ONLINE_READINESS_POLL_MS);
  }

  // ── Announce Presence ──────────────────────────────────────────────

  private announcePresence(): void {
    const mesh = getSwarmMeshStandalone();
    this.localPeerId = mesh.getPeerId();
    if (!this.localPeerId) return;

    if (mesh.getStats().phase !== 'online') {
      this.scheduleOnlinePresenceRetry();
      return;
    }

    const trustScore = this.computeLocalTrustScore(mesh);
    const conns = mesh.getStats().connectedPeers ?? 0;

    const beacon: PresenceBeacon = {
      peerId: this.localPeerId,
      trustScore,
      ts: Date.now(),
      location: currentLocationTag(),
      conns,
      ...(isHelperOnDuty(this.localPeerId, conns) ? { helper: true } : {}),
      ...(this.localRoles.size > 0 ? { roles: Array.from(this.localRoles) } : {}),
    };

    this.lastBeaconAt = Date.now();

    // Broadcast via BroadcastChannel (same-origin tabs)
    try {
      this.beaconChannel?.postMessage(beacon);
    } catch { /* ignore */ }

    // Broadcast via Gun.js (cross-device)
    if (this.gunAdapter) {
      try {
        this.gunAdapter.broadcastToAll('presence', JSON.stringify(beacon));
      } catch { /* ignore */ }
    }

    recordP2PDiagnostic({
      level: 'info',
      source: 'bootstrap',
      code: 'cell-beacon-announce',
      message: `Beacon announced (trust=${trustScore.toFixed(2)}, known=${this.knownPresence.size})`,
      context: { trustScore, knownPeers: this.knownPresence.size },
    });
  }

  // ── Compute Local Trust Score ──────────────────────────────────────

  private computeLocalTrustScore(mesh: ReturnType<typeof getSwarmMeshStandalone>): number {
    const stats = mesh.getMiningStats();
    if (!stats) return 0.3;

    const { confirmedBlocks, blocksMinedTotal, chunksServed, peersDiscovered } = stats;

    const miningRatio = blocksMinedTotal > 0
      ? confirmedBlocks / blocksMinedTotal
      : 0;

    const contentRatio = Math.min(1.0,
      peersDiscovered > 0 ? chunksServed / peersDiscovered : 0
    );

    const score = 0.6 * miningRatio + 0.4 * contentRatio;

    if (blocksMinedTotal === 0 && chunksServed === 0) return 0.3;

    return Math.max(0, Math.min(1, score));
  }

  // ── Handle Incoming Beacons ────────────────────────────────────────

  private handleBeaconMessage(data: unknown): void {
    const beacon = data as PresenceBeacon;
    if (!beacon || !beacon.peerId || beacon.peerId === this.localPeerId) return;
    this.recordPresence(beacon);
  }

  private recordPresence(beacon: PresenceBeacon): void {
    const existing = this.knownPresence.get(beacon.peerId);
    // Only update if newer
    if (existing && existing.ts >= beacon.ts) return;

    const isNew = !existing;
    this.knownPresence.set(beacon.peerId, beacon);
    this.recordWaitingNode(beacon);

    const rolesChanged = (existing?.roles?.join(',') ?? '') !== (beacon.roles?.join(',') ?? '');
    if (isNew || rolesChanged) this.emitGatewayPeers();
    if (isNew) this.maybeKnockBack(beacon);

    recordP2PDiagnostic({
      level: 'info',
      source: 'bootstrap',
      code: isNew ? 'cell-beacon-new-peer' : 'cell-beacon-update',
      message: isNew
        ? `New peer discovered: ${beacon.peerId.slice(0, 16)} (trust=${beacon.trustScore.toFixed(2)})`
        : `Beacon update: ${beacon.peerId.slice(0, 16)} (trust=${beacon.trustScore.toFixed(2)})`,
      context: { peerId: beacon.peerId, trustScore: beacon.trustScore, isNew },
    });

    const event: GlobalCellPeerEvent = {
      type: 'discovered',
      peers: [{ peerId: beacon.peerId, trustScore: beacon.trustScore, lastSeenAt: beacon.ts }],
    };
    try {
      this.emitChannel?.postMessage(event);
    } catch { /* ignore */ }
    console.log(
      `${LOG} ⚡ Immediate emit for ${isNew ? 'new peer' : 'peer update'} ${beacon.peerId.slice(0, 16)}`
    );

    // Event-driven Bus evaluation: don't wait up to 15s for the prune tick.
    this.scheduleBusEvaluation();
  }

  /** Answer a newly discovered peer with our own beacon (throttled). */
  private maybeKnockBack(beacon: PresenceBeacon): void {
    if (!this.running) return;
    let localConns = 0;
    try {
      const stats = getSwarmMeshStandalone().getStats();
      if (stats.phase !== 'online') return;
      localConns = stats.connectedPeers ?? 0;
    } catch {
      return;
    }
    if (!shouldKnockBack(true, beacon.ts, localConns, this.lastBeaconAt)) return;
    console.log(`${LOG} 🚪 Knock-back to new peer ${beacon.peerId.slice(0, 16)}`);
    this.announcePresence();
  }

  /** Debounced Bus cycle triggered by beacon arrivals. */
  private scheduleBusEvaluation(): void {
    if (!this.running || this.busDebounceTimer) return;
    this.busDebounceTimer = setTimeout(() => {
      this.busDebounceTimer = null;
      if (!this.running) return;
      const live = this.getKnownPeers();
      if (live.length === 0) return;
      this.runConnectionBusCycle(live);
    }, BUS_EVENT_DEBOUNCE_MS);
  }

  // ── Prune & Emit ──────────────────────────────────────────────────

  private pruneAndEmit(): void {
    const cutoff = Date.now() - GLOBAL_CELL_STALE_THRESHOLD;
    const livePeers: GlobalCellPeerEvent['peers'] = [];

    for (const [peerId, beacon] of this.knownPresence) {
      if (beacon.ts < cutoff) {
        this.knownPresence.delete(peerId);
        if (beacon.roles?.includes('gateway')) this.emitGatewayPeers();
        continue;
      }
      livePeers.push({
        peerId: beacon.peerId,
        trustScore: beacon.trustScore,
        lastSeenAt: beacon.ts,
      });
    }

    if (livePeers.length === 0) return;

    this.runConnectionBusCycle(livePeers);

    // Emit to SwarmMesh via BroadcastChannel
    const event: GlobalCellPeerEvent = { type: 'discovered', peers: livePeers };
    try {
      this.emitChannel?.postMessage(event);
    } catch { /* ignore */ }

    console.log(`${LOG} 📡 Emitting ${livePeers.length} live peer(s) from global presence`);
  }

  private recordWaitingNode(beacon: PresenceBeacon): void {
    const existing = this.waitingNodes.get(beacon.peerId);
    if (!existing) {
      this.waitingNodes.set(beacon.peerId, {
        peerId: beacon.peerId,
        firstSeenAt: beacon.ts,
        lastSeenAt: beacon.ts,
        trustScore: beacon.trustScore,
      });
      return;
    }

    existing.lastSeenAt = beacon.ts;
    existing.trustScore = beacon.trustScore;
  }

  /**
   * Connection Bus cycle:
   * - If we are connected, pull the longest-waiting node onto the mesh.
   * - If we are waiting, prefer the strongest available peer and then
   *   longest-waiting fairness as a deterministic fallback.
   */
  private runConnectionBusCycle(
    livePeers: Array<{ peerId: string; trustScore: number; lastSeenAt: number }>
  ): void {
    if (!this.running || !this.localPeerId) return;

    const mesh = getSwarmMeshStandalone();
    const stats = mesh.getStats();
    if (stats.phase !== 'online') return;
    // Cell discovery is automatic dialing: honour the Auto-connect switch.
    if (!mesh.isAutoConnectEnabled()) return;

    const nowTs = Date.now();
    const staleCutoff = nowTs - GLOBAL_CELL_STALE_THRESHOLD;
    const connectedPeers = new Set(mesh.getConnectedPeers());

    for (const [peerId, node] of this.waitingNodes) {
      if (node.lastSeenAt < staleCutoff || connectedPeers.has(peerId)) {
        this.waitingNodes.delete(peerId);
      }
    }

    const localLocation = currentLocationTag();
    const localId = this.localPeerId;
    const localConns = connectedPeers.size;

    const waiting = livePeers
      .filter((peer) => peer.peerId !== this.localPeerId)
      .filter((peer) => !connectedPeers.has(peer.peerId))
      .map((peer) => {
        const tracked = this.waitingNodes.get(peer.peerId);
        const beacon = this.knownPresence.get(peer.peerId);
        const smoothness = computeSmoothness(
          peer.trustScore,
          peer.peerId,
          stats.connectedPeers,
          UNDER_CONNECTED_TARGET_CONNECTIONS,
          nowTs,
        );
        return {
          ...peer,
          waitAgeMs: tracked ? nowTs - tracked.firstSeenAt : 0,
          smoothness,
          sameRoom: !!beacon?.location && beacon.location === localLocation,
          remoteConns: typeof beacon?.conns === 'number' ? beacon.conns : null,
          helper: beacon?.helper === true,
        };
      })
      // Deterministic arbitration — exactly one side of every pair dials,
      // which removes the simultaneous-offer (glare) collisions. Helpers on
      // duty also pull in newcomers that have waited past the grace window.
      .filter((peer) => shouldLocalDial(localConns, peer.remoteConns, localId, peer.peerId, {
        helperOnDuty: isHelperOnDuty(localId, localConns, nowTs),
        remoteWaitMs: peer.waitAgeMs,
      }));

    if (waiting.length === 0) {
      this.maybeForceLoopGuarantee(nowTs);
      return;
    }

    // Same-surface peers (same room / Brain / Explore) always sort first.
    const roomFirst = (a: { sameRoom: boolean }, b: { sameRoom: boolean }) =>
      Number(b.sameRoom) - Number(a.sameRoom);

    let candidate: (typeof waiting)[number] | null = null;
    let resolutionMode: 'connected→waiting' | 'waiting→smoothest' | 'waiting→pair' = 'connected→waiting';

    if (localConns > 0) {
      // Local Connected: prefer longest-waiting (fairness), smoothness as tiebreaker.
      candidate = waiting
        .slice()
        .sort((a, b) => roomFirst(a, b) || (b.waitAgeMs - a.waitAgeMs) || (b.smoothness - a.smoothness))[0] ?? null;
      resolutionMode = 'connected→waiting';
    } else {
      // Local Waiting (Gun.js flow): dial the most recently active user in the
      // Cell — helpers first, then freshest beacon. Arbitration above already
      // guarantees the partner is listening rather than dialing back at us.
      candidate = selectWaitingCandidate(waiting);
      resolutionMode = (candidate?.remoteConns ?? 0) > 0 ? 'waiting→smoothest' : 'waiting→pair';
    }

    if (!candidate) return;

    // Bus dials go through the backoff-respecting auto path — never the
    // manual path, which resets failure cooldowns on every beacon cycle.
    const connected = mesh.dialViaBus(candidate.peerId);
    if (!connected) return;
    this.lastBusCycleResolvedAt = nowTs;

    const waitSeconds = Math.floor(candidate.waitAgeMs / 1000);
    const mode = resolutionMode;
    console.log(
      `${LOG} 🚌 Bus cycle linked ${candidate.peerId.slice(0, 16)} ` +
      `(mode=${mode}, smooth=${candidate.smoothness.toFixed(2)}, ` +
      `trust=${candidate.trustScore.toFixed(2)}, wait=${waitSeconds}s)`
    );
    recordP2PDiagnostic({
      level: 'info',
      source: 'bootstrap',
      code: mode === 'waiting→pair' ? 'cell-bus-pair' : 'cell-bus-connect',
      message: `Bus cycle linked ${candidate.peerId.slice(0, 16)} (${mode})`,
      context: {
        mode,
        peerId: candidate.peerId,
        trustScore: candidate.trustScore,
        smoothness: candidate.smoothness,
        waitSeconds,
        connectedPeers: connectedPeers.size,
      },
    });
  }

  /**
   * One-loop guarantee: if a full beacon interval has elapsed without any
   * Bus-cycle resolution while waiting nodes still exist, pulse presence so
   * the next emit happens immediately rather than waiting for the next prune.
   * Cheap no-op when the mesh is healthy.
   */
  private maybeForceLoopGuarantee(nowTs: number): void {
    if (this.waitingNodes.size === 0) return;
    const elapsed = nowTs - this.lastBusCycleResolvedAt;
    if (elapsed < this.currentBeaconInterval) return;
    this.lastBusCycleResolvedAt = nowTs;
    console.log(`${LOG} 🛟 Bus loop-guarantee pulse (waiting=${this.waitingNodes.size})`);
    this.pulsePresence('bus-loop-guarantee');
  }
}

// ── Synapse map collection ────────────────────────────────────────────────

/**
 * Our open links as synapse edges: mesh peer id, handshake smoothness,
 * smoothed RTT and the neural weight we give the peer. Topology numbers only.
 */
function collectLocalSynapses(): { conns: number; phi: number | null; edges: SynapseEdge[] } {
  const mesh = getSwarmMeshStandalone();
  const connected = new Set(mesh.getConnectedPeers());
  const now = Date.now();
  const engine = neuralEngineForSynapses();
  const edges: SynapseEdge[] = [];
  for (const peer of mesh.getPeerDetails()) {
    if (!connected.has(peer.peerId)) continue;
    let weight = 0;
    try { weight = engine ? Math.max(0, engine.getPeerScore(peer.peerId)) : 0; } catch { /* engine optional */ }
    edges.push({
      to: peer.peerId,
      smoothness: getSmoothness(peer.peerId, now),
      latencyMs: peer.avgRttMs ?? getSmoothedRtt(peer.peerId),
      weight,
    });
  }
  let phi: number | null = null;
  try { phi = engine ? engine.getPhiSnapshot().phi : null; } catch { /* engine optional */ }
  return { conns: connected.size, phi, edges };
}

/** The user id our Connection Library learned from this peer (direct-link profile exchange). */
function libraryUserIdOf(peerId: string): string | null {
  try {
    return getSwarmMeshStandalone().getLibrary().find((p) => p.peerId === peerId)?.userId ?? null;
  } catch {
    return null;
  }
}

type SharedNeural = ReturnType<typeof import('./sharedNeuralEngine')['getSharedNeuralEngine']>;
let synapseNeuralModule: typeof import('./sharedNeuralEngine') | null = null;
let synapseNeuralLoading = false;

/** The shared neural engine once loaded (kept out of this module's static graph). */
function neuralEngineForSynapses(): SharedNeural | null {
  if (synapseNeuralModule) return synapseNeuralModule.getSharedNeuralEngine();
  if (!synapseNeuralLoading) {
    synapseNeuralLoading = true;
    void import('./sharedNeuralEngine')
      .then((m) => { synapseNeuralModule = m; })
      .catch(() => { synapseNeuralLoading = false; });
  }
  return null;
}

// ── Smoothness computation (pure, exported for tests) ────────────────────

/**
 *   smoothness = 0.45·trust + 0.25·S_smooth + 0.20·(1 − rttNorm) + 0.10·(1 − loadNorm)
 *
 * - trust:     beacon-supplied trust score                              ∈ [0,1]
 * - S_smooth:  synapse memory of past handshakes for this peer          ∈ [0,1]
 *              (no memory yet: damped network view from the synapse map)
 * - rttNorm:   smoothed RTT clamped to [0, 600 ms] then normalized      ∈ [0,1]
 * - loadNorm:  local mesh fullness = connected/target                   ∈ [0,1]
 */
export function computeSmoothness(
  trust: number,
  peerId: string,
  connectedPeers: number,
  targetConnections: number,
  now = Date.now(),
): number {
  const t = clamp01(trust);
  let s = getSmoothness(peerId, now);
  let rtt = getSmoothedRtt(peerId);
  // No first-hand memory of this peer: borrow the network's synaptic map
  // (damped and confidence-scaled, so a few forged reports cannot dominate).
  if (!hasSynapse(peerId)) {
    const view = getNetworkSynapseView(peerId, now);
    if (view) {
      noteSynapseAssist();
      s = SYNAPSE_NETWORK_DAMPING * view.smoothness * view.confidence;
      if (rtt === null && view.latencyMs !== null) rtt = view.latencyMs;
    }
  }
  const rttNorm = rtt === null ? 0.5 : clamp01(Math.min(rtt, 600) / 600);
  const loadNorm = targetConnections > 0
    ? clamp01(connectedPeers / targetConnections)
    : 0;
  const score =
    0.45 * t +
    0.25 * s +
    0.20 * (1 - rttNorm) +
    0.10 * (1 - loadNorm);
  return clamp01(score);
}

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

/**
 * Deterministic dial arbitration — prevents WebRTC glare (both sides offering
 * at once, which forces both into a retry cooldown).
 *
 * Rules:
 *   - Isolated peer dials a connected peer (the connected side stays passive),
 *     except that a helper on duty dials an isolated newcomer that has waited
 *     at least NEWCOMER_RESCUE_GRACE_MS: by then the newcomer's own dial has
 *     either failed or never happened (it may not have heard us).
 *   - Otherwise (both isolated, both connected, or unknown) the lower peerId dials.
 */
export function shouldLocalDial(
  localConns: number,
  remoteConns: number | null,
  localPeerId: string,
  remotePeerId: string,
  options: { helperOnDuty?: boolean; remoteWaitMs?: number } = {},
): boolean {
  if (remoteConns !== null) {
    if (localConns === 0 && remoteConns > 0) return true;
    if (localConns > 0 && remoteConns === 0) {
      return options.helperOnDuty === true && (options.remoteWaitMs ?? 0) >= NEWCOMER_RESCUE_GRACE_MS;
    }
  }
  return localPeerId < remotePeerId;
}
