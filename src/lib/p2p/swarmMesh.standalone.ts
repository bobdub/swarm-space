import { APP_DB_NAME, networkScoped } from "@/lib/blockchain/network";
import { setLiveLibrary } from './liveLibrary';
import { isContentBurned } from '@/lib/blockchain/burnVaultStore';
import { rankBySynapticPath, recordSourceOutcome } from './synapticDispatch';
import { dropNodeBlock, noteNodeBlock } from './accountNodeBlocks';
import { forgetBlockedNode, isAuthorBlocked, listBlockedNodeContent, recordBlockedNode, resumeNodeContent, stopSupportingNodeContent } from '../content/blockedNodeContent';
import { runCooperatively, stringifyCooperatively, stringifySteps } from './cooperativeWork';
import { observeConnections, getConnectionAffinity } from './connectionAffinity';
import {
  isChunkUnsupported,
  isManifestUnsupported,
  isPostUnsupported,
  listUnsupportedPosts,
  subscribeUnsupportedPosts,
  hydrateUnsupportedPosts,
} from '@/lib/content/unsupportedPostsStore';
import { DEFAULT_ICE_SERVERS } from './iceServers';
import { StalledDialTracker, type StallReason } from './stalledDials';
import { DiscoveryTelemetry } from './discoveryTelemetry';
import { MeshRelayLink } from './meshRelayLink';
import { fitsRelay, isRelayableMessage, RelayPresenceThrottle, summarizeCandidatePairs, type StallDiagnosis } from './meshRelayPolicy';
import { isPublicWalletAddress } from '@/lib/uqrc/namespaceIdentity';
import { FUTURE_LIMIT_MS, getChainMark, planCatchup, saveChainMark, type ChainMark } from '@/lib/blockchain/chainCatchup';
import { minesNow, sharesFiles, waitToShare } from './backgroundSharing';
import { KeptApart, type DialIntent } from './keptApart';
import { localSignalingEndpoint, resolveSignalingEndpoints, signalingAnswers, SignalingEndpointRotation, type SignalingEndpoint } from './signalingEndpoints';
import { networkNow, recordPeerClockSample } from '@/lib/time/networkClock';
import { appReleasePacket, getAppVersionWatch } from './appVersion';
import { sendReleaseWhenClear } from './releaseHandshake';
import { GUN_RELAYS } from './gunRelays';
import { getFlushedAssets, saveFlushedAssets, clearFlushedAsset } from './flushedAssets';
import { isCellScoped } from './userCell';
import {
  PRIVATE_PROJECT_PROOF_TTL_MS,
  decideIncomingPrivateProject,
  isOnProject,
  isPrivateProjectRecord,
  privateProjectProofPayload,
  projectMembers,
  projectUpdatedAt,
  toBase64 as privateProjectToBase64,
  verifyPrivateProjectProof,
} from './privateProjectSync';
import {
  clearGuestRevoked,
  clearProjectLeft,
  noteGuestRevoked,
  noteProjectDeleted,
  noteProjectJoined,
  noteProjectLeft,
  projectJoinedAt,
  projectLeftAt,
  revokedFrom,
  projectsDeleted,
  projectsLeft,
  projectsRevokedFor,
} from './privateProjectLedger';
import { loadOrCreateNodeId, newNodeId } from './nodeIdentity';
import { MeshTab } from './meshTab';
import { agentTab } from '@/lib/agents/agentTab';
import { parseHotBoxPath } from '@/lib/hotbox/hotboxInvite';
import { isPrivateProjectContent, privateProjectOf } from './privateProjectContent';
import { isLaterCopy, proveOwnContent, storeFromPeer, type AuthoredKind } from './authorProof';
import {
  deliverPrivateRoomSignal,
  forgetPrivateProjectRoom,
  isPrivateRoomMember,
  notePrivateProjectRoom,
  projectIdForRoom,
  setPrivateRoomTransport,
  syncPrivateProjectRooms,
} from './privateProjectRooms';

/**
 * ═══════════════════════════════════════════════════════════════════════
 * SWARM MESH — Production P2P Connection & Content Serving Script
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Cloned from builderMode.standalone.ts — the proven working foundation.
 * Fully self-contained. Zero imports from other project modules.
 *
 * Key differences from Builder Mode:
 *   - AUTO-CONNECTS via Cascade: Global Cell → Library → Manual fallback
 *   - Discovery via Gun.js Public Cell beacons (45s interval, 75s freshness)
 *   - Cell-based retry: if no peers found, retries every 30s using cell discoveries
 *   - Mining enabled by default (automatic upon connection)
 *   - Library exchange: connected peers share their contact lists for mesh growth
 *
 * Design principles (inherited from the retired Test Mode, docs/archive/TEST_MODE.md):
 *   - No abort controllers — clean lifecycle
 *   - No shared state with other modules
 *   - PeerJS instance is never re-created while one is still alive
 *   - Identity is sacred: same Peer ID across all sessions
 * ═══════════════════════════════════════════════════════════════════════
 */

// ── Inline Utilities ───────────────────────────────────────────────────

/** The fields of a chain block this file reads (full type lives in blockchain/types). */
interface SwarmBlockShape {
  index: number;
  hash: string;
  previousHash: string;
  [key: string]: unknown;
}

function now(): number {
  return Date.now();
}

// Keep this module standalone: guest identities may relay, but never mine.
export function isGuestMiningSession(): boolean {
  try {
    const user = JSON.parse(localStorage.getItem(networkScoped('me')) || 'null');
    return user?._guest === true;
  } catch { return true; }
}

// ── Network Genesis — inline helpers (standalone, no imports) ──────────

const NETWORK_GENESIS_KEY = 'swarm-network-genesis';

function getNetworkGenesisTimestamp(): number {
  try {
    const stored = localStorage.getItem(NETWORK_GENESIS_KEY);
    if (stored) {
      const ts = parseInt(stored, 10);
      if (!isNaN(ts) && ts > 0) return ts;
    }
  } catch { /* ignore */ }
  try {
    const birth = localStorage.getItem('entity-voice-birth-timestamp');
    if (birth) {
      const ts = parseInt(birth, 10);
      if (!isNaN(ts) && ts > 0) return ts;
    }
  } catch { /* ignore */ }
  return Date.now();
}

function adoptOlderGenesis(peerGenesis: number): boolean {
  if (!peerGenesis || isNaN(peerGenesis) || peerGenesis <= 0) return false;
  const n = Date.now();
  if (peerGenesis > n + 3600_000) return false;
  if (peerGenesis < new Date('2024-01-01').getTime()) return false;
  const current = getNetworkGenesisTimestamp();
  if (peerGenesis < current) {
    try { localStorage.setItem(NETWORK_GENESIS_KEY, String(peerGenesis)); } catch { /* ignore */ }
    console.log(`[SwarmMesh] 🌱 Adopted older network genesis: ${new Date(peerGenesis).toISOString()}`);
    return true;
  }
  return false;
}

// ── Storage Keys ───────────────────────────────────────────────────────

const KEYS = {
  FLAGS: 'swarm-mesh-flags',
  TOGGLES: 'swarm-mesh-toggles',
  CONNECTION_LIBRARY: 'swarm-mesh-connection-library',
  BLOCKED_PEERS: 'swarm-mesh-blocked-peers',
  MINING_STATS: 'swarm-mesh-mining-stats',
} as const;

// ── Types ──────────────────────────────────────────────────────────────

export type SwarmPhase =
  | 'off'
  | 'connecting'
  | 'online'
  | 'reconnecting'
  | 'failed';


/** A mesh content item must travel under its own data's id, or a peer could file one item over another. */
function isItemOwnData(item: { id: string; type: string; data?: unknown }): boolean {
  const id = (item.data as { id?: unknown } | undefined)?.id;
  if (id === undefined) return true;
  return item.id === (item.type === 'project' ? `project:${String(id)}` : id);
}

/** The author of a mesh content item: its post data's author, else the envelope's. */
function itemAuthor(item: { author?: unknown; data?: unknown }): string | undefined {
  const data = (item.data ?? {}) as { author?: unknown };
  if (typeof data.author === 'string' && data.author) return data.author;
  return typeof item.author === 'string' ? item.author : undefined;
}

export interface SwarmFlags {
  enabled: boolean;
  lastOnlineAt: number | null;
}

export interface SwarmToggles {
  autoConnect: boolean;
  mining: boolean;
  libraryExchange: boolean;
}

export interface SwarmPeer {
  peerId: string;
  connectedAt: number;
  lastActivity: number;
  messagesReceived: number;
  messagesSent: number;
  avgRttMs: number | null;
  /** When the newest ping this channel answered was sent. */
  lastPongFor?: number;
  lastRttMs: number | null;
  source: 'bootstrap' | 'library' | 'manual' | 'exchange';
  /** Timestamp of last mining broadcast received from this peer */
  lastMinedBlock: number | null;
  /** RTT measured from mining-ack round-trip */
  miningRtt: number | null;
}

export interface LibraryPeer {
  peerId: string;
  userId?: string;
  walletAddress?: string;
  namespaceId?: string;
  discriminator?: string;
  connectedDurationMs?: number;
  lastInteractionAt?: number;
  nodeId: string;
  alias: string;
  addedAt: number;
  lastSeenAt: number;
  autoConnect: boolean;
  source: 'bootstrap' | 'library' | 'manual' | 'exchange';
  displayName?: string;
  username?: string;
  avatarRef?: string;
  /** Trust score computed from mining + content contribution (0-1) */
  trustScore?: number;
  /** Last time a data channel to this peer was actually open (0/absent = never). */
  lastConnectedAt?: number;
}

export interface ContentItem {
  id: string;
  type: 'post' | 'chunk' | 'comment' | 'project';
  data: unknown;
  author: string;
  timestamp: number;
  hash: string;
}

export interface MiningStats {
  /** Blocks produced by this node */
  blocksMinedTotal: number;
  /** Blocks received & relayed from other peers */
  blocksRelayed: number;
  /** Peer discovery events facilitated (PEX exchanges) */
  peersDiscovered: number;
  /** Heartbeats sent to keep mesh alive */
  heartbeatsSent: number;
  /** Heartbeat acks received back */
  heartbeatsReceived: number;
  /** Data chunks served to peers (content sync) */
  chunksServed: number;
  /** Mining-acks received (connection quality probes answered) */
  acksReceived: number;
  /** Timestamp of last block mined (ms) */
  lastBlockMinedAt: number | null;
  /** Timestamp of last heartbeat sent (ms) */
  lastHeartbeatAt: number | null;

  // ── CREATOR Proof Fields ──
  /** Blocks confirmed by mesh consensus */
  confirmedBlocks: number;
  /** Blocks mined but awaiting peer votes */
  pendingBlocks: number;
  /** Blocks without content activity (reduced reward) */
  hollowBlocks: number;
  /** Hollow blocks that later reached consensus (paid at 50%) */
  confirmedHollowBlocks: number;
  /** Timestamp of last consensus-confirmed block */
  lastConfirmedAt: number | null;
  /** Content activity multiplier (1.0 base, up to 2.0 for active seeders) */
  contentMultiplier: number;
  /** Whether the node is currently seeding content */
  seedingActive: boolean;
  /** Chunks served since last block was mined */
  chunksServedSinceLastBlock: number;
  /** Current block height (confirmed) */
  blockHeight: number;
  /** Blocks that failed consensus */
  consensusFailures: number;

  // ── Legacy (kept for backward compat with stored data) ──
  /** @deprecated use blocksRelayed */
  transactionsProcessed: number;
  /** @deprecated use chunksServed */
  spaceHosted: number;
}

export interface SwarmMeshStandaloneStats {
  phase: SwarmPhase;
  peerId: string | null;
  nodeId: string;
  connectedPeers: number;
  contentItems: number;
  uptimeMs: number;
  reconnectAttempt: number;
  flags: SwarmFlags;
  toggles: SwarmToggles;
  miningStats: MiningStats;
  bootstrapOnline: number;
  libraryOnline: number;
  assetSync: AssetSyncStats;
}

/**
 * Why an unfinished file isn't moving: nobody is connected, everybody
 * connected was asked and none could send it, its pieces were moved to the
 * member's own server on purpose, the member stopped supporting it, or its turn simply hasn't come yet.
 */
export type AssetWaitReason = 'offline' | 'no-source' | 'on-server' | 'stopped' | 'soon';

export interface AssetSyncStats {
  manifestsPulled: number;
  chunksPulled: number;
  chunksServed: number;
  pendingManifests: number;
  activeRetries: number;
  queuedOffline?: number;
}

type ConnectionSource = 'bootstrap' | 'library' | 'manual' | 'exchange';

type SwarmSignalingEndpoint = SignalingEndpoint;

type PhaseHandler = (phase: SwarmPhase) => void;
type PeerHandler = (peers: SwarmPeer[]) => void;
type ContentHandler = (item: ContentItem) => void;
type ContentChangeHandler = (items: ContentItem[]) => void;
type AlertHandler = (message: string, level: 'info' | 'warn' | 'error') => void;
type LibraryHandler = (peers: LibraryPeer[]) => void;
type ToggleHandler = (toggles: SwarmToggles) => void;
type MiningHandler = (stats: MiningStats) => void;

interface PendingAssetRequest {
  resolve: (message: Record<string, unknown> | null) => void;
  timeoutId: ReturnType<typeof setTimeout>;
  expectedType: 'manifest-response' | 'chunk-response';
}

interface StoredManifestLike {
  fileId?: string;
  chunks?: string[];
  fileKey?: string;
  [key: string]: unknown;
}

interface StoredChunkLike {
  ref?: string;
  [key: string]: unknown;
}

// ── Constants ──────────────────────────────────────────────────────────

/** After another tab hands over, the signaling server may hold our ID a moment longer. */
const TAB_TAKEOVER_MS = 15_000;
const TAB_TAKEOVER_RETRY_MS = 1_000;
const RECONNECT_INTERVALS = [15_000, 30_000, 60_000] as const;
/** After the fast reconnects run out, keep trying slowly instead of giving up. */
export const FAILED_RECONNECT_RETRY_MS = 2 * 60_000;
const SIGNALING_RECOVERY_FIRST_MS = 1_500;
const SIGNALING_RECOVERY_RETRY_MS = 5_000;
const SIGNALING_RECOVERY_MAX_ATTEMPTS = 4;
const PEERJS_INIT_TIMEOUT = 12_000;
/** On the nearby server, the shared one is asked this often; doubled each time moving back fails. */
export const HOME_CHECK_MS = 30_000;
const HOME_CHECK_MAX_MS = 10 * 60_000;
const CONTENT_SYNC_INTERVAL = 10_000;
const MARKET_SYNC_INTERVAL = 60_000;
const HEARTBEAT_INTERVAL = 8_000;
const CLOCK_BURST_PINGS = 4;
const CLOCK_BURST_GAP_MS = 250;
const PEER_STALE_THRESHOLD = 60_000; // ~7 missed heartbeats before eviction
const PEER_STALE_THRESHOLD_MINING = 120_000; // Extended for actively mining peers
/**
 * A quiet peer whose data channel and connection are still open is almost
 * always a throttled background tab (browsers run its timers about once a
 * minute) or a busy Brain frame, not a dead link: ICE consent checks close
 * dead links on their own. Keep such a link this long before evicting it.
 */
export const PEER_QUIET_LIVE_LINK_MAX_MS = 5 * 60_000;
/**
 * A peer we have heard nothing from (no heartbeat, no message) for this long
 * is treated as gone: rooms, chat and avatars drop them, whatever the link
 * state says.
 */
export const PEER_GONE_AFTER_SILENCE_MS = PEER_QUIET_LIVE_LINK_MAX_MS;
/** How long goodbyes get to leave before the Peer is torn down on disable. */
export const GOODBYE_FLUSH_MS = 400;
/** A peer that said goodbye switched its mesh off: do not redial it at once. */
const GOODBYE_REDIAL_PAUSE_MS = 2 * 60_000;
/** Redial a dropped peer this soon instead of waiting for the next loop. */
const DROPPED_PEER_REDIAL_DELAY_MS = 3_000;
/**
 * Peers we have really connected to before are rejoined however long ago we
 * last saw them, within this horizon: their presence beacon may never arrive
 * (Gun relays down, a busy Brain tab), so freshness alone left two friends who
 * open the Brain side by side waiting for an invite.
 */
export const KNOWN_PEER_REJOIN_HORIZON_MS = 30 * 24 * 60 * 60 * 1000;
/** Backoff between rejoin attempts to one known peer that is not answering. */
export const KNOWN_PEER_REJOIN_BACKOFF_MS = [30_000, 60_000, 2 * 60_000, 4 * 60_000, 8 * 60_000, 10 * 60_000] as const;

/** Pure: should the heartbeat sweep evict a peer that has been quiet `idleMs`? */
export function shouldEvictQuietPeer(idleMs: number, thresholdMs: number, linkLive: boolean): boolean {
  if (idleMs <= thresholdMs) return false;
  return !linkLive || idleMs > PEER_QUIET_LIVE_LINK_MAX_MS;
}
const MINING_COLD_THRESHOLD = 45_000; // 3 × MINING_INTERVAL — no blocks = "cold"
const LIBRARY_RECONNECT_INTERVAL = 30_000;
const MINING_INTERVAL = 15_000;
/** A chain transfer that says nothing for this long has stalled: the peer may be asked again. */
const CHAIN_SYNC_STALL_MS = 30_000;
/** Ask for blocks from this far below our tip, so a short fork is settled without the whole chain. */
const CHAIN_SYNC_OVERLAP = 20;
/** Paced transfers wait while a channel holds this much unsent data, so live traffic keeps moving. */
const PACED_BUFFER_LIMIT = 1024 * 1024;

/** Blocks collected from a peer's answer so far; `fromIndex` is the height of the first. */
interface ChainSyncPart { fromIndex: number; blocks: Record<string, unknown>[] }
/**
 * Library changes are visible immediately; disk writes coalesce outside the join handler.
 */
const LIBRARY_SAVE_DEBOUNCE_MS = 250;
/** Posts per content-push message when answering a content request. */
const CONTENT_PUSH_BATCH = 8;
/** Most ids a targeted (priority) content request may name. */
const PRIORITY_REQUEST_MAX_IDS = 4;
/** Bursts of IndexedDB writes share one change event within this window. */
const NOTICE_COALESCE_MS = 150;
const CASCADE_SETTLE_TIME = 8_000;
const CASCADE_POLL_INTERVAL = 300; // Check for connection every 300ms
const SIGNALING_ENDPOINT_STORAGE_KEY = 'p2p-signaling-endpoint-id';
const ASSET_REQUEST_TIMEOUT_MS = 10_000;
const ASSET_RETRY_INTERVAL_MS = 2_500;
const ASSET_RETRY_MAX_ATTEMPTS = 24;
const ASSET_PULL_MAX_CONSECUTIVE_MISSES = 2;
/** Pieces a file someone is waiting on takes before the next such file has its turn. */
const ASSET_PULL_TURN_PIECES = 4;
/**
 * Unpacking, reading and storing a piece holds the page about three times as
 * long as parsing it does, whatever the device. Resting in proportion keeps a
 * slow computer usable: nobody waits on a background file, so it rests longest.
 */
const PIECE_WORK_PER_PARSE = 3;
const PIECE_REST_BACKGROUND = 6;
const PIECE_REST_WANTED = 2;
const PIECE_REST_MAX_MS = 3_000;
/** A peer that couldn't serve a file is asked for it again after this long. */
const ASSET_REASK_MS = 5 * 60_000;
/** Look for unfinished files at least this often; a new peer is noticed sooner. */
const ASSET_RESUME_SCAN_MS = 60_000;
/** A piece that lands after its ask timed out is still kept for this long. */
const LATE_CHUNK_GRACE_MS = 3 * 60_000;
const EXHAUSTED_RETRIES_KEY = 'swarm-exhausted-retries';

/**
 * Global Cell freshness window — must match GLOBAL_CELL_STALE_THRESHOLD
 * in globalCell.ts (75s). Peers not seen within this window are considered
 * offline and will NOT be auto-dialed.
 */
const CELL_FRESHNESS_WINDOW = 75_000;
/**
 * Saved contacts roll through the mesh in every library exchange while they
 * were seen within the last ten days. This discovery window is independent
 * of content retention; old saved contacts remain local, not handed on.
 */
export const SAVED_CONTACT_SHARE_WINDOW_MS = 10 * 24 * 60 * 60 * 1000;
/** Upper bound on saved contacts sent in one exchange (newest first). */
const MAX_SHARED_SAVED_CONTACTS = 200;
/** Saved (manual/library) friends stay dialable this long after last presence. */
export const SAVED_FRIEND_FRESHNESS_WINDOW = 10 * 60_000;

// The shared neural engine is loaded lazily (kept out of this module's static
// graph), but handleMessage feeds it for every peer packet. Resolve the module
// once and call it synchronously afterwards instead of a promise per message.
type SharedNeuralModule = typeof import('./sharedNeuralEngine');
type SharedNeuralEngine = ReturnType<SharedNeuralModule['getSharedNeuralEngine']>;
let sharedNeuralModule: SharedNeuralModule | null = null;
let sharedNeuralLoading: Promise<void> | null = null;

function withSharedNeuralEngine(fn: (engine: SharedNeuralEngine) => void): void {
  const run = () => {
    if (!sharedNeuralModule) return;
    try { fn(sharedNeuralModule.getSharedNeuralEngine()); } catch { /* engine optional */ }
  };
  if (sharedNeuralModule) { run(); return; }
  if (!sharedNeuralLoading) {
    sharedNeuralLoading = import('./sharedNeuralEngine')
      .then((m) => { sharedNeuralModule = m; })
      .catch(() => { sharedNeuralLoading = null; });
  }
  void sharedNeuralLoading.then(run);
}

/** Cooldown between auto-dials to the same peer via Global Cell (steady state) */
const CELL_DIAL_COOLDOWN = 30_000;

/** Faster cooldown used while the mesh has very few connections, so a
 *  fresh isolated pair can quickly retry a third peer after a failed dial. */
const CELL_DIAL_COOLDOWN_FAST = 10_000;

/** Threshold under which we use the fast cooldown */
const CELL_DIAL_FAST_THRESHOLD = 4;

/** Target mesh size — grow beyond triangles to full mesh */
const TARGET_MESH_CONNECTIONS = 20;
/** Links beyond the target kept for people in the same room, whom a full mesh would otherwise never reach directly. */
export const ROOM_LINK_RESERVE = 6;

/** Max dials per pass — enough to grow but avoid dial storms */
const MAX_AUTO_DIALS_PER_PASS = 5;

/**
 * Expire stuck pending dials so the mesh can retry cleanly. Slow devices can
 * take well over 20s to finish ICE; retrying sooner stacks a second offer on
 * top of one that was still working.
 */
const PENDING_DIAL_TIMEOUT_MS = 45_000;

/**
 * A dial the other side has not even answered by now was lost on the way: an
 * answer comes back in a second or two, long before the slow part (ICE). It is
 * closed, so the next knock or retry can dial again.
 */
export const UNANSWERED_DIAL_TIMEOUT_MS = 15_000;

/** A heartbeat names our open links this often. */
export const LINKS_ANNOUNCE_MS = 30_000;
const MAX_ANNOUNCED_LINKS = 32;
/**
 * Waits between dials to a peer that somebody we are connected to is connected
 * to right now, but we are not; the last repeats.
 */
export const NEIGHBOUR_LINK_BACKOFF_MS = [30_000, 60_000, 2 * 60_000, 4 * 60_000, 8 * 60_000, 10 * 60_000] as const;
/** No knock over Gun is older than this when it arrives (`INVITE_KNOCK_TTL_MS`, both ways of clock drift). */
const INVITE_KNOCK_LIFE_MS = 60_000;
/** Knocks for the same peer closer together than this count as one, whichever way they came. */
export const KNOCK_GAP_MS = 15_000;
const PEER_ID_PATTERN = /^peer-[A-Za-z0-9_-]{4,64}$/;

function getExhaustedRetries(): Set<string> {
  try {
    const raw = localStorage.getItem(EXHAUSTED_RETRIES_KEY);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch { return new Set(); }
}

function markRetryExhausted(manifestId: string): void {
  try {
    const set = getExhaustedRetries();
    set.add(manifestId);
    // Keep only last 200 entries to prevent bloat
    const arr = Array.from(set);
    if (arr.length > 200) arr.splice(0, arr.length - 200);
    localStorage.setItem(EXHAUSTED_RETRIES_KEY, JSON.stringify(arr));
  } catch { /* noop */ }
}

function clearRetryExhausted(manifestId: string): void {
  try {
    const set = getExhaustedRetries();
    set.delete(manifestId);
    localStorage.setItem(EXHAUSTED_RETRIES_KEY, JSON.stringify(Array.from(set)));
  } catch { /* noop */ }
}

const DEFAULT_ICE: RTCIceServer[] = DEFAULT_ICE_SERVERS;

// Ordered failover list: configured servers (VITE_PEERJS_*) first, PeerJS
// Cloud last. See signalingEndpoints.ts for why every node walks one order.
const DEFAULT_SIGNALING_ENDPOINTS: SwarmSignalingEndpoint[] = resolveSignalingEndpoints(
  (import.meta.env ?? {}) as Record<string, string | boolean | undefined>,
);

/** How long a manual dial requested mid-connect waits for the mesh to come online. */
const QUEUED_DIAL_TTL_MS = 60_000;

const DEFAULT_TOGGLES: SwarmToggles = {
  autoConnect: true,
  mining: true,
  libraryExchange: true,
};

// ═══════════════════════════════════════════════════════════════════════
// STANDALONE SWARM MESH CLASS
// ═══════════════════════════════════════════════════════════════════════

/** A held item without this device's own notes about it (`_origin` and the like), to pass on. */
function withoutOwnNotes(item: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(item).filter(([field]) => !field.startsWith('_') || field === '_privateProject'));
}

export class StandaloneSwarmMesh {
  // ── Identity (sacred, never changes) ──────────────────────────────
  private readonly nodeId: string;
  private peerId: string;

  // ── PeerJS ────────────────────────────────────────────────────────
  private peer: import('peerjs').default | null = null;
  private connections = new Map<string, import('peerjs').DataConnection>();
  private librarySentConnections = new WeakSet<import('peerjs').DataConnection>();
  private peerData = new Map<string, SwarmPeer>();

  // ── State Machine ─────────────────────────────────────────────────
  private phase: SwarmPhase = 'off';
  private flags: SwarmFlags;
  private toggles: SwarmToggles;
  private startedAt: number | null = null;

  // ── Reconnect ─────────────────────────────────────────────────────
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private signalingRotation = new SignalingEndpointRotation(DEFAULT_SIGNALING_ENDPOINTS);
  /** Peers that gave up signaling but still carry open data channels. */
  private formerPeers = new Set<import('peerjs').default>();
  private homeCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private homeCheckDelay = HOME_CHECK_MS;
  /** Manual dials requested while signaling was still connecting (peerId → requestedAt). */
  private queuedManualDials = new Map<string, number>();

  // ── Content Store ─────────────────────────────────────────────────
  private contentStore = new Map<string, ContentItem>();
  private pendingAssetRequests = new Map<string, PendingAssetRequest>();
  private assetRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private assetRetryAttempts = new Map<string, number>();
  /** Manifests parked while offline — drained when any peer connects. */
  private pendingAssetQueue = new Map<string, string | undefined>();
  /** File → peer → when that peer last failed to serve it (this session). */
  private assetAskedAt = new Map<string, Map<string, number>>();
  /** Chunk asks that timed out by request id, so a slow answer still counts. */
  private lateChunkAsks = new Map<string, { chunkRef: string; manifestId: string }>();
  private resumingFiles = false;
  private lastResumeScanAt = 0;
  private lastResumePeers = new Set<string>();
  private _assetSyncCounters = { manifestsPulled: 0, chunksPulled: 0, chunksServed: 0 };
  /** Tracks which peers are seeding which files (manifestId → Set of peerIds) */
  private fileSeeders = new Map<string, Set<string>>();

  // ── Connection Library (persisted) ────────────────────────────────
  private library = new Map<string, LibraryPeer>();
  /** Peers that proved their user id on their current connection (private projects only). */
  private privateProjectProven = new Map<string, { userId: string; conn: import('peerjs').DataConnection }>();
  private privateProjectChallenges = new Map<string, { nonce: string; claimedUserId: string; expiresAt: number; conn: import('peerjs').DataConnection }>();
  private privateProjectInbox = new Map<string, Record<string, unknown>[]>();
  private privateProjectWork: Promise<void> = Promise.resolve();

  private queuePrivateProjectWork(task: () => Promise<void>): void {
    this.privateProjectWork = this.privateProjectWork.then(task).catch((err) => {
      console.warn('[SwarmMesh] private project message failed', err);
    });
  }
  private blockedPeers = new Set<string>();
  /** Peers disconnected on purpose, by us or by them. */
  private keptApart = new KeptApart();

  // ── Mining ────────────────────────────────────────────────────────
  private miningStats: MiningStats;
  private miningTimer: ReturnType<typeof setInterval> | null = null;
  // ── CREATOR Proof: pending block vote tracking ──
  /** Shared chain: hashes of chain blocks already handled (no re-relay loops). */
  private seenChainBlocks = new Set<string>();
  /** Shared chain: sync pages collected per peer until the last one arrives. */
  private chainSyncPages = new Map<string, ChainSyncPart>();
  /** Shared chain: what each open request may pick up from, and when that peer last answered it. */
  private chainSyncAsked = new Map<string, { conn: unknown; heardAt: number; total: number; again: boolean; resume: ChainSyncPart | null }>();
  /** Connections we are already sending our chain to: a second request there would queue the whole chain again. */
  private chainSending = new WeakSet<object>();
  private pendingBlockVotes = new Map<string, {
    blockId: string; height: number; minedAt: number; votes: Map<string, boolean>; totalPeers: number; isHollow: boolean;
    /** The shared-chain block this round produced; only signed endorsements of it confirm the round. */
    chainHash?: string;
    /** userIds of the peers connected when the round opened: the only voters who count. */
    witnesses?: Set<string>;
    expiry?: ReturnType<typeof setTimeout>;
  }>();
  private seenEndorsements = new Set<string>();
  /** Hashes of live blocks we couldn't add because we were behind: endorsed once catching up brings them in. */
  private unendorsedBlocks = new Set<string>();

  // ── General cell-based retry timer ─────────────────────────────────
  private cellRetryTimer: ReturnType<typeof setTimeout> | null = null;

  // ── Peer-unavailable cooldown (peerId → timestamp) ────────────────
  private peerCooldowns = new Map<string, number>();
  /** @deprecated peer-unavailable no longer triggers cooldowns */
  private static readonly PEER_COOLDOWN_MS = 5 * 60 * 1000;

  // ── Handshake failure tracking (peerId → consecutive failures) ────
  private handshakeFailures = new Map<string, number>();
  private handshakeFailureCooldowns = new Map<string, number>(); // peerId → cooldown-until timestamp
  private pendingDials = new Map<string, number>();
  /** The channel each pending dial of ours is opening. */
  private outgoingDials = new Map<string, import('peerjs').DataConnection>();
  /** Peers our neighbours are linked to and we are not: dials made and the earliest next one. */
  private neighbourRetry = new Map<string, { attempts: number; nextAt: number }>();
  private linksAnnouncedAt = 0;
  private discoveryTelemetry = new DiscoveryTelemetry();

  // ── Stalled new dials → per-peer Gun relay ───────────────────────
  // Only fresh dials are watched; open links are never closed, renegotiated
  // or redialed by this path (AGENTS.md, src/lib/p2p/AGENTS.md).
  private stallTracker = new StalledDialTracker({
    now,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    isConnected: (peerId) => Boolean(this.connections.get(peerId)?.open),
    onStall: (peerId, reason) => this.handleDialStall(peerId, reason),
    onRouteEnded: (peerId, why) => this.handleRelayRouteEnded(peerId, why),
  });
  private relayLink = new MeshRelayLink();
  private relayPresenceThrottle = new RelayPresenceThrottle();
  private relayUnsub: (() => void) | null = null;
  private relayPruneTimer: ReturnType<typeof setInterval> | null = null;
  private relayChangeHandlers = new Set<(relayedPeerIds: string[]) => void>();
  /** The not-yet-open channel of each watched dial, for candidate-pair diagnosis. */
  private dialConns = new Map<string, import('peerjs').DataConnection>();
  private stallDiagnoses: Array<{ peerId: string; at: number; reason: StallReason; diagnosis: StallDiagnosis }> = [];

  private static readonly HANDSHAKE_FAILURE_MAX = 3;
  private static readonly HANDSHAKE_FAILURE_COOLDOWN_MS = 3 * 60 * 1000; // 3 minutes (reduced from 15)

  /** No dial of our own to this peer now: disconnected on purpose, or it failed a moment ago. */
  private isPeerCoolingDown(peerId: string): boolean {
    if (this.keptApart.has(peerId)) return true;
    const lastFail = this.peerCooldowns.get(peerId);
    if (lastFail && now() - lastFail < StandaloneSwarmMesh.PEER_COOLDOWN_MS) return true;
    if (lastFail && now() - lastFail >= StandaloneSwarmMesh.PEER_COOLDOWN_MS) this.peerCooldowns.delete(peerId);

    // Also check handshake failure cooldown
    const hsCooldown = this.handshakeFailureCooldowns.get(peerId);
    if (hsCooldown && now() < hsCooldown) return true;
    if (hsCooldown && now() >= hsCooldown) {
      this.handshakeFailureCooldowns.delete(peerId);
      this.handshakeFailures.delete(peerId);
    }

    return false;
  }

  private recordHandshakeFailure(peerId: string): void {
    const count = (this.handshakeFailures.get(peerId) ?? 0) + 1;
    this.handshakeFailures.set(peerId, count);
    if (count >= StandaloneSwarmMesh.HANDSHAKE_FAILURE_MAX) {
      this.handshakeFailureCooldowns.set(peerId, now() + StandaloneSwarmMesh.HANDSHAKE_FAILURE_COOLDOWN_MS);
      const cooldownMinutes = StandaloneSwarmMesh.HANDSHAKE_FAILURE_COOLDOWN_MS / 60_000;
      console.log(`[SwarmMesh] ⛔ Peer ${peerId.slice(0, 16)} hit ${count} handshake failures — ${cooldownMinutes}min cooldown`);
    }
  }

  private clearHandshakeFailures(peerId: string): void {
    this.handshakeFailures.delete(peerId);
    this.handshakeFailureCooldowns.delete(peerId);
  }

  private restorePeerEligibility(peerId: string): void {
    this.peerCooldowns.delete(peerId);
    this.clearHandshakeFailures(peerId);
    this.globalCellDialCooldowns.delete(peerId);
  }

  private pulseGlobalPresence(reason: string): void {
    void import('./globalCell')
      .then(({ getGlobalCell }) => {
        getGlobalCell().pulsePresence(reason);
      })
      .catch(() => { /* ignore */ });
  }

  private schedulePresencePulse(reason: string, delayMs = 1_500): void {
    setTimeout(() => {
      if (this.phase !== 'online') return;
      if (this.connections.size >= TARGET_MESH_CONNECTIONS) return;
      this.pulseGlobalPresence(reason);
    }, delayMs);
  }

  private scheduleMeshExpansion(reason: string, preferredPeerIds: string[] = [], delayMs = 1_500): void {
    setTimeout(() => {
      if (this.phase !== 'online' || !this.toggles.autoConnect) return;
      this.expandOnlineMesh(reason, preferredPeerIds);
    }, delayMs);
  }

  /**
   * Central freshness gate — used by ALL automatic dial paths.
   * Saved friends use a longer presence window, never disabled auto-connect.
   * Ephemeral discovery still requires recent Cell or active-peer presence.
   * Cooldowns and pending-dial limits remain enforced by automatic callers.
   */

  private isFreshEnoughToDial(peerId: string): boolean {
    const entry = this.library.get(peerId);
    if (!entry || !entry.autoConnect) return false;
    if (entry.lastSeenAt <= 0) return false;
    const age = now() - entry.lastSeenAt;
    // Saved friends get a longer presence window; nobody is dialed forever.
    const saved = entry.source === 'manual' || entry.source === 'library';
    return age < (saved ? SAVED_FRIEND_FRESHNESS_WINDOW : CELL_FRESHNESS_WINDOW);
  }

  private prunePendingDials(): void {
    const cutoff = now() - PENDING_DIAL_TIMEOUT_MS;
    const answerCutoff = now() - UNANSWERED_DIAL_TIMEOUT_MS;
    for (const [peerId, startedAt] of this.pendingDials) {
      if (startedAt < cutoff) {
        this.clearPendingDial(peerId);
      } else if (startedAt < answerCutoff) {
        const conn = this.outgoingDials.get(peerId);
        const pc = conn?.peerConnection as RTCPeerConnection | undefined;
        if (!conn || conn.open || !pc || pc.remoteDescription) continue;
        this.clearPendingDial(peerId);
        try { conn.close(); } catch { /* ignore */ }
      }
    }
  }

  private isDialPending(peerId: string): boolean {
    this.prunePendingDials();
    return this.pendingDials.has(peerId);
  }

  private markDialPending(peerId: string): boolean {
    this.prunePendingDials();
    if (this.pendingDials.has(peerId)) return false;
    this.pendingDials.set(peerId, now());
    return true;
  }

  private clearPendingDial(peerId: string): void {
    this.pendingDials.delete(peerId);
    this.outgoingDials.delete(peerId);
  }

  private getAutoDialBudget(reserve = 0): number {
    this.prunePendingDials();
    const occupiedSlots = this.connections.size + this.pendingDials.size;
    return Math.max(0, Math.min(MAX_AUTO_DIALS_PER_PASS, TARGET_MESH_CONNECTIONS + reserve - occupiedSlots));
  }

  private getFreshExpansionCandidates(preferredPeerIds: string[] = []): Array<{
    peerId: string;
    source: ConnectionSource;
    trustScore: number;
    userId?: string;
    lastSeenAt: number;
    preferred: boolean;
  }> {
    const preferred = new Set(preferredPeerIds);
    const candidates: Array<{
      peerId: string;
      source: ConnectionSource;
      trustScore: number;
      lastSeenAt: number;
      preferred: boolean;
    }> = [];

    for (const [peerId, entry] of this.library) {
      if (peerId === this.peerId || this.blockedPeers.has(peerId) || this.connections.has(peerId)) continue;
      if (this.isDialPending(peerId) || this.isPeerCoolingDown(peerId)) continue;
      if (!this.isFreshEnoughToDial(peerId)) continue;

      candidates.push({
        peerId,
        source: entry.source ?? 'exchange',
        trustScore: entry.trustScore ?? 0.3,
        lastSeenAt: entry.lastSeenAt,
        preferred: preferred.has(peerId),
      });
    }

    candidates.sort((a, b) => {
      if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
      const trustDiff = b.trustScore - a.trustScore;
      if (Math.abs(trustDiff) > 0.01) return trustDiff;
      return b.lastSeenAt - a.lastSeenAt;
    });

    return candidates;
  }

  private expandOnlineMesh(reason: string, preferredPeerIds: string[] = []): void {
    if (this.phase !== 'online' || !this.toggles.autoConnect) return;
    const dialBudget = this.getAutoDialBudget();
    if (dialBudget === 0) return;

    const selected = this.getFreshExpansionCandidates(preferredPeerIds).slice(0, dialBudget);
    if (selected.length === 0) return;

    console.log(
      `[SwarmMesh] 🕸️ Mesh expand (${reason}) — dialing ${selected.length} peer(s): ` +
      selected.map(candidate => `${candidate.peerId.slice(0, 12)}:${candidate.trustScore.toFixed(2)}`).join(', ')
    );

    const currentTime = now();
    for (const candidate of selected) {
      this.recordCellDiagnostic(candidate.peerId, 'expand-dial', `${reason}, trust=${candidate.trustScore.toFixed(2)}`);
      const started = this.dialPeer(candidate.peerId, candidate.source);
      if (started && reason === 'cell-discovery') {
        this.globalCellDialCooldowns.set(candidate.peerId, currentTime);
      }
    }
  }

  // ── Global Cell subscription ───────────────────────────────────────
  private globalCellChannel: BroadcastChannel | null = null;

  private globalCellDialCooldowns = new Map<string, number>();

  private inviteKnockUnsub: (() => void) | null = null;
  /** Bumped on every knock subscribe and on teardown, so a late import cannot attach after disable. */
  private globalCellGeneration = 0;

  /** When we last dialed back each peer that knocked, over whichever path. */
  private knockedAt = new Map<string, number>();
  /** When we last knocked on each peer over Gun. */
  private gunKnockedAt = new Map<string, number>();

  /**
   * The one guard for every knock: over Gun, at the lobby, or passed on by a
   * shared friend. The other side is dialing us this very moment, so earlier
   * failures do not hold our half back; everything else does.
   *
   * It never makes the caller a saved friend: a knock may come from anybody.
   * A channel they opened on purpose does that once it is up.
   */
  private answerKnock(callerPeerId: string, via: 'gun' | 'lobby' | 'mesh'): boolean {
    if (!PEER_ID_PATTERN.test(callerPeerId) || callerPeerId === this.peerId) return false;
    if (this.phase !== 'online' || !this.toggles.autoConnect) return false;
    if (this.connections.has(callerPeerId) || this.blockedPeers.has(callerPeerId)) return false;
    if (this.library.get(callerPeerId)?.autoConnect === false) return false;
    // Peers disconnected here stay off. If they disconnected us, a knock they sent
    // us since says they want us back. Visiting the lobby or knowing the same
    // friend does not, and a Gun knock may arrive this long after it was sent.
    if (this.keptApart.has(callerPeerId) && !(via === 'gun' && this.keptApart.byThemBefore(callerPeerId, now() - INVITE_KNOCK_LIFE_MS))) return false;
    if (this.isDialPending(callerPeerId)) return false;
    if (via !== 'gun' && this.getAutoDialBudget() === 0) return false;
    const t = now();
    for (const [id, at] of this.knockedAt) if (t - at >= KNOCK_GAP_MS) this.knockedAt.delete(id);
    if (this.knockedAt.has(callerPeerId)) return false;
    this.knockedAt.set(callerPeerId, t);
    this.keptApart.delete(callerPeerId);
    this.restorePeerEligibility(callerPeerId);
    return this.dialPeer(callerPeerId, 'exchange');
  }

  /** A knock over Gun: remember who it was and dial back. */
  private handleIncomingInviteKnock(callerPeerId: string): void {
    if (!this.answerKnock(callerPeerId, 'gun')) return;
    this.addToLibrary(callerPeerId, 'exchange');
  }

  /** A newcomer reached us through the lobby and is dialing us now: dial back. */
  knockBack(newcomerPeerId: string): boolean {
    return this.answerKnock(newcomerPeerId, 'lobby');
  }

  /** Ask a peer we are connected to, over that link, to dial `peerId`, who is dialing them. */
  relayKnock(viaPeerId: string, peerId: string): boolean {
    const conn = this.connections.get(viaPeerId);
    if (!conn?.open || viaPeerId === peerId || !PEER_ID_PATTERN.test(peerId)) return false;
    if (this.blockedPeers.has(viaPeerId) || this.blockedPeers.has(peerId) || this.keptApart.has(peerId)) return false;
    try { conn.send(JSON.stringify({ type: 'mesh-knock', from: this.peerId, peerId })); } catch { return false; }
    return true;
  }

  private handleMeshKnock(from: string, peerId: unknown): void {
    if (typeof peerId !== 'string' || !this.toggles.libraryExchange || !this.connections.has(from)) return;
    this.answerKnock(peerId, 'mesh');
  }

  /** Knock over Gun as well, so the other side dials back while our own dial is on its way. */
  private knockOverGun(peerId: string): void {
    const t = now();
    for (const [id, at] of this.gunKnockedAt) if (t - at >= KNOCK_GAP_MS) this.gunKnockedAt.delete(id);
    if (this.gunKnockedAt.has(peerId)) return;
    this.gunKnockedAt.set(peerId, t);
    void import('./globalCell').then(({ getGlobalCell }) => getGlobalCell().sendInviteKnock(peerId)).catch(() => {});
  }

  /** Disconnected on purpose, by the person here or by that peer. */
  isKeptApart(peerId: string): boolean { return this.keptApart.has(peerId); }

  private subscribeGlobalCell(): void {
    if (!this.inviteKnockUnsub) {
      const generation = ++this.globalCellGeneration;
      this.inviteKnockUnsub = () => {};
      void import('./globalCell').then(({ getGlobalCell }) => {
        // Disabled (or re-subscribed) while the import was pending: attach nothing.
        if (generation !== this.globalCellGeneration || this.phase === 'off') return;
        const cell = getGlobalCell();
        // Re-enable after a disable: the Cell was released with the mesh, start it again (idempotent).
        cell.start();
        this.inviteKnockUnsub = cell.onInviteKnock(id => this.handleIncomingInviteKnock(id));
      }).catch(() => {
        if (generation === this.globalCellGeneration) this.inviteKnockUnsub = null;
      });
    }
    if (this.globalCellChannel) return;
    try {
      this.globalCellChannel = new BroadcastChannel('global-cell-peers');
      this.globalCellChannel.onmessage = (ev: MessageEvent) => {
        const data = ev.data as { type?: string; peers?: Array<{ peerId: string; trustScore: number; lastSeenAt: number }> };
        if (data?.type !== 'discovered' || !Array.isArray(data.peers)) return;

        let imported = 0;
        let refreshed = 0;
        const currentTime = now();

        // ── Stage 1: Import / update all discovered peers ──
        for (const gp of data.peers) {
          if (!gp.peerId || gp.peerId === this.peerId || this.blockedPeers.has(gp.peerId)) {
            this.recordCellDiagnostic(gp.peerId, 'rejected', this.blockedPeers.has(gp.peerId) ? 'blocked' : 'self-or-empty');
            continue;
          }

          if (!this.library.has(gp.peerId)) {
            this.library.set(gp.peerId, {
              peerId: gp.peerId,
              nodeId: gp.peerId.replace(/^peer-/, ''),
              alias: `Node ${gp.peerId.slice(5, 11)}`,
              addedAt: currentTime,
              lastSeenAt: gp.lastSeenAt,
              autoConnect: true,
              source: 'exchange',
              trustScore: gp.trustScore,
            });
            imported++;
          } else {
            const existing = this.library.get(gp.peerId)!;
            if (gp.lastSeenAt > existing.lastSeenAt) {
              existing.lastSeenAt = gp.lastSeenAt;
              refreshed++;
            }
            if (typeof gp.trustScore === 'number') existing.trustScore = gp.trustScore;
          }

          if (gp.lastSeenAt > currentTime - CELL_FRESHNESS_WINDOW) {
            this.restorePeerEligibility(gp.peerId);
          }
        }

        if (imported > 0 || refreshed > 0) {
          this.saveLibrary();
        }

        const preferredPeerIds: string[] = [];
        for (const gp of data.peers) {
          if (!gp.peerId || gp.peerId === this.peerId || this.blockedPeers.has(gp.peerId)) continue;
          if (gp.lastSeenAt <= currentTime - CELL_FRESHNESS_WINDOW) {
            this.recordCellDiagnostic(gp.peerId, 'rejected', 'stale');
            continue;
          }
          const lastDial = this.globalCellDialCooldowns.get(gp.peerId) ?? 0;
          const cooldown = this.connections.size < CELL_DIAL_FAST_THRESHOLD
            ? CELL_DIAL_COOLDOWN_FAST
            : CELL_DIAL_COOLDOWN;
          if (currentTime - lastDial < cooldown) {
            this.recordCellDiagnostic(gp.peerId, 'rejected', 'cooldown');
            continue;
          }
          preferredPeerIds.push(gp.peerId);
        }

        this.expandOnlineMesh('cell-discovery', preferredPeerIds);
        if (preferredPeerIds.length > 0) {
          this.scheduleMeshExpansion('cell-discovery-followup', preferredPeerIds, 1_500);
          this.scheduleMeshExpansion('cell-discovery-followup', preferredPeerIds, 5_000);
        }

        // Cold-start safety net: if we're online but isolated and a cell
        // peer just appeared, run a full cascade immediately rather than
        // waiting for the next periodic retry. expandOnlineMesh handles
        // steady-state expansion; cascadeConnect handles the first dial.
        if (
          this.phase === 'online' &&
          this.connections.size === 0 &&
          preferredPeerIds.length > 0
        ) {
          console.log('[SwarmMesh] 🌐 First cell peer while isolated — forcing cascade');
          void this.cascadeConnect();
        }
      };
      console.log('[SwarmMesh] 🌐 Subscribed to Global Cell peer discoveries');

      // Note: initial cell seeding now happens in connectSignaling() before cascade
    } catch {
      console.warn('[SwarmMesh] BroadcastChannel unavailable for Global Cell');
    }
  }

  /**
   * Record a diagnostics event for cell operations.
   */
  private recordCellDiagnostic(peerId: string | null, action: string, detail: string): void {
    try {
      import('./diagnostics').then(({ recordP2PDiagnostic }) => {
        recordP2PDiagnostic({
          level: action.includes('rejected') ? 'warn' : 'info',
          source: 'bootstrap',
          code: `cell-${action}`,
          message: peerId
            ? `Cell ${action}: ${peerId.slice(0, 16)} — ${detail}`
            : `Cell ${action}: ${detail}`,
          context: { peerId, action, detail },
        });
      }).catch(() => {});
    } catch { /* ignore */ }
  }

  /**
   * Explicit disable: release the knock subscription and the Global Cell's
   * Gun relays. Registry consumers stay registered in the Cell and reattach
   * when the mesh is enabled again (no reload needed).
   */
  private teardownGlobalCell(): void {
    this.globalCellGeneration++;
    const unsub = this.inviteKnockUnsub;
    this.inviteKnockUnsub = null;
    try { unsub?.(); } catch { /* ignore */ }
    this.globalCellChannel?.close();
    this.globalCellChannel = null;
    void import('./globalCell')
      .then(({ getGlobalCell }) => {
        // Enabled again before the import resolved: keep the Cell running.
        if (this.phase !== 'off') return;
        getGlobalCell().stop();
      })
      .catch(() => {});
  }

  /**
   * After going online, wait briefly for the GlobalCell to surface its
   * first peer before running the cascade. Bounded so a truly cold cell
   * still cascades within ~3 s.
   */
  private async awaitCellThenCascade(): Promise<void> {
    const deadline = now() + 3_000;
    const pollMs = 250;
    try {
      const { getGlobalCell } = await import('./globalCell');
      while (now() < deadline) {
        if (this.phase !== 'online') return;
        const known = getGlobalCell().getKnownPeers();
        if (known.length > 0) {
          console.log(`[SwarmMesh] 🌐 Cell warm (${known.length} peer(s)) — cascading`);
          break;
        }
        await this.sleep(pollMs);
      }
    } catch {
      // GlobalCell unavailable — fall through to cascade anyway
    }
    if (this.phase === 'online') void this.cascadeConnect();
  }

  // ── Intervals ─────────────────────────────────────────────────────
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private contentSyncTimer: ReturnType<typeof setInterval> | null = null;
  private libraryReconnectTimer: ReturnType<typeof setInterval> | null = null;
  private marketSyncTimer: ReturnType<typeof setInterval> | null = null;

  // ── Event Handlers ────────────────────────────────────────────────
  private phaseHandlers = new Set<PhaseHandler>();
  private peerHandlers = new Set<PeerHandler>();
  private contentHandlers = new Set<ContentHandler>();
  private contentChangeHandlers = new Set<ContentChangeHandler>();
  private alertHandlers = new Set<AlertHandler>();
  private libraryHandlers = new Set<LibraryHandler>();
  private toggleHandlers = new Set<ToggleHandler>();
  private miningHandlers = new Set<MiningHandler>();

  // ── Guard ─────────────────────────────────────────────────────────
  private initInProgress = false;
  /** Bumped by stop(), so a start still waiting for storage or signaling gives up. */
  private signalingRun = 0;
  private openingPeer: import('peerjs').default | null = null;
  private visibilityHandler: (() => void) | null = null;

  constructor() {
    this.installPrivateRoomTransport();
    // A caretaker's bot goes by the ID kept for it, which this browser never stores.
    this.nodeId = agentTab()?.nodeId ?? loadOrCreateNodeId();
    this.peerId = `peer-${this.nodeId}`;
    this.flags = this.loadFlags();
    this.toggles = this.loadToggles();
    this.miningStats = this.loadMiningStats();
    this.loadLibrary();
    this.loadBlockedPeers();
    setLiveLibrary(this.nodeId, () => Array.from(this.library.values(), entry => ({ ...entry })));
    this.setupVisibilityHandler();
    this.watchUnsupportedPosts();
    this.watchSavedChoice();

    this.saveLibrary();

    console.log(
      `[SwarmMesh] Identity: nodeId=${this.nodeId} peerId=${this.peerId}, toggles=${JSON.stringify(this.toggles)}, library=${this.library.size}, blocked=${this.blockedPeers.size}`,
    );
  }

  // ═══════════════════════════════════════════════════════════════════
  // VISIBILITY — Reconnect when tab regains focus
  // ═══════════════════════════════════════════════════════════════════

  private setupVisibilityHandler(): void {
    if (typeof document === 'undefined') return;
    this.visibilityHandler = () => {
      if (document.visibilityState !== 'visible') { this.flushLibrary(); return; }
      if (!this.flags.enabled) return;
      if (this.phase === 'online' || this.phase === 'connecting' || this.phase === 'reconnecting') return;
      console.log('[SwarmMesh] 👁️ Tab visible — auto-reconnecting');
      void this.start();
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => this.flushLibrary());
      // The network came back: retry now rather than at the next backoff tick.
      window.addEventListener('online', () => this.retryFromFailed('network online'));
    }
  }

  private teardownVisibilityHandler(): void {
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // IDENTITY — shared by both modes, never rotates (nodeIdentity.ts)
  // ═══════════════════════════════════════════════════════════════════

  getNodeId(): string { return this.nodeId; }
  getPeerId(): string { return this.peerId; }
  /** Signaling server the mesh is currently on (follows failover). */
  getSignalingEndpoint(): SignalingEndpoint { return this.signalingRotation.current(); }

  // ═══════════════════════════════════════════════════════════════════
  // FLAGS
  // ═══════════════════════════════════════════════════════════════════

  private loadFlags(): SwarmFlags {
    try {
      const raw = localStorage.getItem(KEYS.FLAGS);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          enabled: typeof p.enabled === 'boolean' ? p.enabled : false,
          lastOnlineAt: typeof p.lastOnlineAt === 'number' ? p.lastOnlineAt : null,
        };
      }
    } catch { /* ignore */ }
    return { enabled: false, lastOnlineAt: null };
  }

  private saveFlags(): void {
    try { localStorage.setItem(KEYS.FLAGS, JSON.stringify(this.flags)); } catch { /* ignore */ }
  }

  getFlags(): SwarmFlags { return { ...this.flags }; }

  // ═══════════════════════════════════════════════════════════════════
  // TOGGLES — Persisted user controls
  // ═══════════════════════════════════════════════════════════════════

  private loadToggles(): SwarmToggles {
    if (agentTab()) return { autoConnect: false, mining: false, libraryExchange: false };
    try {
      const raw = localStorage.getItem(KEYS.TOGGLES);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          autoConnect: typeof p.autoConnect === 'boolean' ? p.autoConnect : DEFAULT_TOGGLES.autoConnect,
          mining: typeof p.mining === 'boolean' ? p.mining : DEFAULT_TOGGLES.mining,
          libraryExchange: typeof p.libraryExchange === 'boolean' ? p.libraryExchange : DEFAULT_TOGGLES.libraryExchange,
        };
      }
    } catch { /* ignore */ }
    return { ...DEFAULT_TOGGLES };
  }

  private saveToggles(): void {
    try { localStorage.setItem(KEYS.TOGGLES, JSON.stringify(this.toggles)); } catch { /* ignore */ }
    this.emitToggles();
  }

  getToggles(): SwarmToggles { return { ...this.toggles }; }

  setToggle<K extends keyof SwarmToggles>(key: K, value: boolean): void {
    if (agentTab()) return; // locked off for a caretaker's bot
    this.toggles[key] = value;
    this.saveToggles();
    console.log(`[SwarmMesh] Toggle ${key} → ${value}`);

    if (key === 'autoConnect' && value && this.phase === 'online') {
      // Turning auto-connect back on should reach out now, not at the next retry.
      this.pulseGlobalPresence('auto-connect-on');
      void this.cascadeConnect();
    }

    if (key === 'mining') {
      if (value && this.phase === 'online') {
        console.log('[SwarmMesh][Mining] ⛏️ TOGGLE ON — user enabled mining, phase is online → starting loop');
        this.startMiningLoop();
      } else if (value && this.phase !== 'online') {
        console.log(`[SwarmMesh][Mining] ⛏️ TOGGLE ON — but phase is "${this.phase}", mining deferred until online`);
      } else {
        console.log('[SwarmMesh][Mining] ⛏️ TOGGLE OFF — user disabled mining → stopping loop');
        this.stopMiningLoop();
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // MINING — Automatic by default, persisted stats
  // ═══════════════════════════════════════════════════════════════════

  private loadMiningStats(): MiningStats {
    const defaults: MiningStats = {
      blocksMinedTotal: 0, blocksRelayed: 0, peersDiscovered: 0,
      heartbeatsSent: 0, heartbeatsReceived: 0, chunksServed: 0,
      acksReceived: 0, lastBlockMinedAt: null, lastHeartbeatAt: null,
      confirmedBlocks: 0, pendingBlocks: 0, hollowBlocks: 0, confirmedHollowBlocks: 0,
      lastConfirmedAt: null, contentMultiplier: 1.0, seedingActive: false,
      chunksServedSinceLastBlock: 0, blockHeight: 0, consensusFailures: 0,
      transactionsProcessed: 0, spaceHosted: 0,
    };
    try {
      const raw = localStorage.getItem(KEYS.MINING_STATS);
      if (raw) {
        const p = JSON.parse(raw);
        const result = { ...defaults };
        for (const key of Object.keys(defaults) as (keyof MiningStats)[]) {
          if (key in p && typeof p[key] === typeof defaults[key]) {
            (result as Record<string, unknown>)[key] = p[key];
          } else if (key in p && typeof p[key] === 'number') {
            (result as Record<string, unknown>)[key] = p[key];
          }
        }
        // Open rounds live in memory only: a count saved by a closed page would
        // show blocks "awaiting consensus" that nothing can ever settle.
        result.pendingBlocks = 0;
        // Stats saved before confirmedHollowBlocks existed: estimate it with
        // the mined hollow share so displays and rewards stay consistent.
        if (typeof p.confirmedHollowBlocks !== 'number') {
          const share = result.blocksMinedTotal > 0 ? Math.min(1, result.hollowBlocks / result.blocksMinedTotal) : 0;
          result.confirmedHollowBlocks = Math.round(result.confirmedBlocks * share);
        }
        return result;
      }
    } catch { /* ignore */ }
    return defaults;
  }

  private saveMiningStats(): void {
    try { localStorage.setItem(KEYS.MINING_STATS, JSON.stringify(this.miningStats)); } catch { /* ignore */ }
    this.emitMining();
  }

  getMiningStats(): MiningStats { return { ...this.miningStats }; }

  /** True while the block-production loop is actually running (toggle on, online, ≥1 peer). */
  isMiningActive(): boolean { return this.miningTimer !== null; }

  private startMiningLoop(): void {
    this.stopMiningLoop();
    if (isGuestMiningSession()) return;

    // ── Gate check: mining toggle ──
    if (!this.toggles.mining) {
      console.log('[SwarmMesh][Mining] ⛏️ START BLOCKED — mining toggle is OFF');
      return;
    }
    if (this.phase !== 'online') {
      console.log(`[SwarmMesh][Mining] ⛏️ START BLOCKED — phase is "${this.phase}" (need "online")`);
      return;
    }
    // ── Hard gate: require at least 1 active peer connection ──
    if (this.connections.size === 0) {
      console.log('[SwarmMesh][Mining] ⛏️ START BLOCKED — no peers connected. Mining requires active peer connections.');
      return;
    }

    // Let mining displays flip to "active" immediately (the timer is set below).
    queueMicrotask(() => this.emitMining());

    console.log(
      `[SwarmMesh][Mining] ⛏️ STARTED — interval=${MINING_INTERVAL}ms, ` +
      `peers=${this.connections.size}, blockHeight=${this.miningStats.blockHeight}`
    );

    this.miningTimer = setInterval(() => {
      if (isGuestMiningSession()) {
        this.stopMiningLoop();
        return;
      }
      // ── Per-tick gate checks ──
      if (this.phase !== 'online') {
        console.log(`[SwarmMesh][Mining] ⛏️ TICK HALTED — phase changed to "${this.phase}"`);
        this.stopMiningLoop();
        return;
      }
      if (!this.toggles.mining) {
        console.log('[SwarmMesh][Mining] ⛏️ TICK HALTED — mining toggle switched OFF mid-loop');
        this.stopMiningLoop();
        return;
      }
      // ── Hard gate: no peers = no mining ──
      if (this.connections.size === 0) {
        console.log('[SwarmMesh][Mining] ⛏️ TICK HALTED — all peers disconnected. Mining paused until a peer reconnects.');
        this.stopMiningLoop();
        return;
      }

      if (!minesNow()) return;

      // ── CREATOR Proof: Check content activity ──
      let isHollow = true;
      let contentMultiplier = 1.0;
      let chunkDelta = 0;
      try {
        const torrent = this.torrentSwarmInstance;
        if (torrent) {
          const stats = torrent.getTotalStats();
          const seedingActive = stats.activeTorrents > 0;
          this.miningStats.seedingActive = seedingActive;
          chunkDelta = this.miningStats.chunksServedSinceLastBlock;
          if (seedingActive || stats.completedChunks > 0) {
            isHollow = false;
            // Content multiplier: more activity = higher bonus (cap 2.0)
            contentMultiplier = Math.min(2.0, 1.0 + (chunkDelta * 0.1) + (stats.activeTorrents * 0.2));
          }
          console.debug(
            `[SwarmMesh][Mining] 🎨 CREATOR PROOF — seeding=${seedingActive}, ` +
            `activeTorrents=${stats.activeTorrents}, chunksServed=${chunkDelta}, ` +
            `multiplier=${contentMultiplier.toFixed(2)}, hollow=${isHollow}`
          );
        } else {
          console.debug('[SwarmMesh][Mining] 🎨 CREATOR PROOF — no torrent swarm, block is HOLLOW');
        }
      } catch {
        console.debug('[SwarmMesh][Mining] 🎨 CREATOR PROOF — torrent check failed, block is HOLLOW');
      }

      this.miningStats.contentMultiplier = contentMultiplier;

      // ── Stage 1: Record block production ──
      this.miningStats.blocksMinedTotal += 1;
      this.miningStats.lastBlockMinedAt = now();
      this.miningStats.chunksServedSinceLastBlock = 0; // Reset per-block counter
      if (isHollow) this.miningStats.hollowBlocks++;

      const blockId = `blk-${this.nodeId}-${this.miningStats.blocksMinedTotal}-${now()}`;
      const proposedHeight = this.miningStats.blockHeight + 1;

      // ── Stage 2: Add to pending (awaiting consensus) ──
      this.miningStats.pendingBlocks++;
      this.saveMiningStats();

      const totalPeers = this.connections.size;
      this.pendingBlockVotes.set(blockId, {
        blockId,
        height: proposedHeight,
        minedAt: now(),
        votes: new Map(),
        totalPeers,
        isHollow,
        witnesses: this.connectedWitnesses(),
      });

      // ── Shared chain: the block reward is the only payout (Bitcoin-style).
      // The round is confirmed by signed endorsements of the block it mines.
      void this.mineChainBlock(isHollow, blockId);

      console.debug(
        `[SwarmMesh][Mining] ⛏️ BLOCK #${this.miningStats.blocksMinedTotal} MINED (PENDING) — ` +
        `id=${blockId.slice(0, 20)}…, proposedHeight=${proposedHeight}, ` +
        `hollow=${isHollow}, peers=${totalPeers}, multiplier=${contentMultiplier.toFixed(2)}`
      );

      // ── Stage 3: Build enriched payload with CREATOR proof ──
      // Passive PEX must advertise only peers proven online right now,
      // not stale library entries, otherwise mesh expansion stalls.
      const librarySnapshot = this.getActiveExchangePeers()
        .map(peer => peer.peerId)
        .slice(0, 5);

      const payload = {
        type: networkScoped('blockchain-tx'),
        txId: `tx-${now()}-${Math.random().toString(36).slice(2, 6)}`,
        actionType: 'mining_reward' as const,
        pendingBlockId: blockId,
        minerBlockHeight: proposedHeight,
        meta: {
          blocksProduced: this.miningStats.blocksMinedTotal,
          blocksRelayed: this.miningStats.blocksRelayed,
          peerCount: this.connections.size,
          librarySnapshot,
          uptime: this.startedAt ? Math.floor((now() - this.startedAt) / 1000) : 0,
          blockHeight: proposedHeight,
          contentMultiplier,
          isHollow,
          confirmedBlocks: this.miningStats.confirmedBlocks,
        },
        minedAt: now(),
      };

      console.debug(
        `[SwarmMesh][Mining] ⛏️ BROADCAST → peers=${payload.meta.peerCount}, ` +
        `pexSnapshot=[${librarySnapshot.length} peers], blockHeight=${proposedHeight}, ` +
        `hollow=${isHollow}`
      );

      // ── Stage 4: Broadcast to mesh ──
      this.broadcastInternal(payload);

      // ── Stage 5: Consensus voting (solo mining is blocked by tick gate) ──
      if (totalPeers === 0) {
        // Should never reach here due to tick gate, but safety fallback
        console.warn('[SwarmMesh][Mining] ⚠️ UNEXPECTED — reached solo mining path despite gate. Discarding block.');
        this.pendingBlockVotes.delete(blockId);
        this.miningStats.pendingBlocks = Math.max(0, this.miningStats.pendingBlocks - 1);
        return;
      }
    }, MINING_INTERVAL);
  }

  /** Give a mined block's round two mining cycles to collect votes. Runs on even if mining stops meanwhile. */
  private expireRoundLater(blockId: string): void {
    const round = this.pendingBlockVotes.get(blockId);
    if (!round) return;
    clearTimeout(round.expiry);
    round.expiry = setTimeout(() => {
      if (this.pendingBlockVotes.get(blockId) !== round) return;
      this.pendingBlockVotes.delete(blockId);
      this.miningStats.pendingBlocks = Math.max(0, this.miningStats.pendingBlocks - 1);
      this.miningStats.consensusFailures++;
      this.saveMiningStats();
      console.log(
        `[SwarmMesh][Mining] ❌ CONSENSUS FAILED — block ${blockId.slice(0, 20)}… expired, ` +
        `votes=${round.votes.size}/${round.totalPeers}`
      );
    }, MINING_INTERVAL * 2);
  }

  /**
   * The block is on our chain: settle who can vote on it, and start the wait
   * for votes now, since the wait for our spot can use up most of a beat.
   * Only other members can vote. Members the chain already names as voters
   * decide; when none of them is connected, the members who are decide.
   */
  private openVoting(round: { blockId: string; votes: Map<string, boolean>; totalPeers: number; witnesses?: Set<string> }, voters: Set<string>, self: string): void {
    const others = new Set([...(round.witnesses ?? []), ...this.connectedWitnesses()]);
    others.delete(self);
    const named = new Set([...others].filter((id) => voters.has(id)));
    round.witnesses = named.size > 0 ? named : others;
    round.totalPeers = round.witnesses.size;
    if (round.totalPeers > 0) { this.expireRoundLater(round.blockId); return; }
    // Only our own devices are connected: nobody can vote, so nothing is awaited.
    this.closeRound(round.blockId);
  }

  /** Stop waiting on a round without counting it as confirmed or failed. */
  private closeRound(blockId: string): void {
    clearTimeout(this.pendingBlockVotes.get(blockId)?.expiry);
    if (!this.pendingBlockVotes.delete(blockId)) return;
    this.miningStats.pendingBlocks = Math.max(0, this.miningStats.pendingBlocks - 1);
    this.saveMiningStats();
  }

  private chainMiningBusy = false;

  /** Peer blocks carry the pool's reward share too: keep the pool record in step with the chain. */
  private refreshPoolFromChain(): void {
    void import('../blockchain/storage').then((m) => m.derivePoolFromChain()).catch(() => { /* non-fatal */ });
  }

  /**
   * Mine one shared-chain block on the cadence. Its single reward is how
   * CREATOR work is paid; a hollow block pays half. One block per beat: each
   * miner starts from its own spot on the manifold, and stands down once an
   * earlier spot has taken the beat.
   */
  private async mineChainBlock(hollow: boolean, roundId?: string): Promise<void> {
    if (this.chainMiningBusy) { this.dropRound(roundId); return; }
    this.chainMiningBusy = true;
    let mined = false;
    try {
      const [{ getSwarmChain }, { getLocalBlockSigner, beatIsFree }, { msUntilSpot, spotIndex }] = await Promise.all([
        import('../blockchain/chain'),
        import('../blockchain/blockHeader'),
        import('../blockchain/manifold'),
      ]);
      // Blocks are signed with the identity key from the vault: locked or signed out, no block.
      const signer = await getLocalBlockSigner();
      if (!signer) return;
      const chain = getSwarmChain();
      await chain.whenReady();
      if (!beatIsFree(chain.getLatestBlock(), networkNow())) return;
      // Start from our own spot on the manifold. An earlier spot may take the beat while we wait.
      const wait = msUntilSpot(spotIndex(signer.userId, chain.getVoters()), networkNow());
      if (wait > 0) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (this.phase !== 'online' || !this.toggles.mining || !minesNow()) return;
        if (!beatIsFree(chain.getLatestBlock(), networkNow())) return;
      }
      // Never mine a block no peer will hear about: offline or alone, no block.
      if (this.phase !== 'online' || this.connections.size === 0) return;
      // Record the agreements our parent collected: they put its witnesses on the chain.
      const { getCertificateBook } = await import('../blockchain/endorsements');
      const witnesses = getCertificateBook().get(chain.getLatestBlock().hash)?.signed ?? [];
      // The vault is unlocked: sign what we wrote while it was locked, so this block can carry it.
      await (await import('../blockchain/memberSignature')).signOwnPendingEntries(chain).catch(() => 0);
      const block = await chain.minePendingTransactions(signer.userId, undefined, { allowEmpty: true, hollow, signer, witnesses });
      if (block) {
        mined = true;
        const round = roundId ? this.pendingBlockVotes.get(roundId) : undefined;
        if (round) {
          round.chainHash = block.hash;
          this.openVoting(round, chain.getVoters(), signer.userId);
        }
        this.announceChainBlock(block);
        // Wallet panels refresh on this, and it scores the A (Axe) line on the activity chart.
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('swarm-block-mined', { detail: { hash: block.hash, index: block.index, miner: signer.userId } }));
        }
        void import('../blockchain/miningRewards').then((m) => m.recordBlockPoolShare()).catch(() => { /* non-fatal */ });
      }
    } catch (e) {
      console.debug('[SwarmMesh][Mining] chain block not mined', e);
    } finally {
      this.chainMiningBusy = false;
      if (!mined) this.dropRound(roundId);
    }
  }

  /** A CREATOR round that produced no chain block (beat taken, vault locked) isn't a block: undo its count. */
  private dropRound(roundId?: string): void {
    const round = roundId ? this.pendingBlockVotes.get(roundId) : undefined;
    if (!round) return;
    clearTimeout(round.expiry);
    this.pendingBlockVotes.delete(roundId!);
    this.miningStats.pendingBlocks = Math.max(0, this.miningStats.pendingBlocks - 1);
    this.miningStats.blocksMinedTotal = Math.max(0, this.miningStats.blocksMinedTotal - 1);
    if (round.isHollow) this.miningStats.hollowBlocks = Math.max(0, this.miningStats.hollowBlocks - 1);
    this.saveMiningStats();
  }

  /**
   * Check a live block and sign our verdict with the vault's identity key.
   * We agree to at most one block per height, claimed in storage before the
   * endorsement leaves. No key (vault locked): we stay silent, counted as missing.
   */
  private async endorseChainBlock(block: SwarmBlockShape, agree: boolean): Promise<void> {
    try {
      const { claimHeight, getCertificateBook, getLocalEndorsementSigner, signEndorsement } = await import('../blockchain/endorsements');
      const signer = await getLocalEndorsementSigner();
      if (!signer || signer.userId === block.miner) return;
      if (agree && !claimHeight(block.index, block.hash)) return;
      const endorsement = await signEndorsement(block as never, agree, signer, Math.round(networkNow()));
      getCertificateBook().add(endorsement, typeof block.miner === 'string' ? block.miner : undefined);
      this.seenEndorsements.add(`${endorsement.blockHash}:${endorsement.voter}`);
      this.broadcastInternal({ type: networkScoped('chain-endorse'), endorsement, producer: block.miner });
    } catch (e) {
      console.debug('[SwarmMesh][Mining] endorsement not sent', e);
    }
  }

  /**
   * Vote on the live blocks we were too far behind to add, now that our
   * validated chain holds them. Sign the chain's copy, never the announced
   * packet: nothing had checked that packet's height, epoch or tick.
   */
  private endorseCaughtUpBlocks(chain: SwarmBlockShape[]): void {
    for (const block of chain.slice(-200)) {
      if (!this.unendorsedBlocks.delete(block.hash)) continue;
      const age = Math.abs(Date.parse(String(block.timestamp ?? '')) - networkNow());
      if (age <= FUTURE_LIMIT_MS) void this.endorseChainBlock(block, true);
    }
  }

  /** The account behind each live connection, as told to us in that peer's own profile exchange. */
  private connectedWitnesses(): Set<string> {
    const ids = new Set<string>();
    for (const peerId of this.connections.keys()) {
      const userId = this.library.get(peerId)?.userId;
      if (userId) ids.add(userId);
    }
    return ids;
  }

  /** Who produced a block we hold, read from our own validated chain (recent blocks only). */
  private async chainBlockProducer(blockHash: string): Promise<string | undefined> {
    const { getSwarmChain } = await import('../blockchain/chain');
    const blocks = getSwarmChain().getChain();
    for (let i = blocks.length - 1; i >= Math.max(0, blocks.length - 200); i--) {
      if (blocks[i].hash === blockHash) return typeof blocks[i].miner === 'string' ? blocks[i].miner : undefined;
    }
    return undefined;
  }

  /** A peer's signed endorsement: verify, keep it with the block, count it toward our round, pass it on. */
  private handleChainEndorse(from: string, msg: Record<string, unknown>): void {
    const e = msg.endorsement as { blockHash?: unknown; voter?: unknown } | undefined;
    if (!e || typeof e.blockHash !== 'string' || typeof e.voter !== 'string') return;
    const key = `${e.blockHash}:${e.voter}`;
    if (this.seenEndorsements.has(key)) return;
    void (async () => {
      const { getCertificateBook, verifyEndorsement } = await import('../blockchain/endorsements');
      if (!await verifyEndorsement(msg.endorsement)) return;
      const endorsement = msg.endorsement as import('../blockchain/endorsements').Endorsement;
      // The producer comes from the block we validated, never from the relay's envelope.
      // A block we don't hold yet: drop without marking seen, so a later copy still lands.
      const producer = await this.chainBlockProducer(endorsement.blockHash);
      // Mark seen only once accepted, so a forged or early copy can't shadow the real one.
      if (!producer || this.seenEndorsements.has(key)) return;
      this.seenEndorsements.add(key);
      if (this.seenEndorsements.size > 5_000) {
        const oldest = this.seenEndorsements.values().next().value;
        if (oldest !== undefined) this.seenEndorsements.delete(oldest);
      }
      if (!getCertificateBook().add(endorsement, producer)) return;
      // Our own round: a majority of the peers connected when we mined must sign,
      // and only those peers count. Relayed signatures from anyone else are kept but not counted.
      for (const round of this.pendingBlockVotes.values()) {
        if (round.chainHash !== endorsement.blockHash) continue;
        if (!round.witnesses?.has(endorsement.voter)) continue;
        round.votes.set(endorsement.voter, endorsement.agree);
        const signed = Array.from(round.votes.values()).filter(Boolean).length;
        if (signed >= Math.floor(round.totalPeers / 2) + 1) this.confirmBlock(round.blockId);
      }
      const relay = JSON.stringify({ type: networkScoped('chain-endorse'), endorsement, producer });
      for (const [peerId, conn] of this.connections) {
        if (peerId === from) continue;
        try { conn.send(relay); } catch { /* ignore */ }
      }
    })().catch(() => { /* ignore */ });
  }

  /** Confirm a pending block after consensus or solo mining */
  private confirmBlock(blockId: string): void {
    const pending = this.pendingBlockVotes.get(blockId);
    if (!pending) return;

    clearTimeout(pending.expiry);
    this.pendingBlockVotes.delete(blockId);
    this.miningStats.pendingBlocks = Math.max(0, this.miningStats.pendingBlocks - 1);
    this.miningStats.confirmedBlocks++;
    if (pending.isHollow) this.miningStats.confirmedHollowBlocks++;
    this.miningStats.blockHeight = pending.height;
    this.miningStats.lastConfirmedAt = now();
    this.saveMiningStats();

    console.log(
      `[SwarmMesh][Mining] ✅ CONSENSUS REACHED — block ${blockId.slice(0, 20)}… CONFIRMED at height=${pending.height}, ` +
      `hollow=${pending.isHollow}, total confirmed=${this.miningStats.confirmedBlocks}`
    );
  }

  private stopMiningLoop(): void {
    if (this.miningTimer !== null) {
      clearInterval(this.miningTimer);
      this.miningTimer = null;
      this.emitMining();
      console.log(
        `[SwarmMesh][Mining] ⛏️ STOPPED — blockHeight=${this.miningStats.blockHeight}, ` +
        `confirmed=${this.miningStats.confirmedBlocks}, pending=${this.miningStats.pendingBlocks}`
      );
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // CONNECTION LIBRARY — Persistent peer directory
  // ═══════════════════════════════════════════════════════════════════

  private loadLibrary(): void {
    try {
      const raw = localStorage.getItem(KEYS.CONNECTION_LIBRARY);
      if (raw) {
        for (const p of JSON.parse(raw) as LibraryPeer[]) {
          if (p.peerId) this.library.set(p.peerId, p);
        }
      }
    } catch { /* ignore */ }
  }

  private librarySaveTimer: ReturnType<typeof setTimeout> | null = null;
  private libraryRevision = 0;

  /**
   * `durable` writes now: a newly saved friend or a promotion must survive an
   * immediate reload. Routine last-seen touches stay debounced and sliced.
   */
  private saveLibrary(durable = false): void {
    if (durable) {
      this.sanitizeLibrary();
      this.flushLibrary();
      this.emitLibrary();
      return;
    }
    this.sanitizeLibrary();
    this.libraryRevision++;
    if (this.librarySaveTimer !== null) clearTimeout(this.librarySaveTimer);
    this.librarySaveTimer = setTimeout(() => {
      this.librarySaveTimer = null;
      const revision = this.libraryRevision;
      const snapshot = Array.from(this.library.values(), entry => ({ ...entry }));
      void stringifyCooperatively(snapshot, () => revision === this.libraryRevision).then(json => {
        if (json !== undefined && revision === this.libraryRevision) localStorage.setItem(KEYS.CONNECTION_LIBRARY, json);
      }).catch(() => { /* retain in-memory contacts on quota failure */ });
    }, LIBRARY_SAVE_DEBOUNCE_MS);
    this.emitLibrary();
  }

  /** A real page exit gets one final durable copy, never a join-time disk burst. */
  private flushLibrary(): void {
    if (this.librarySaveTimer !== null) clearTimeout(this.librarySaveTimer);
    this.librarySaveTimer = null;
    this.libraryRevision++;
    try { localStorage.setItem(KEYS.CONNECTION_LIBRARY, JSON.stringify(Array.from(this.library.values()))); } catch { /* ignore */ }
  }

  /** Keep the library durable for future/manual connections while removing invalid entries. */
  private sanitizeLibrary(): void {
    let cleaned = 0;
    for (const [peerId, entry] of this.library) {
      if (!peerId || peerId === this.peerId || this.blockedPeers.has(peerId)) {
        this.library.delete(peerId);
        cleaned++;
        continue;
      }

      if (!entry.nodeId) entry.nodeId = peerId.replace(/^peer-/, '');
      if (!entry.alias) entry.alias = `Node ${entry.nodeId.slice(0, 6)}`;
      if (typeof entry.addedAt !== 'number') entry.addedAt = now();
      if (typeof entry.lastSeenAt !== 'number') entry.lastSeenAt = 0;
      if (typeof entry.autoConnect !== 'boolean') entry.autoConnect = true;
      if (!entry.source) entry.source = 'library';
    }

    if (cleaned > 0) {
      console.log(`[SwarmMesh] 🧹 Cleaned ${cleaned} invalid library entr${cleaned === 1 ? 'y' : 'ies'}`);
    }
  }

  private addToLibrary(remotePeerId: string, source: ConnectionSource, metadata?: { nodeId?: string }): void {
    if (remotePeerId === this.peerId || this.blockedPeers.has(remotePeerId)) return;

    const nodeId = (metadata?.nodeId ?? remotePeerId.replace(/^peer-/, '').split('-')[0] ?? '').toLowerCase();

    // Dedupe by nodeId
    for (const [peerId, entry] of this.library) {
      if (peerId !== remotePeerId && entry.nodeId?.toLowerCase() === nodeId) {
        this.library.delete(peerId);
      }
    }

    const existing = this.library.get(remotePeerId);
    if (existing) {
      const before = `${existing.source}|${existing.autoConnect}|${existing.nodeId}`;
      existing.lastSeenAt = now();
      existing.nodeId = nodeId;
      if (source === 'manual') {
        existing.source = 'manual';
        existing.autoConnect = true;
      } else if (source === 'library' && existing.source !== 'manual') {
        existing.source = 'library';
      }
      // Preserve profile data from prior profile-exchange
      this.saveLibrary(before !== `${existing.source}|${existing.autoConnect}|${existing.nodeId}`);
      return;
    }

    this.library.set(remotePeerId, {
      peerId: remotePeerId,
      nodeId,
      alias: `Node ${nodeId.slice(0, 6)}`,
      addedAt: now(),
      lastSeenAt: now(),
      autoConnect: true,
      source,
    });
    this.saveLibrary(true);
    console.log(`[SwarmMesh] 📚 Added ${remotePeerId} to library (${source})`);
  }

  removeFromLibrary(remotePeerId: string): void {
    this.library.delete(remotePeerId);
    this.saveLibrary(true);
    const conn = this.connections.get(remotePeerId);
    if (conn) {
      try { conn.close(); } catch { /* ignore */ }
      this.connections.delete(remotePeerId);
      this.peerData.delete(remotePeerId);
      this.emitPeers();
    }
  }

  /** Update saved contacts without dialing or changing active connections. */
  rememberKnownPeer(peerIdOrNodeId: string, label?: string): void {
    const peerId = peerIdOrNodeId.startsWith('peer-') ? peerIdOrNodeId : `peer-${peerIdOrNodeId}`;
    if (peerId === this.peerId || this.blockedPeers.has(peerId)) return;
    const existing = this.library.get(peerId);
    if (existing) {
      if (label?.trim()) existing.alias = label.trim();
    } else {
      this.library.set(peerId, {
        peerId, nodeId: peerId.replace(/^peer-/, ''), alias: label?.trim() || `Node ${peerId.slice(5, 11)}`,
        addedAt: now(), lastSeenAt: 0, autoConnect: true, source: 'manual',
      });
    }
    this.saveLibrary(true);
  }

  forgetKnownPeer(peerId: string): void {
    this.library.delete(peerId);
    this.saveLibrary(true);
  }

  getLibrary(): LibraryPeer[] {
    const owner = this.getLocalProfile().userId;
    return Array.from(this.library.values()).map(peer => {
      const h = owner && peer.userId ? getConnectionAffinity(owner, peer.userId) : undefined;
      return { ...peer, connectedDurationMs: h?.connectedDurationMs, lastInteractionAt: h?.lastInteractionAt };
    });
  }

  onLibraryChange(handler: LibraryHandler): () => void {
    this.libraryHandlers.add(handler);
    handler(this.getLibrary());
    return () => { this.libraryHandlers.delete(handler); };
  }

  private emitLibrary(): void {
    const peers = this.getLibrary();
    for (const h of this.libraryHandlers) { try { h(peers); } catch { /* ignore */ } }
  }

  // ═══════════════════════════════════════════════════════════════════
  // BLOCKED PEERS
  // ═══════════════════════════════════════════════════════════════════

  private loadBlockedPeers(): void {
    try {
      const raw = localStorage.getItem(KEYS.BLOCKED_PEERS);
      if (raw) for (const id of JSON.parse(raw) as string[]) this.blockedPeers.add(id);
      // Blocks made before content blocking existed: remember the node so
      // gossip that names its account stops its content too.
      const known = new Set(listBlockedNodeContent().map((r) => r.peerId));
      for (const id of this.blockedPeers) if (!known.has(id)) recordBlockedNode(id);
    } catch { /* ignore */ }
  }

  private saveBlockedPeers(): void {
    try { localStorage.setItem(KEYS.BLOCKED_PEERS, JSON.stringify(Array.from(this.blockedPeers))); } catch { /* ignore */ }
  }

  /**
   * Block a node: refuse its connection (now and on every future dial or
   * knock) and stop supporting its content. Accepts a peer id, or an account
   * id, which blocks every saved node that posts as that account.
   */
  blockPeer(id: string, options: { silent?: boolean } = {}): void {
    const target = id.trim();
    if (!target) return;
    const peerIds = new Set<string>();
    const userIds = new Set<string>();
    if (target.startsWith('peer-')) {
      peerIds.add(target);
      const uid = this.library.get(target)?.userId;
      if (uid) userIds.add(uid);
    } else {
      // An account id (e.g. from Brain chat): block the nodes it posts from.
      userIds.add(target);
      for (const entry of this.library.values()) if (entry.userId === target) peerIds.add(entry.peerId);
      if (peerIds.size === 0) peerIds.add(target);
    }
    for (const peerId of peerIds) {
      this.blockedPeers.add(peerId);
      this.library.delete(peerId);
      this.clearPendingDial(peerId);
      this.stallTracker.drop(peerId);
      for (const seeders of this.fileSeeders.values()) seeders.delete(peerId);
      const conn = this.connections.get(peerId);
      if (conn) {
        try { conn.close(); } catch { /* ignore */ }
        this.connections.delete(peerId);
        this.peerData.delete(peerId);
        this.emitPeers();
      }
      recordBlockedNode(peerId, [...userIds]);
      void stopSupportingNodeContent(peerId, [...userIds]);
      // Silent is what was blocked before, or on the member's other device.
      if (!options.silent) noteNodeBlock(peerId, [...userIds]);
    }
    this.saveBlockedPeers();
    this.saveLibrary(true);
    this.dropBlockedAuthorContent();
    if (!options.silent) this.emitAlert(`Blocked ${target.slice(0, 16)}`, 'info');
  }

  unblockPeer(id: string, options: { silent?: boolean } = {}): void {
    const target = id.trim();
    const peerIds = [target];
    if (!target.startsWith('peer-')) {
      // Unblocking an account id lifts every node blocked for it.
      for (const record of listBlockedNodeContent()) if (record.userIds.includes(target)) peerIds.push(record.peerId);
    }
    for (const peerId of peerIds) {
      this.blockedPeers.delete(peerId);
      if (forgetBlockedNode(peerId)) void resumeNodeContent(peerId);
      if (!options.silent) dropNodeBlock(peerId);
    }
    this.saveBlockedPeers();
  }

  /** Drop live copies authored by a blocked node so they are never relayed. */
  private dropBlockedAuthorContent(): void {
    let changed = false;
    for (const [id, item] of this.contentStore) {
      if (isAuthorBlocked(itemAuthor(item))) { this.contentStore.delete(id); changed = true; }
    }
    if (changed) this.emitContentChange();
  }

  isBlocked(id: string): boolean { return this.blockedPeers.has(id); }
  getBlockedPeers(): string[] { return Array.from(this.blockedPeers); }

  // ═══════════════════════════════════════════════════════════════════
  // CASCADE CONNECT — Cell → Library → Manual fallback
  // ═══════════════════════════════════════════════════════════════════

  /**
   * Wait up to maxMs for at least one connection, polling every CASCADE_POLL_INTERVAL.
   * Resolves true as soon as a connection appears, false on timeout.
   */
  private waitForConnection(maxMs: number): Promise<boolean> {
    return new Promise(resolve => {
      if (this.connections.size > 0) { resolve(true); return; }
      const start = Date.now();
      const timer = setInterval(() => {
        if (this.connections.size > 0 || Date.now() - start >= maxMs) {
          clearInterval(timer);
          resolve(this.connections.size > 0);
        }
      }, CASCADE_POLL_INTERVAL);
    });
  }

  /**
   * Compute trust score for a peer using the formula:
   * trustScore = 0.6 × (confirmedBlocks / blocksMinedTotal) + 0.4 × (chunksServed / max(peersDiscovered, 1))
   * New nodes with zero stats get a baseline score of 0.3.
   */
  computeTrustScore(stats?: { confirmedBlocks?: number; blocksMinedTotal?: number; chunksServed?: number; peersDiscovered?: number } | null): number {
    if (!stats) return 0.3;
    const { confirmedBlocks = 0, blocksMinedTotal = 0, chunksServed = 0, peersDiscovered = 0 } = stats;
    if (blocksMinedTotal === 0 && chunksServed === 0) return 0.3;
    const miningRatio = blocksMinedTotal > 0 ? confirmedBlocks / blocksMinedTotal : 0;
    const contentRatio = Math.min(1.0, peersDiscovered > 0 ? chunksServed / peersDiscovered : 0);
    return Math.max(0, Math.min(1, 0.6 * miningRatio + 0.4 * contentRatio));
  }

  /** Get the local trust score based on own mining stats */
  getLocalTrustScore(): number {
    return this.computeTrustScore(this.miningStats);
  }

  private async cascadeConnect(): Promise<void> {
    if (this.phase !== 'online' || !this.toggles.autoConnect) return;
    console.log('[SwarmMesh] 🔀 Cascade connect starting (freshness-gated, trust-scored priority dial)...');

    // ── Build unified candidate list with trust-based priority scores ──
    const candidates: Array<{ peerId: string; source: ConnectionSource; score: number }> = [];
    let skippedStale = 0;

    for (const [peerId, entry] of this.library) {
      if (peerId === this.peerId || this.blockedPeers.has(peerId) || this.connections.has(peerId)) continue;

      // ── Freshness gate: only dial peers fresh in the Cell window ──
      if (!this.isFreshEnoughToDial(peerId)) {
        skippedStale++;
        continue;
      }

      if (this.isPeerCoolingDown(peerId)) continue;

      let score = entry.trustScore ?? 0.3;

      // Fresh in cell window gets priority boost
      const age = now() - entry.lastSeenAt;
      if (entry.lastSeenAt > 0 && age < CELL_FRESHNESS_WINDOW) {
        score += 0.5;
      }

      const failures = this.handshakeFailures.get(peerId) ?? 0;
      score -= failures * 0.2;

      candidates.push({
        peerId,
        source: entry.source ?? 'library',
        score,
      });
    }

    // Sort by score descending, dial only what the mesh actually needs
    candidates.sort((a, b) => b.score - a.score);
    const dialBudget = this.getAutoDialBudget();
    const topN = candidates.slice(0, dialBudget);

    if (topN.length === 0) {
      if (dialBudget === 0) {
        console.log('[SwarmMesh] ⏳ Cascade skipped — enough active or pending dials are already in flight');
        return;
      }

      // ── Desperation fallback ──────────────────────────────────────
      // No fresh candidates AND we are isolated (0 connections). Try the
      // freshest stale peers anyway — a peer that hasn't beaconed in 75s
      // may still be online; the freshness gate is too strict for cold-
      // start. Cooldowns still apply, so we won't storm.
      if (this.connections.size === 0 && skippedStale > 0) {
        const staleCandidates: Array<{ peerId: string; source: ConnectionSource; score: number; lastSeenAt: number }> = [];
        for (const [peerId, entry] of this.library) {
          if (peerId === this.peerId || this.blockedPeers.has(peerId) || this.connections.has(peerId)) continue;
          if (this.isPeerCoolingDown(peerId)) continue;
          if (this.isDialPending(peerId)) continue;
          const failures = this.handshakeFailures.get(peerId) ?? 0;
          const score = (entry.trustScore ?? 0.3) - failures * 0.2;
          staleCandidates.push({ peerId, source: entry.source ?? 'library', score, lastSeenAt: entry.lastSeenAt });
        }
        // Prefer most-recently-seen stale peers first
        staleCandidates.sort((a, b) => b.lastSeenAt - a.lastSeenAt);
        const fallback = staleCandidates.slice(0, Math.min(dialBudget, 3));
        if (fallback.length > 0) {
          console.log(`[SwarmMesh] 🆘 Desperation dial — 0 connections, no fresh peers; trying ${fallback.length} freshest stale peer(s)`);
          for (const c of fallback) {
            this.recordCellDiagnostic(c.peerId, 'cascade-dial', 'desperation-stale');
            this.dialPeer(c.peerId, c.source);
          }
          if (await this.waitForConnection(CASCADE_SETTLE_TIME)) {
            const connected: number = this.connections.size;
            this.emitAlert(`Connected to Swarm Mesh (${connected} peer${connected === 1 ? '' : 's'})`, 'info');
            this.clearCellRetryTimer();
            return;
          }
        }
      }

      console.log(`[SwarmMesh] ⚠️ No fresh candidates to dial in cascade (${skippedStale} stale skipped — waiting for cell announcements)`);
      this.emitAlert('Waiting for online peers in the Public Cell…', 'warn');
      this.scheduleCellRetry();
      return;
    }

    console.log(`[SwarmMesh] 📡 Dialing ${topN.length} fresh candidates (trust: ${topN.slice(0, 3).map(c => `${c.peerId.slice(0, 12)}:${c.score.toFixed(2)}`).join(', ')}), ${skippedStale} stale skipped`);
    for (const c of topN) {
      this.recordCellDiagnostic(c.peerId, 'cascade-dial', `score=${c.score.toFixed(2)}`);
      this.dialPeer(c.peerId, c.source);
    }

    if (await this.waitForConnection(CASCADE_SETTLE_TIME)) {
      const connected = this.connections.size;
      this.emitAlert(`Connected to Swarm Mesh (${connected} peer${connected !== 1 ? 's' : ''})`, 'info');
      this.clearCellRetryTimer();
      return;
    }

    this.discoveryTelemetry.flush();
    console.log('[Swarming 🐝] Discovery pass complete: no direct links yet, retrying via the Public Cell');
    this.scheduleCellRetry();
    this.emitAlert('No online nodes found — enter a Peer ID to join the Swarm Mesh', 'warn');
  }

  // ── Cell-based retry logic ──────────────────────────────────────────

  /**
   * Schedule a general retry that re-runs cascadeConnect using whatever
   * the Global Cell has discovered. 30s when 0 connections, 2min otherwise.
   */
  private scheduleCellRetry(): void {
    const retryInterval = this.connections.size === 0 ? 30_000 : 2 * 60_000;
    this.clearCellRetryTimer();
    this.cellRetryTimer = setTimeout(() => {
      this.cellRetryTimer = null;
      if (this.phase === 'online') {
        console.log(`[SwarmMesh] 🔄 Cell retry — re-running cascade (interval=${retryInterval / 1000}s)`);
        void this.cascadeConnect();
      }
    }, retryInterval);
  }

  private clearCellRetryTimer(): void {
    if (this.cellRetryTimer !== null) { clearTimeout(this.cellRetryTimer); this.cellRetryTimer = null; }
  }

  // ═══════════════════════════════════════════════════════════════════
  // AUTO-RECONNECT LIBRARY
  // ═══════════════════════════════════════════════════════════════════

  private autoConnectLibrary(): void {
    if (this.phase !== 'online' || !this.toggles.autoConnect) return;
    let dialed = 0;
    let skipped = 0;
    const dialBudget = this.getAutoDialBudget();
    for (const [peerId, entry] of this.library) {
      if (!entry.autoConnect) continue;
      if (this.connections.has(peerId)) continue;
      if (this.blockedPeers.has(peerId)) continue;
      if (peerId === this.peerId) continue;
      // Saved friends need no fresh beacon; discovered peers do.
      if (!this.isFreshEnoughToDial(peerId)) { skipped++; continue; }
      if (this.isPeerCoolingDown(peerId) || this.isDialPending(peerId)) continue;
      if (dialed >= dialBudget) break;
      if (this.dialPeer(peerId, entry.source ?? 'library')) dialed++;
    }
    if (dialed > 0 || skipped > 0) {
      console.log(`[SwarmMesh] 📡 Auto-dialing ${dialed} eligible peer(s) from library (${skipped} stale discovered peers skipped)`);
    }
  }

  /**
   * A live link just dropped. The peer was online moments ago, but its
   * library entry still carries the time we first connected, so a peer met
   * through discovery looked stale and was only retried by the 2-minute
   * cell retry once a fresh beacon arrived. Mark it seen now and redial
   * shortly through the normal backoff-respecting library path.
   */
  private noteDroppedPeer(peerId: string): void {
    const entry = this.library.get(peerId);
    if (entry) {
      entry.lastSeenAt = now();
      this.saveLibrary();
    }
    setTimeout(() => {
      if (this.phase !== 'online' || this.connections.has(peerId)) return;
      this.autoConnectLibrary();
    }, DROPPED_PEER_REDIAL_DELAY_MS);
  }

  /** Rejoin attempts per known peer: attempts made and the earliest next try. */
  private knownPeerRejoin = new Map<string, { attempts: number; nextAt: number }>();

  /** A peer this node has had a real data channel with (or saved on purpose). */
  private isKnownPeer(entry: LibraryPeer, owner: string | undefined): boolean {
    if (!entry.autoConnect) return false;
    const currentTime = now();
    if ((entry.lastConnectedAt ?? 0) > 0) {
      return currentTime - entry.lastConnectedAt! < KNOWN_PEER_REJOIN_HORIZON_MS;
    }
    const recent = entry.lastSeenAt > 0 && currentTime - entry.lastSeenAt < KNOWN_PEER_REJOIN_HORIZON_MS;
    if (!recent) return false;
    if (entry.source === 'manual' || entry.source === 'library') return true;
    // Libraries saved before lastConnectedAt existed: connection history counts.
    if (owner && entry.userId) {
      try { return getConnectionAffinity(owner, entry.userId).connectedDurationMs > 0; } catch { return false; }
    }
    return false;
  }

  /**
   * Dial known peers that are not connected, even without a fresh presence
   * beacon. Each peer is tried at once when the node comes online, then backs
   * off (30 s doubling to 10 min) while it does not answer; a failed dial to an
   * offline peer costs one signaling round-trip. Cooldowns, pending dials and
   * the dial budget still apply.
   */
  private rejoinKnownPeers(reason: string): void {
    if (this.phase !== 'online' || !this.toggles.autoConnect) return;
    if (!this.peer || this.peer.destroyed || this.peer.disconnected) return;
    const budget = this.getAutoDialBudget();
    if (budget === 0) return;
    const currentTime = now();
    let owner: string | undefined;
    try { owner = this.getLocalProfile().userId; } catch { owner = undefined; }

    const due = Array.from(this.library.values())
      .filter(entry =>
        entry.peerId !== this.peerId &&
        !this.connections.has(entry.peerId) &&
        !this.blockedPeers.has(entry.peerId) &&
        !this.isDialPending(entry.peerId) &&
        !this.isPeerCoolingDown(entry.peerId) &&
        (this.knownPeerRejoin.get(entry.peerId)?.nextAt ?? 0) <= currentTime &&
        this.isKnownPeer(entry, owner))
      .sort((a, b) => (b.lastConnectedAt ?? b.lastSeenAt) - (a.lastConnectedAt ?? a.lastSeenAt))
      .slice(0, budget);
    if (due.length === 0) return;

    console.log(`[SwarmMesh] 🤝 Rejoining ${due.length} known peer(s) (${reason}): ${due.map(e => e.peerId.slice(0, 12)).join(', ')}`);
    for (const entry of due) {
      const prev = this.knownPeerRejoin.get(entry.peerId);
      const attempts = (prev?.attempts ?? 0) + 1;
      const wait = KNOWN_PEER_REJOIN_BACKOFF_MS[Math.min(attempts - 1, KNOWN_PEER_REJOIN_BACKOFF_MS.length - 1)];
      this.knownPeerRejoin.set(entry.peerId, { attempts, nextAt: currentTime + wait });
      this.recordCellDiagnostic(entry.peerId, 'known-rejoin', `${reason}, attempt=${attempts}`);
      this.dialPeer(entry.peerId, entry.source === 'manual' ? 'manual' : 'library');
    }
  }

  /** Our open links, for the heartbeat that names them; undefined on the ones between. */
  private linksToAnnounce(t: number): string[] | undefined {
    if (!this.toggles.libraryExchange || t - this.linksAnnouncedAt < LINKS_ANNOUNCE_MS) return undefined;
    this.linksAnnouncedAt = t;
    return [...this.connections]
      .filter(([peerId, conn]) => conn.open && !this.blockedPeers.has(peerId))
      .map(([peerId]) => peerId)
      .slice(0, MAX_ANNOUNCED_LINKS);
  }

  /** What each connected peer last said it is linked to. */
  private neighbourLinks = new Map<string, Set<string>>();
  /** Introductions made per pair, for the waits between them. */
  private introductions = new Map<string, { attempts: number; nextAt: number }>();

  /**
   * Two peers we are both connected to have no link with each other: tell both
   * at the same moment to dial. Each retries on its own clock otherwise, and a
   * dial from one side alone often fails between two home networks, while two
   * at once open the way for each other. Both must have named their links, so
   * peers on older versions are left alone.
   */
  private introduceNeighbours(from: string, links: unknown): void {
    if (!Array.isArray(links) || !this.toggles.libraryExchange || this.phase !== 'online' || !this.connections.has(from)) return;
    // A full list may leave somebody out, so it cannot show a missing link.
    if (links.length >= MAX_ANNOUNCED_LINKS) { this.neighbourLinks.delete(from); return; }
    const theirs = new Set(links.filter((id): id is string => typeof id === 'string'));
    this.neighbourLinks.set(from, theirs);
    const t = now();
    for (const [pair, { nextAt }] of this.introductions) {
      if (t - nextAt > PEER_GONE_AFTER_SILENCE_MS) this.introductions.delete(pair);
    }
    for (const [other, others] of this.neighbourLinks) {
      if (!this.connections.has(other)) { this.neighbourLinks.delete(other); continue; }
      if (other === from) continue;
      const pair = from < other ? `${from} ${other}` : `${other} ${from}`;
      if (theirs.has(other) || others.has(from)) { this.introductions.delete(pair); continue; }
      const last = this.introductions.get(pair);
      if (last && t < last.nextAt) continue;
      if (!this.introduce(from, other)) continue;
      const attempts = (last?.attempts ?? 0) + 1;
      const wait = NEIGHBOUR_LINK_BACKOFF_MS[Math.min(attempts, NEIGHBOUR_LINK_BACKOFF_MS.length) - 1];
      this.introductions.set(pair, { attempts, nextAt: t + wait });
    }
  }

  /**
   * A peer just linked to us: name our links in the next heartbeat instead of
   * up to `LINKS_ANNOUNCE_MS` later, and drop what we knew of theirs. They may
   * be on another network now, so earlier failed introductions do not count.
   */
  private noteNewLink(peerId: string): void {
    this.linksAnnouncedAt = 0;
    this.neighbourLinks.delete(peerId);
    for (const pair of this.introductions.keys()) {
      if (pair.split(' ').includes(peerId)) this.introductions.delete(pair);
    }
  }

  /** Send both halves of an introduction, or neither. */
  private introduce(a: string, b: string): boolean {
    if (!this.connections.get(a)?.open || !this.connections.get(b)?.open) return false;
    console.log(`[SwarmMesh] 🤝 Introducing ${a.slice(0, 16)} and ${b.slice(0, 16)} to each other`);
    return this.relayKnock(a, b) && this.relayKnock(b, a);
  }

  /**
   * Somebody we are connected to is connected to these peers right now. A
   * library exchange says so only once, and a peer learned from it goes stale
   * after 75 s: when the first dial or two failed, the pair was never tried
   * again and stayed dependent on the peer in between. Keep dialing, with
   * backoff, for as long as a neighbour vouches for them. Cooldowns, pending
   * dials, the dial budget and the Auto-connect switch still apply.
   */
  private handleNeighbourLinks(from: string, links: unknown): void {
    if (!Array.isArray(links) || !this.toggles.libraryExchange || !this.toggles.autoConnect || this.phase !== 'online') return;
    if (!this.connections.has(from)) return;
    const t = now();
    for (const [peerId, retry] of this.neighbourRetry) {
      // Nobody has vouched for them in a long while.
      if (t - retry.nextAt > PEER_GONE_AFTER_SILENCE_MS) this.neighbourRetry.delete(peerId);
    }
    for (const peerId of links.slice(0, MAX_ANNOUNCED_LINKS)) {
      if (typeof peerId !== 'string' || !PEER_ID_PATTERN.test(peerId)) continue;
      if (peerId === this.peerId || this.connections.has(peerId) || this.blockedPeers.has(peerId)) continue;
      if (this.library.get(peerId)?.autoConnect === false) continue;
      const retry = this.neighbourRetry.get(peerId);
      if (retry && t < retry.nextAt) continue;
      if (this.isDialPending(peerId) || this.isPeerCoolingDown(peerId)) continue;
      if (this.getAutoDialBudget() === 0) return;
      if (!this.dialPeer(peerId, 'exchange')) continue;
      const attempts = (retry?.attempts ?? 0) + 1;
      const wait = NEIGHBOUR_LINK_BACKOFF_MS[Math.min(attempts, NEIGHBOUR_LINK_BACKOFF_MS.length) - 1];
      this.neighbourRetry.set(peerId, { attempts, nextAt: t + wait });
    }
  }

  private startLibraryReconnectLoop(): void {
    this.stopLibraryReconnectLoop();
    this.libraryReconnectTimer = setInterval(() => {
      if (this.phase !== 'online' || !this.toggles.autoConnect) return;
      this.rejoinKnownPeers('reconnect-loop');

      // Saved friends retry with backoff; ephemeral peers need fresh presence.
      const candidates = Array.from(this.library.entries())
        .filter(([peerId, entry]) =>
          entry.autoConnect &&
          !this.connections.has(peerId) &&
          !this.blockedPeers.has(peerId) &&
          peerId !== this.peerId &&
          !this.isPeerCoolingDown(peerId) &&
          !this.isDialPending(peerId) &&
          this.isFreshEnoughToDial(peerId)
        )
        .sort(([, a], [, b]) => {
          // Trust score descending, then lastSeenAt descending
          const trustDiff = (b.trustScore ?? 0.3) - (a.trustScore ?? 0.3);
          if (Math.abs(trustDiff) > 0.01) return trustDiff;
          return b.lastSeenAt - a.lastSeenAt;
        });

      const dialBudget = this.getAutoDialBudget();
      if (dialBudget === 0) return;
      const selected = candidates.slice(0, dialBudget);

      if (selected.length > 0) {
        console.log(
          `[SwarmMesh] 🔄 RECONNECT LOOP — ${selected.length}/${candidates.length} eligible candidates, ` +
          `top: ${selected[0][0].slice(0, 12)} trust=${(selected[0][1].trustScore ?? 0.3).toFixed(2)}`
        );
      }

      for (const [peerId, entry] of selected) {
        this.dialPeer(peerId, entry.source ?? 'library');
      }
    }, LIBRARY_RECONNECT_INTERVAL);
  }

  private stopLibraryReconnectLoop(): void {
    if (this.libraryReconnectTimer !== null) { clearInterval(this.libraryReconnectTimer); this.libraryReconnectTimer = null; }
  }

  // ═══════════════════════════════════════════════════════════════════
  // PHASE TRANSITIONS
  // ═══════════════════════════════════════════════════════════════════

  private setPhase(next: SwarmPhase): void {
    if (this.phase === next) return;
    const prev = this.phase;
    this.phase = next;
    console.log(`[SwarmMesh] Phase: ${prev} → ${next}`);
    for (const h of this.phaseHandlers) { try { h(next); } catch { /* ignore */ } }
  }

  getPhase(): SwarmPhase { return this.phase; }

  // ═══════════════════════════════════════════════════════════════════
  // LIFECYCLE
  // ═══════════════════════════════════════════════════════════════════

  async start(): Promise<void> {
    if (this.phase === 'online') return;
    if (this.initInProgress) return;
    // Recover from a wedged session: if a previous start left us stuck in
    // 'connecting' or 'reconnecting' (e.g. signaling never resolved on
    // Chrome), tear down before restarting so the new boot can proceed.
    if (this.phase === 'connecting' || this.phase === 'reconnecting') {
      console.warn('[SwarmMesh] start() called while phase=', this.phase, '— recovering');
      this.clearReconnectTimer();
      this.clearIntervals();
      this.stopLibraryReconnectLoop();
      this.destroyPeer();
      this.connections.clear();
      this.setPhase('off');
    }

    this.awaitingSwitchOn = false;
    this.flags.enabled = true;
    this.saveFlags();
    this.clearReconnectTimer();
    this.startedAt = now();
    this.reconnectAttempt = 0;

    // Listen for profile updates so avatar changes propagate in real-time
    if (typeof window !== 'undefined') {
      window.addEventListener('profile-updated', this._onProfileUpdated);
    }

    const run = this.signalingRun;
    if (this.peerId === `peer-${this.nodeId}` && !(await this.meshTab.claim()) && run === this.signalingRun && !this.takeVisitorId()) return;
    if (run !== this.signalingRun || this.stayOffIfSwitchedOff()) return;
    await this.attachContentLifecycle();
    await this.loadPostsFromDB();
    this.watchOwnProofs();
    await this.scanLocalSeeders();
    if (run !== this.signalingRun) return;
    await this.connectSignaling();
  }

  /**
   * Scan all local manifests on startup and register self as seeder
   * for any file where all chunks are already present locally.
   * This prevents re-syncing/re-downloading media we already own.
   */
  private async scanLocalSeeders(): Promise<void> {
    try {
      const db = await this.openDB();
      if (!db.objectStoreNames.contains('manifests') || !db.objectStoreNames.contains('chunks')) {
        db.close();
        return;
      }

      const manifests = await new Promise<Array<Record<string, unknown>>>((resolve) => {
        const tx = db.transaction('manifests', 'readonly');
        const req = tx.objectStore('manifests').getAll();
        req.onsuccess = () => resolve(req.result ?? []);
        req.onerror = () => resolve([]);
      });

      const chunkKeys = new Set<string>();
      await new Promise<void>((resolve) => {
        const tx = db.transaction('chunks', 'readonly');
        const req = tx.objectStore('chunks').getAllKeys();
        req.onsuccess = () => {
          for (const k of (req.result ?? [])) {
            if (typeof k === 'string') chunkKeys.add(k);
          }
          resolve();
        };
        req.onerror = () => resolve();
      });

      db.close();

      let seeded = 0;
      for (const m of manifests) {
        const fileId = m.fileId as string;
        if (!fileId) continue;
        if (m.seedingPaused === true) continue;
        if (isManifestUnsupported(fileId) || isContentBurned(fileId)) continue;
        const refs = Array.isArray(m.chunks) ? (m.chunks as string[]).filter(r => typeof r === 'string') : [];
        if (refs.length === 0) continue;

        const allPresent = refs.every(r => chunkKeys.has(r));
        if (allPresent) {
          if (!this.fileSeeders.has(fileId)) {
            this.fileSeeders.set(fileId, new Set());
          }
          this.fileSeeders.get(fileId)!.add(this.peerId);
          seeded++;
        }
      }

      if (seeded > 0) {
        console.log(`[SwarmMesh] 🌱 Startup seeder scan: ${seeded} locally complete files registered`);
      }
    } catch (err) {
      console.warn('[SwarmMesh] Startup seeder scan failed:', err);
    }
  }

  private _onProfileUpdated = () => {
    console.log('[SwarmMesh] Profile updated — broadcasting to all peers');
    for (const conn of this.connections.values()) {
      if (conn.open) {
        this.sendProfileExchange(conn);
      }
    }
  };

  // ── One tab of this browser at a time ─────────────────────────────
  /** Until when a taken ID only means the other tab is still leaving. */
  private takeoverUntil = 0;
  private meshTab = new MeshTab({
    onLost: () => {
      console.log('[SwarmMesh] Another tab took over — leaving the mesh here');
      this.halt();
    },
    onFree: () => {
      if (this.stayOffIfSwitchedOff()) return;
      this.takeoverUntil = now() + TAB_TAKEOVER_MS;
      void this.start();
    },
  }, () => this.nodeId);

  /** The other tab may have left because the network was switched off: that is meant for every tab. */
  private stayOffIfSwitchedOff(): boolean {
    // Where nothing can be saved, nothing was switched off.
    try { if (localStorage.getItem(KEYS.FLAGS) === null) return false; } catch { return false; }
    const saved = this.loadFlags();
    if (saved.enabled) return false;
    this.switchedOffElsewhere(saved);
    return true;
  }

  private switchedOffElsewhere(saved: SwarmFlags): void {
    this.flags = saved;
    this.awaitingSwitchOn = true;
    this.meshTab.release();
  }

  /** Off because another tab switched the network off: back in line once one switches it on again. */
  private awaitingSwitchOn = false;
  /** The switch belongs to the browser: turned off in any tab, the one on the mesh leaves it. */
  private watchSavedChoice(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('storage', (event: StorageEvent) => {
      if (event.key !== KEYS.FLAGS || event.newValue === null) return;
      const saved = this.loadFlags();
      if (saved.enabled) { if (this.awaitingSwitchOn) void this.start(); return; }
      if (!this.flags.enabled) return;
      this.halt();
      this.switchedOffElsewhere(saved);
    });
  }

  /** Swarm is on the mesh in another tab of this browser, so not in this one. */
  isInAnotherTab(): boolean { return this.meshTab.isElsewhere(); }
  onTabChange(handler: () => void): () => void { return this.meshTab.subscribe(handler); }

  /** The person wants the mesh in this tab: the other one leaves it. */
  async useThisTab(): Promise<void> {
    if (!(await this.meshTab.take())) return;
    this.takeoverUntil = now() + TAB_TAKEOVER_MS;
    await this.start();
  }

  // ── Departures ────────────────────────────────────────────────────
  private beforeStopHandlers = new Set<() => void>();
  private departureHandlers = new Set<(peerId: string, reason: 'goodbye' | 'silent') => void>();
  /** peerId → last time anything arrived from that peer (kept after the link drops). */
  private peerLastHeard = new Map<string, number>();

  /** Run just before the mesh is switched off, while links are still open. */
  onBeforeStop(handler: () => void): () => void {
    this.beforeStopHandlers.add(handler);
    return () => { this.beforeStopHandlers.delete(handler); };
  }

  /** A peer said goodbye, or was silent for PEER_GONE_AFTER_SILENCE_MS. */
  onPeerDeparted(handler: (peerId: string, reason: 'goodbye' | 'silent') => void): () => void {
    this.departureHandlers.add(handler);
    return () => { this.departureHandlers.delete(handler); };
  }

  private emitPeerDeparted(peerId: string, reason: 'goodbye' | 'silent'): void {
    console.log(`[SwarmMesh] 👋 ${peerId.slice(0, 16)} departed (${reason})`);
    for (const h of this.departureHandlers) { try { h(peerId, reason); } catch { /* ignore */ } }
  }

  /** Tell local listeners and every open link that we are leaving. True if any goodbye went out. */
  private sayGoodbye(): boolean {
    if (this.phase !== 'online' && this.connections.size === 0) return false;
    for (const h of this.beforeStopHandlers) { try { h(); } catch { /* ignore */ } }
    let sent = 0;
    const message = JSON.stringify({ type: 'goodbye', from: this.peerId, ts: now() });
    for (const conn of this.connections.values()) {
      if (!conn.open) continue;
      try { conn.send(message); sent++; } catch { /* ignore */ }
    }
    if (sent > 0) console.log(`[SwarmMesh] 👋 Said goodbye to ${sent} peer(s)`);
    return sent > 0;
  }

  /**
   * The peer switched its mesh off: drop the link now and let rooms and chat
   * forget them. With `apart` they only disconnected us.
   */
  private handlePeerGoodbye(peerId: string, apart = false): void {
    const conn = this.connections.get(peerId);
    if (conn) {
      this.connections.delete(peerId);
      this.peerData.delete(peerId);
      try { conn.close(); } catch { /* ignore */ }
      this.emitPeers();
    }
    this.clearPendingDial(peerId);
    this.stallTracker.drop(peerId);
    if (apart) {
      // They disconnected this one link and are still online: rooms keep them, we stop dialing.
      this.keptApart.add(peerId, 'them', now());
      return;
    }
    this.peerLastHeard.delete(peerId);
    // They are offline on purpose: pause redials (a fresh beacon or their own dial lifts it).
    this.handshakeFailureCooldowns.set(peerId, now() + GOODBYE_REDIAL_PAUSE_MS);
    this.emitPeerDeparted(peerId, 'goodbye');
  }

  /** Peers silent for PEER_GONE_AFTER_SILENCE_MS are gone, whether or not a link remains. */
  private sweepSilentPeers(t: number): void {
    for (const [peerId, heard] of this.peerLastHeard) {
      if (t - heard <= PEER_GONE_AFTER_SILENCE_MS) continue;
      this.peerLastHeard.delete(peerId);
      const conn = this.connections.get(peerId);
      if (conn) {
        this.connections.delete(peerId);
        this.peerData.delete(peerId);
        try { conn.close(); } catch { /* ignore */ }
        this.emitPeers();
      }
      this.emitPeerDeparted(peerId, 'silent');
    }
  }

  stop(): void {
    this.awaitingSwitchOn = false;
    this.flags.enabled = false;
    this.saveFlags();
    this.halt();
    this.meshTab.release();
  }

  /** Leave the mesh in this tab, whatever the saved choice says. */
  private halt(): void {
    // Say goodbye while the links are still open, so peers drop us from
    // rooms, chat and the world right away instead of waiting for silence.
    const sentGoodbye = this.sayGoodbye();
    this.signalingRun++;
    this.initInProgress = false;
    if (this.openingPeer) this.destroyPeerInstance(this.openingPeer);
    this.openingPeer = null;
    this.clearReconnectTimer();
    this.clearSignalingRecovery();
    this.clearHomeCheck();
    this.clearIntervals();
    this.stopLibraryReconnectLoop();
    this.stopMiningLoop();
    this.clearCellRetryTimer();
    this.discoveryTelemetry.clear();
    this.teardownGlobalCell();
    this.clearPendingAssetRequests();
    this.clearAssetRetryTimers();
    this.pendingDials.clear();
    this.outgoingDials.clear();
    this.queuedManualDials.clear();
    this.stopRelayFallback();
    this.stopTorrentSwarm();
    if (typeof window !== 'undefined') {
      window.removeEventListener('profile-updated', this._onProfileUpdated);
    }
    const peers = [...this.formerPeers, ...(this.peer ? [this.peer] : [])];
    this.peer = null;
    this.formerPeers.clear();
    for (const peer of peers) {
      // Give the goodbyes a moment to leave the data channels first.
      if (sentGoodbye) setTimeout(() => this.destroyPeerInstance(peer), GOODBYE_FLUSH_MS);
      else this.destroyPeerInstance(peer);
    }
    this.peerData.clear();
    this.connections.clear();
    this.peerLastHeard.clear();
    this.setPhase('off');
    this.emitPeers();
    this.emitAlert('Swarm Mesh disconnected', 'info');
    console.log('[SwarmMesh] ⏹️ Stopped');
  }

  async autoStart(): Promise<void> {
    // Check own flags first, then fall back to the unified connection state
    if (!this.flags.enabled) {
      try {
        const raw = localStorage.getItem('p2p-connection-state');
        if (raw) {
          const unified = JSON.parse(raw);
          if (unified?.enabled === true && !unified.turnedOffAt) {
            console.log('[SwarmMesh] Own flags say disabled but unified state says enabled — syncing');
            this.flags.enabled = true;
            this.saveFlags();
          }
        }
      } catch { /* ignore */ }
    }

    if (!this.flags.enabled) {
      console.log('[SwarmMesh] Flags say offline, skipping auto-start');
      return;
    }
    console.log('[SwarmMesh] Auto-starting from persisted flags...');
    await this.start();
  }

  // ═══════════════════════════════════════════════════════════════════
  // PEERJS SIGNALING
  // ═══════════════════════════════════════════════════════════════════

  private async connectSignaling(): Promise<void> {
    if (this.initInProgress) {
      console.warn('[SwarmMesh] Connection already in progress, skipping');
      return;
    }

    this.initInProgress = true;
    const run = this.signalingRun;
    const stopped = () => run !== this.signalingRun;
    this.clearSignalingRecovery();
    this.clearHomeCheck();
    this.setPhase(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
    this.retirePeer();

    if (this.reconnectAttempt > 0) {
      const cooldown = Math.min(2000 + this.reconnectAttempt * 500, 5000);
      console.log(`[SwarmMesh] Waiting ${cooldown}ms for server to release session...`);
      await this.sleep(cooldown);
      if (stopped()) return;
    }

    try {
      const Peer = (await import('peerjs')).default;
      this.signalingRotation.useLocal(this.signalingRotation.takesLocal() ? await localSignalingEndpoint() : null);
      if (stopped()) return;
      const endpoint = this.signalingRotation.current();

      console.log(`[SwarmMesh] 🔌 Creating PeerJS instance with ID: ${this.peerId} via ${endpoint.label}`);

      const peer = new Peer(this.peerId, {
        // Application handlers below report actionable errors; PeerJS's own
        // error logger duplicates routine offline discovery answers in red.
        debug: 0,
        host: endpoint.host,
        port: endpoint.port,
        secure: endpoint.secure,
        path: endpoint.path,
        config: { iceServers: DEFAULT_ICE },
      });

      this.openingPeer = peer;
      const initResult = await this.waitForOpen(peer);
      if (stopped()) { this.destroyPeerInstance(peer); return; }
      this.openingPeer = null;

      if (!initResult.success) {
        console.warn(`[SwarmMesh] ❌ PeerJS init failed on ${endpoint.label}: ${initResult.error}`);
        // An ID still held by the same server is not the server's fault.
        const wasLocal = this.signalingRotation.isLocal();
        if (!initResult.idTaken && this.signalingRotation.reportFailure()) {
          console.warn(`[SwarmMesh] 🔀 Signaling failover → ${this.signalingRotation.current().label}`);
          // The server on this device answers at once, so there is nothing to wait for.
          if (wasLocal || this.signalingRotation.isNearby()) {
            this.destroyPeerInstance(peer);
            this.initInProgress = false;
            this.reconnectAttempt = 0;
            if (this.flags.enabled) await this.connectSignaling();
            return;
          }
        }
        this.destroyPeerInstance(peer);
        this.initInProgress = false;
        if (initResult.idTaken && this.takeVisitorId()) { await this.connectSignaling(); return; }
        if (initResult.idTaken && now() < this.takeoverUntil) {
          await this.sleep(TAB_TAKEOVER_RETRY_MS);
          if (stopped()) return;
          await this.connectSignaling();
          return;
        }
        this.scheduleReconnect();
        return;
      }

      this.peer = peer;
      this.initInProgress = false;
      this.signalingRotation.reportSuccess();
      if (this.signalingRotation.isNearby()) this.scheduleHomeCheck();
      else this.homeCheckDelay = HOME_CHECK_MS;

      this.setupPeerHandlers(peer);
      this.startIntervals();

      this.flags.lastOnlineAt = now();
      this.saveFlags();
      this.reconnectAttempt = 0;
      this.clearReconnectTimer();

      this.setPhase('online');
      // An explicit Brain invite knocks first, before subscribing to the Cell.
      const { dialBrainInviteFirst } = await import('./brainInvite');
      if (stopped()) return;
      dialBrainInviteFirst({ pathname: window.location.pathname, hash: window.location.hash,
        selfId: this.peerId, isBlocked: id => this.blockedPeers.has(id), dial: id => this.connectToPeer(id, 'link') });
      this.emitAlert('Connected to P2P network', 'info');
      console.log(`[SwarmMesh] ✅ Online as ${this.peerId}`);
      this.flushQueuedManualDials();

      // Pre-load local public projects into the content store so they ride
      // the standard inventory-exchange handshake on every new peer connect.
      void this.hydrateProjectsIntoContentStore();

      // Subscribe to Global Cell FIRST so it can seed peers before cascade
      this.subscribeGlobalCell();

      // Seed library from existing cell peers before first cascade
      try {
        const { getGlobalCell } = await import('./globalCell');
        const existing = getGlobalCell().getKnownPeers();
        if (existing.length > 0) {
          console.log(`[SwarmMesh] 🌐 Pre-cascade: seeding ${existing.length} cell peer(s)`);
          const ct = now();
          for (const gp of existing) {
            if (!gp.peerId || gp.peerId === this.peerId || this.blockedPeers.has(gp.peerId)) continue;
            if (!this.library.has(gp.peerId)) {
              this.library.set(gp.peerId, {
                peerId: gp.peerId,
                nodeId: gp.peerId.replace(/^peer-/, ''),
                alias: `Node ${gp.peerId.slice(5, 11)}`,
                addedAt: ct,
                lastSeenAt: gp.lastSeenAt,
                autoConnect: true,
                source: 'exchange',
                trustScore: gp.trustScore,
              });
            } else {
              const e = this.library.get(gp.peerId)!;
              if (gp.lastSeenAt > e.lastSeenAt) e.lastSeenAt = gp.lastSeenAt;
            }

            if (gp.lastSeenAt > ct - CELL_FRESHNESS_WINDOW) {
              this.restorePeerEligibility(gp.peerId);
            }
          }
          this.saveLibrary();
        }
      } catch { /* globalCell not started yet */ }

      // Now run cascade with cell data available. On a fresh login the
      // GlobalCell's Gun.js relay handshake may finish a beat *after* the
      // mesh comes online — especially under heavy main-thread load (e.g.
      // /brain WebGL scene). Poll briefly so the cascade fires the moment
      // the first cell peer is known instead of dialing into an empty
      // library and waiting for the next periodic retry.
      // Known peers first: they need no presence beacon to be dialed.
      this.knownPeerRejoin.clear();
      this.rejoinKnownPeers('online');
      void this.awaitCellThenCascade();
      this.startLibraryReconnectLoop();

      // Auto-start mining
      if (this.toggles.mining) {
        console.log('[SwarmMesh][Mining] ⛏️ AUTO-START — node went online, mining toggle is ON');
        this.startMiningLoop();
      } else {
        console.log('[SwarmMesh][Mining] ⛏️ AUTO-START SKIPPED — node online but mining toggle is OFF');
      }

      // Auto-start torrent swarming for multi-peer content distribution
      this.startTorrentSwarm();

      // Subscribe to Global Cell peer discoveries
      this.subscribeGlobalCell();

    } catch (err) {
      console.error('[SwarmMesh] Unexpected init error:', err);
      this.initInProgress = false;
      this.scheduleReconnect();
    }
  }

  /**
   * A HotBox Share needs only a way to its owner: the bot proves itself with
   * its own key, not its peer ID. When another tab of this browser, or one that
   * just crashed, still holds this browser's ID, the invite's tab goes on under
   * an ID of its own. Everywhere else the ID never changes.
   */
  private takeVisitorId(): boolean {
    const host = parseHotBoxPath(window.location.pathname);
    const own = `peer-${this.nodeId}`;
    if (!host || host === own || this.peerId !== own) return false;
    this.peerId = `peer-${newNodeId()}`;
    this.meshTab.release();
    console.log(`[SwarmMesh] This browser's ID is in use — visiting as ${this.peerId}`);
    return true;
  }

  /**
   * The nearby server reaches only this network, so go back to the shared one
   * as soon as it answers. Open links move along (`retirePeer`).
   */
  private scheduleHomeCheck(): void {
    this.clearHomeCheck();
    this.homeCheckTimer = setTimeout(() => {
      this.homeCheckTimer = null;
      void this.checkHome();
    }, this.homeCheckDelay);
  }

  private clearHomeCheck(): void {
    if (this.homeCheckTimer !== null) { clearTimeout(this.homeCheckTimer); this.homeCheckTimer = null; }
  }

  private async checkHome(): Promise<void> {
    const waiting = () => this.flags.enabled && this.phase === 'online' && !this.initInProgress && this.signalingRotation.isNearby();
    if (!waiting()) return;
    const home = this.signalingRotation.home();
    const answers = await signalingAnswers(home);
    if (!waiting()) return;
    if (!answers) { this.scheduleHomeCheck(); return; }
    console.log(`[SwarmMesh] 🏠 ${home.label} answers again — leaving the nearby server`);
    this.homeCheckDelay = Math.min(this.homeCheckDelay * 2, HOME_CHECK_MAX_MS);
    this.signalingRotation.goHome();
    this.reconnectAttempt = 0;
    await this.connectSignaling();
  }

  private waitForOpen(peer: import('peerjs').default): Promise<{ success: boolean; error?: string; idTaken?: boolean }> {
    return new Promise(resolve => {
      let settled = false;

      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        peer.removeAllListeners?.();
        resolve({ success: false, error: 'Signaling timeout' });
      }, PEERJS_INIT_TIMEOUT);

      peer.on('open', (_id: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve({ success: true });
      });

      peer.on('error', (err: Error & { type?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);

        const msg = err?.message || 'Unknown error';
        const idTaken = err?.type === 'unavailable-id' || /ID.*taken|unavailable/i.test(msg);

        if (idTaken) {
          resolve({ success: false, idTaken: true, error: `ID "${this.peerId}" still held by server — will retry` });
        } else {
          resolve({ success: false, error: msg });
        }
      });
    });
  }

  // ═══════════════════════════════════════════════════════════════════
  // RECONNECT
  // ═══════════════════════════════════════════════════════════════════

  private scheduleReconnect(): void {
    if (!this.flags.enabled) { this.setPhase('off'); return; }
    if (this.reconnectAttempt >= RECONNECT_INTERVALS.length) {
      // Stay enabled and keep trying slowly: a device that was offline for a
      // few minutes must rejoin the mesh on its own, not wait for a refresh.
      this.setPhase('failed');
      this.emitAlert('Cannot reach the mesh — retrying every 2 minutes', 'error');
      this.clearReconnectTimer();
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.retryFromFailed('slow retry');
      }, FAILED_RECONNECT_RETRY_MS);
      return;
    }
    const delay = RECONNECT_INTERVALS[this.reconnectAttempt];
    this.reconnectAttempt++;
    this.setPhase('reconnecting');
    this.emitAlert(`Reconnecting in ${delay / 1000}s (${this.reconnectAttempt}/${RECONNECT_INTERVALS.length})…`, 'warn');
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.flags.enabled) void this.connectSignaling();
    }, delay);
  }

  /** Leave the failed state with a fresh round of reconnect attempts. */
  private retryFromFailed(reason: string): void {
    if (!this.flags.enabled || this.initInProgress) return;
    if (this.phase !== 'failed' && this.phase !== 'reconnecting') return;
    console.log(`[SwarmMesh] 🔁 Rejoining the mesh (${reason})`);
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;
    void this.connectSignaling();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
  }

  // ═══════════════════════════════════════════════════════════════════
  // PEER EVENT HANDLERS
  // ═══════════════════════════════════════════════════════════════════

  private setupPeerHandlers(peer: import('peerjs').default): void {
    peer.on('connection', (conn: import('peerjs').DataConnection) => {
      const remotePeerId = conn.peer;
      console.log('[SwarmMesh] 📥 Incoming from:', remotePeerId);

      if (this.blockedPeers.has(remotePeerId)) {
        console.log(`[SwarmMesh] 🚫 Rejecting blocked peer: ${remotePeerId}`);
        try { conn.close(); } catch { /* ignore */ }
        return;
      }
      if (!this.mayLinkTo(remotePeerId)) {
        try { conn.close(); } catch { /* ignore */ }
        return;
      }
      if (this.keptApart.byMe(remotePeerId)) {
        console.log(`[SwarmMesh] ✋ Refusing ${remotePeerId}: disconnected here`);
        conn.on('open', () => this.closeApart(conn));
        return;
      }

      const meta = conn.metadata as { source?: string } | undefined;
      this.handleConnection(conn, (meta?.source as ConnectionSource) ?? 'manual');
      // An incoming handshake is a new dial from the other side; a peer we
      // already have an open link with is never watched.
      this.watchNewDial(remotePeerId, conn);
    });

    // Losing the signaling socket does not close data channels. Reconnect
    // the socket on the same Peer so live links survive the blip.
    peer.on('disconnected', () => this.recoverSignaling('disconnected'));
    peer.on('open', () => this.finishSignalingRecovery());

    peer.on('error', (err: Error & { type?: string }) => {
      if (err?.type === 'peer-unavailable') {
        const match = err.message?.match(/peer\s+(peer-[a-f0-9]+)/i);
        if (match?.[1]) {
          // The server answered: the dial is over, so a retry need not wait
          // out the pending-dial timeout.
          this.clearPendingDial(match[1]);
          this.recordHandshakeFailure(match[1]);
          // Signaling says they are not there: no stall, no relay route.
          this.dialConns.delete(match[1]);
          this.stallTracker.drop(match[1]);
          this.discoveryTelemetry.noteUnavailable(match[1]);
        }
        return;
      }
      console.error('[SwarmMesh] Error:', err?.type, err?.message);
      if (['network', 'server-error', 'socket-error'].includes(err?.type ?? '')) this.handleLost();
    });

    peer.on('close', () => this.handleLost());
  }

  private signalingRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private signalingRecoveryAttempts = 0;

  /**
   * The signaling socket dropped (PeerJS keeps a disconnected Peer and its
   * data channels). Reconnect that socket with the same ID instead of
   * rebuilding the Peer, which would close every live link in the mesh.
   * Falls back to a full reconnect only if the socket will not come back.
   */
  private recoverSignaling(reason: string): void {
    if (this.phase !== 'online' || !this.peer || this.peer.destroyed) return;
    if (this.signalingRecoveryTimer !== null) return;
    console.warn(`[SwarmMesh] ⚠️ Signaling lost (${reason}) — reconnecting the socket, live channels kept`);
    this.signalingRecoveryAttempts = 0;
    this.signalingRecoveryTimer = setTimeout(() => this.attemptSignalingRecovery(), SIGNALING_RECOVERY_FIRST_MS);
  }

  private attemptSignalingRecovery(): void {
    this.signalingRecoveryTimer = null;
    const peer = this.peer;
    if (this.phase !== 'online') return;
    if (!peer || peer.destroyed) { this.handleLostHard(); return; }
    if (peer.open) { this.finishSignalingRecovery(); return; }
    if (this.signalingRecoveryAttempts >= SIGNALING_RECOVERY_MAX_ATTEMPTS) {
      console.warn('[SwarmMesh] Signaling socket did not come back — full reconnect');
      this.handleLostHard();
      return;
    }
    this.signalingRecoveryAttempts++;
    if (peer.disconnected) {
      try {
        peer.reconnect();
        console.log(`[SwarmMesh] Signaling reconnect attempt ${this.signalingRecoveryAttempts}/${SIGNALING_RECOVERY_MAX_ATTEMPTS}`);
      } catch { /* checked again on the next attempt */ }
    }
    this.signalingRecoveryTimer = setTimeout(() => this.attemptSignalingRecovery(), SIGNALING_RECOVERY_RETRY_MS);
  }

  private finishSignalingRecovery(): void {
    if (this.signalingRecoveryTimer === null && this.signalingRecoveryAttempts === 0) return;
    if (this.signalingRecoveryTimer !== null) { clearTimeout(this.signalingRecoveryTimer); this.signalingRecoveryTimer = null; }
    this.signalingRecoveryAttempts = 0;
    if (this.phase !== 'online') return;
    console.log('[SwarmMesh] ✅ Signaling re-established (data channels intact)');
    this.reconnectAttempt = 0;
    // Peers may have tried us while the socket was down: announce and fill gaps.
    this.pulseGlobalPresence('signaling-recovered');
    this.flushQueuedManualDials();
    this.rejoinKnownPeers('signaling-recovered');
    this.scheduleMeshExpansion('signaling-recovered', [], 500);
    if (this.connections.size === 0) this.scheduleMeshExpansion('signaling-recovered', [], 3_000);
  }

  private clearSignalingRecovery(): void {
    if (this.signalingRecoveryTimer !== null) { clearTimeout(this.signalingRecoveryTimer); this.signalingRecoveryTimer = null; }
    this.signalingRecoveryAttempts = 0;
  }

  private handleLost(): void {
    if (['reconnecting', 'off', 'failed'].includes(this.phase)) return;
    // PeerJS reports a socket loss before it marks the Peer disconnected, so
    // a Peer that is not destroyed is recoverable in place.
    if (this.peer && !this.peer.destroyed) {
      this.recoverSignaling('signaling error');
      return;
    }
    this.handleLostHard();
  }

  private handleLostHard(): void {
    if (['reconnecting', 'off', 'failed'].includes(this.phase)) return;
    this.clearSignalingRecovery();
    console.log('[SwarmMesh] Connection lost → soft cleanup (preserving live channels)');
    this.clearIntervals();
    this.stopMiningLoop();
    this.stopTorrentSwarm();
    this.pendingDials.clear();
    this.outgoingDials.clear();

    // Soft cleanup: preserve data channels that are still open
    const deadPeers: string[] = [];
    for (const [peerId, conn] of this.connections) {
      if (!conn.open) {
        deadPeers.push(peerId);
      }
    }
    for (const peerId of deadPeers) {
      this.connections.delete(peerId);
      this.peerData.delete(peerId);
    }

    const liveCount = this.connections.size;
    if (liveCount > 0) {
      console.log(`[SwarmMesh] ${liveCount} data channel(s) still alive — keeping them`);
      this.emitPeers();
      // Restart intervals for the surviving connections
      this.startIntervals();
    } else {
      console.log('[SwarmMesh] No surviving channels — full reconnect');
      this.peer = null;
      this.connections.clear();
      this.peerData.clear();
      this.emitPeers();
    }

    this.reconnectAttempt = 0;
    this.scheduleReconnect();
  }

  // ═══════════════════════════════════════════════════════════════════
  // DATA CONNECTION HANDLING
  // ═══════════════════════════════════════════════════════════════════

  private handleConnection(conn: import('peerjs').DataConnection, source: ConnectionSource): void {
    const rId = conn.peer;

    if (this.blockedPeers.has(rId)) {
      try { conn.close(); } catch { /* ignore */ }
      return;
    }

    conn.on('open', () => {
      if (this.keptApart.byMe(rId)) {
        // Disconnected while this channel was still opening.
        this.closeApart(conn);
        return;
      }
      this.keptApart.delete(rId);
      console.log(`[SwarmMesh] ✅ Channel open: ${rId} (${source})`);
      this.clearPendingDial(rId);
      // Direct path is up: traffic moves back to it and any relay route ends.
      if (this.dialConns.get(rId) === conn) this.dialConns.delete(rId);
      this.stallTracker.noteOpen(rId);
      this.peerCooldowns.delete(rId); // Clear cooldown on successful connection
      this.clearHandshakeFailures(rId); // Clear handshake failure tracking

      // Synapse memory: record successful handshake for the Bus smoothness score
      try {
        import('./synapseLayer').then(m => m.recordHandshake(rId, true)).catch(() => {});
      } catch { /* ignore */ }

      const existingConn = this.connections.get(rId);
      if (existingConn && existingConn !== conn) {
        if (existingConn.open) {
          // Both sides dialed at once, or the other end came back after a
          // crash. Each side must keep the SAME channel, or each closes the one
          // the other kept and the pair drops and redials forever.
          if (!this.replacesDuplicateChannel(rId, conn, existingConn)) {
            console.log(`[SwarmMesh] ↔️ Duplicate channel open for ${rId.slice(0, 16)} — keeping existing channel`);
            try { conn.close(); } catch { /* ignore */ }
            return;
          }
          console.log(`[SwarmMesh] ↔️ Duplicate channel open for ${rId.slice(0, 16)} — keeping the new channel`);
          // Swap first, so the old channel's close handler sees it was replaced.
          this.connections.set(rId, conn);
        }
        try { existingConn.close(); } catch { /* ignore */ }
      }

      this.connections.set(rId, conn);
      this.peerLastHeard.set(rId, now());
      // Cadence Clock: a quick burst of ping-pongs calibrates this peer's clock now.
      for (let i = 0; i < CLOCK_BURST_PINGS; i++) {
        setTimeout(() => {
          if (this.connections.get(rId) !== conn || !conn.open) return;
          try { conn.send(JSON.stringify({ type: 'ping', from: this.peerId, ts: now() })); } catch { /* ignore */ }
        }, i * CLOCK_BURST_GAP_MS);
      }
      this.peerData.set(rId, {
        peerId: rId,
        connectedAt: now(),
        lastActivity: now(),
        messagesReceived: 0,
        messagesSent: 0,
        avgRttMs: null,
        lastRttMs: null,
        lastMinedBlock: null,
        miningRtt: null,
        source,
      });
      this.emitPeers();
      this.pulseGlobalPresence(`peer-open:${rId}`);
      this.schedulePresencePulse(`peer-open-followup:${rId}`, 2_500);
      this.schedulePresencePulse(`peer-open-followup:${rId}`, 6_000);

      const meta = conn.metadata as { nodeId?: string } | undefined;
      // ── Hardened library persistence: always save on successful connection ──
      const nodeIdForLibrary = meta?.nodeId ?? rId.replace(/^peer-/, '');
      const existingEntry = this.library.get(rId);
      this.knownPeerRejoin.delete(rId);
      this.neighbourRetry.delete(rId);
      if (!existingConn) this.noteNewLink(rId);
      if (existingEntry) {
        existingEntry.lastSeenAt = now();
        existingEntry.lastConnectedAt = now();
        existingEntry.nodeId = nodeIdForLibrary;
        existingEntry.source = source === 'manual' ? source : existingEntry.source;
      } else {
        this.library.set(rId, {
          peerId: rId,
          nodeId: nodeIdForLibrary,
          alias: `Node ${nodeIdForLibrary.slice(0, 6)}`,
          addedAt: now(),
          lastSeenAt: now(),
          lastConnectedAt: now(),
          autoConnect: true,
          source,
        });
      }
      this.saveLibrary();
      this.recordCellDiagnostic(rId, 'library-save', `source=${source}, nodeId=${nodeIdForLibrary.slice(0, 8)}`);

      // ── Feed neural engine: connection success ──
      try {
        import('./sharedNeuralEngine').then(({ getSharedNeuralEngine }) => {
          const engine = getSharedNeuralEngine();
          engine.onInteraction(rId, { kind: 'connection' as 'gossip', success: true });
        }).catch(() => { /* ignore */ });
      } catch { /* ignore */ }

      // Presence hints and deletion tombstones go before the inventory so the
      // peer drops dead content instead of offering it back to us.
      this.sendLifecycleState(conn);

      // Send our profile to the peer (their name and avatar label).
      this.sendProfileExchange(conn);

      setTimeout(() => {
        this.expandOnlineMesh('peer-open');
      }, 250);
      this.scheduleMeshExpansion('peer-open-followup', [rId], 1_500);
      this.scheduleMeshExpansion('peer-open-followup', [], 5_000);

      // One shared cooperative budget, not delayed monolithic join bursts.
      const stillOpen = () => this.connections.get(rId) === conn && conn.open && this.phase !== 'off';
      const mesh = this;
      function* join(): Generator<void, void, unknown> {
        if (mesh.toggles.libraryExchange) {
          mesh.sendLibraryExchange(conn);
          yield;
          mesh.rebroadcastLibrary(rId);
        }
        yield;
        mesh.sendNeuralDigest(conn);
        yield;
        mesh.sendContentInventory(conn);
        yield;
        mesh.drainPendingAssetQueue();
        yield;
        void mesh.requestChain(rId);
        yield;
        try { conn.send(JSON.stringify({ type: networkScoped('market-sync-request'), from: mesh.peerId })); } catch { /* ignore */ }
        yield;
        mesh.withCrossChain((link) => link.greet(rId));
      }
      void runCooperatively(join(), stillOpen)
        .catch(() => { /* channel closed */ })
        .then(() => {
          // Release handoff: once the opening burst has drained, both sides
          // send a tiny `app-release` hint (release counter + build id, no
          // timestamps). An older tab verifies it against its own host.
          if (!stillOpen()) return;
          sendReleaseWhenClear({
            isOpen: stillOpen,
            bufferedAmount: () => mesh.getBufferedAmount(rId),
            lastHeardAt: () => mesh.peerLastHeard.get(rId) ?? 0,
            now,
            send: () => conn.send(JSON.stringify(appReleasePacket(getAppVersionWatch().getLocalRelease()))),
          });
        });

      // ── Auto-resume mining when first peer connects ──
      if (this.toggles.mining && this.miningTimer === null && this.phase === 'online') {
        console.log('[SwarmMesh][Mining] ⛏️ PEER CONNECTED — resuming mining loop');
        this.startMiningLoop();
      }

      // No per-peer "Connected to … (manual)" alert: saved peers reconnect
      // with the 'manual' source too, so it fired for every one at once. The
      // connection list and the peer count already show a new link.
    });

    conn.on('data', (raw: unknown) => {
      if (this.phase === 'off' || this.keptApart.byMe(rId)) return;
      this.peerLastHeard.set(rId, now());
      const p = this.peerData.get(rId);
      if (p) { p.lastActivity = now(); p.messagesReceived++; }
      this.handleMessage(rId, raw);
    });

    conn.on('close', () => {
      // An old channel closing late must not end a new dial to the same peer.
      const dialing = this.outgoingDials.get(rId);
      if (!dialing || dialing === conn) this.clearPendingDial(rId);
      if (this.dialConns.get(rId) === conn) {
        this.dialConns.delete(rId);
        this.stallTracker.noteDialEnded(rId);
      }
      if (this.connections.get(rId) === conn) {
        this.connections.delete(rId);
        this.peerData.delete(rId);
        this.emitPeers();
        this.noteDroppedPeer(rId);
        this.withCrossChain((link) => link.forget(rId));
      }
      // Feed neural engine: connection lost
      try {
        import('./sharedNeuralEngine').then(({ getSharedNeuralEngine }) => {
          getSharedNeuralEngine().onInteraction(rId, { kind: 'connection' as 'gossip', success: false });
        }).catch(() => { /* ignore */ });
      } catch { /* ignore */ }
    });

    conn.on('error', (err: Error) => {
      console.warn(`[SwarmMesh] Conn error ${rId}:`, err?.message);
      this.clearPendingDial(rId);
      this.recordHandshakeFailure(rId);
      // Synapse memory: record failed handshake for the Bus smoothness score
      try {
        import('./synapseLayer').then(m => m.recordHandshake(rId, false)).catch(() => {});
      } catch { /* ignore */ }
      if (this.connections.get(rId) === conn) {
        this.connections.delete(rId);
        this.peerData.delete(rId);
        this.emitPeers();
      }
      // Feed neural engine: connection error
      try {
        import('./sharedNeuralEngine').then(({ getSharedNeuralEngine }) => {
          getSharedNeuralEngine().onInteraction(rId, { kind: 'connection' as 'gossip', success: false });
        }).catch(() => { /* ignore */ });
      } catch { /* ignore */ }
    });
  }

  // ═══════════════════════════════════════════════════════════════════
  // DIAL PEER
  // ═══════════════════════════════════════════════════════════════════

  /** Channels this node opened itself (outgoing dials). */
  private outgoingChannels = new WeakSet<object>();

  /**
   * Simultaneous dials leave two open channels to one peer. Both sides keep
   * the channel opened by the lower peer ID, so they always agree on it.
   *
   * Nobody dials a peer they already have a link with. So a second channel
   * from the same side, or one long after the first, means the other end lost
   * the first without closing it (a crash): the new one is the live one.
   * True when `incoming` should replace the already open `existing`.
   */
  private replacesDuplicateChannel(remotePeerId: string, incoming: object, existing: object): boolean {
    const keepOpener = this.peerId < remotePeerId ? 'self' : 'remote';
    const opener = (c: object) => (this.outgoingChannels.has(c) ? 'self' : 'remote');
    if (opener(incoming) === opener(existing)) return true;
    const since = this.peerData.get(remotePeerId)?.connectedAt;
    if (since !== undefined && now() - since > PENDING_DIAL_TIMEOUT_MS) return true;
    return opener(incoming) === keepOpener;
  }

  /** A caretaker's bot reaches the network through its caretaker and nobody else. */
  private mayLinkTo(remotePeerId: string): boolean {
    const host = agentTab()?.hostPeerId;
    return !host || host === remotePeerId;
  }

  private dialPeer(remotePeerId: string, source: ConnectionSource, intent: DialIntent = 'auto'): boolean {
    if (!this.mayLinkTo(remotePeerId)) return false;
    if (!this.keptApart.allows(remotePeerId, intent)) return false;
    if (!this.peer || this.peer.destroyed) return false;
    // While signaling is reconnecting a new dial cannot be delivered.
    if (this.peer.disconnected) return false;
    if (remotePeerId === this.peerId || this.connections.has(remotePeerId) || this.isDialPending(remotePeerId)) return false;
    if (!this.markDialPending(remotePeerId)) return false;

    console.log(`[SwarmMesh] 🔗 Dialing ${remotePeerId} (${source})`);
    try {
      const conn = this.peer.connect(remotePeerId, {
        reliable: true,
        metadata: { nodeId: this.nodeId, source },
      });
      if (!conn) throw new Error('signaling unavailable');
      this.outgoingChannels.add(conn);
      this.outgoingDials.set(remotePeerId, conn);
      this.handleConnection(conn, source);
      this.watchNewDial(remotePeerId, conn);
      return true;
    } catch (err) {
      this.clearPendingDial(remotePeerId);
      console.warn(`[SwarmMesh] Failed to start dial for ${remotePeerId}:`, err);
      return false;
    }
  }

  /**
   * Connect on somebody's wish. Only the person's own (the default), or a link
   * they opened since, brings back a peer they disconnected.
   */
  connectToPeer(remotePeerId: string, intent: DialIntent = 'person'): boolean {
    remotePeerId = remotePeerId.trim();
    if (!remotePeerId) {
      this.emitAlert('Enter a peer ID to connect', 'warn');
      return false;
    }
    if (!remotePeerId.startsWith('peer-')) {
      remotePeerId = `peer-${remotePeerId}`;
    }

    if (remotePeerId === this.peerId) return false;
    if (this.blockedPeers.has(remotePeerId)) {
      this.emitAlert('That peer is blocked', 'warn');
      return false;
    }
    if (!this.keptApart.allows(remotePeerId, intent)) return false;
    // Persist intent even while signaling warms up or the connection exists.
    this.addToLibrary(remotePeerId, 'manual');

    if (!this.peer || this.peer.destroyed || this.phase !== 'online') {
      // Signaling is still opening (or re-opening): hold the dial and send it
      // the moment the node is online instead of rejecting the user's intent.
      const warmingUp = this.flags.enabled && (this.phase === 'connecting' || this.phase === 'reconnecting' || this.initInProgress);
      if (warmingUp && !this.blockedPeers.has(remotePeerId)) {
        this.queuedManualDials.set(remotePeerId, now());
        this.emitAlert(`Mesh still connecting — will dial ${remotePeerId.slice(0, 16)}… when online`, 'info');
        return true;
      }
      this.emitAlert('Start Swarm Mesh first', 'warn');
      return false;
    }

    if (this.connections.has(remotePeerId)) {
      this.emitAlert('Already connected', 'info');
      return false;
    }

    // Signaling is reconnecting in place: hold the dial until the socket returns.
    if (this.peer.disconnected) {
      this.queuedManualDials.set(remotePeerId, now());
      this.emitAlert(`Mesh reconnecting — will dial ${remotePeerId.slice(0, 16)}… when back`, 'info');
      return true;
    }

    // A dial already in flight must finish (or time out) first: repeated
    // invite/retry ticks would otherwise open stacked connections to the host.
    if (this.isDialPending(remotePeerId)) return true;

    // Manual connections clear all cooldowns for that peer
    this.peerCooldowns.delete(remotePeerId);
    this.clearHandshakeFailures(remotePeerId);

    // Mirror the working library pattern: register the peer in the library
    // BEFORE dialing so the connection is durable and retryable, then pulse
    // our own presence so the remote side's Cell Bus sees us and can
    // arbitrate/accept instead of colliding with a simultaneous dial.
    this.pulseGlobalPresence('manual-dial');
    // Trip 1: knock so the target dials back at the same time (two-way punch).
    void import('./globalCell').then(({ getGlobalCell }) => getGlobalCell().sendInviteKnock(remotePeerId)).catch(() => {});

    this.dialPeer(remotePeerId, 'manual', intent);
    this.emitAlert(`Dialing ${remotePeerId.slice(0, 16)}…`, 'info');
    return true;
  }

  /** Send manual dials that were requested while signaling was still connecting. */
  private flushQueuedManualDials(): void {
    if (this.queuedManualDials.size === 0) return;
    const queued = [...this.queuedManualDials.entries()];
    this.queuedManualDials.clear();
    const cutoff = now() - QUEUED_DIAL_TTL_MS;
    for (const [peerId, requestedAt] of queued) {
      if (requestedAt < cutoff || this.connections.has(peerId)) continue;
      console.log(`[SwarmMesh] ▶️ Sending queued manual dial to ${peerId}`);
      this.connectToPeer(peerId);
    }
  }

  /**
   * Bus-initiated dial (Global Cell arbitration).
   *
   * Unlike a manual dial this RESPECTS handshake-failure cooldowns and
   * pending-dial state: the Bus re-evaluates on every beacon arrival, so it
   * must never reset backoff or open a second connection to the same peer.
   * Manual dials remain the only path that overrides backoff (user intent).
   */
  /** Whether automatic discovery may dial (the Auto-connect switch). */
  isAutoConnectEnabled(): boolean {
    return this.toggles.autoConnect;
  }

  dialViaBus(remotePeerId: string, source: 'exchange' | 'manual' = 'exchange'): boolean {
    remotePeerId = remotePeerId.trim();
    if (!remotePeerId || remotePeerId === this.peerId) return false;
    if (this.blockedPeers.has(remotePeerId)) return false;
    // Explicit room targets are durable, unlike arbitrary Cell discovery.
    if (source === 'manual') this.addToLibrary(remotePeerId, 'manual');
    if (!this.peer || this.peer.destroyed || this.phase !== 'online') return false;
    if (this.connections.has(remotePeerId)) return false;
    if (this.isPeerCoolingDown(remotePeerId) || this.isDialPending(remotePeerId)) return false;

    const started = this.dialPeer(remotePeerId, source);
    if (started) {
      this.globalCellDialCooldowns.set(remotePeerId, now());
      this.knockOverGun(remotePeerId);
    }
    return started;
  }

  /** Remember an app-level meeting before readiness checks; never override dial policy. */
  registerPeerConnection(remotePeerId: string): boolean {
    return this.registerAndDial(remotePeerId, 0);
  }

  private registerAndDial(remotePeerId: string, reserve: number): boolean {
    remotePeerId = remotePeerId.trim();
    if (!remotePeerId || remotePeerId === this.peerId || this.blockedPeers.has(remotePeerId)) return false;
    this.addToLibrary(remotePeerId, 'library');
    if (!this.toggles.autoConnect || !this.library.get(remotePeerId)?.autoConnect) return false;
    if (this.getAutoDialBudget(reserve) === 0) return false;
    return this.dialViaBus(remotePeerId);
  }

  /**
   * A room member we cannot reach is knocking, or another member still sees
   * them: they are online now, so old failures must not hold the dial back.
   * Still one dial at a time, within the Auto-connect switch, and never for a
   * peer kept apart. A full mesh keeps a few links in reserve for these.
   */
  punchRoomPeer(remotePeerId: string): boolean {
    remotePeerId = remotePeerId.trim();
    if (!remotePeerId || this.connections.has(remotePeerId) || this.isDialPending(remotePeerId)) return false;
    this.restorePeerEligibility(remotePeerId);
    return this.registerAndDial(remotePeerId, ROOM_LINK_RESERVE);
  }

  /** Ping one open channel now. */
  pingPeer(peerId: string): void {
    const conn = this.connections.get(peerId);
    if (conn?.open) try { conn.send(JSON.stringify({ type: 'ping', from: this.peerId, ts: now() })); } catch { /* ignore */ }
  }

  /** Smoothed round trip, only if this channel answered a ping sent at or after `since`. */
  getPeerRttMs(peerId: string, since: number): number | null {
    const p = this.peerData.get(peerId);
    return p?.lastPongFor != null && p.lastPongFor >= since ? p.avgRttMs : null;
  }

  /** The person disconnected this peer: it stays off, on both sides, until they connect again. */
  disconnectPeer(remotePeerId: string): void {
    remotePeerId = remotePeerId.trim();
    if (!remotePeerId || remotePeerId === this.peerId) return;
    this.keptApart.add(remotePeerId, 'me', now());
    this.queuedManualDials.delete(remotePeerId);
    const opening = this.outgoingDials.get(remotePeerId);
    this.clearPendingDial(remotePeerId);
    if (opening && !opening.open) try { opening.close(); } catch { /* ignore */ }
    this.stallTracker.drop(remotePeerId);
    const conn = this.connections.get(remotePeerId);
    if (conn) {
      this.connections.delete(remotePeerId);
      this.peerData.delete(remotePeerId);
      this.closeApart(conn);
      this.withCrossChain((link) => link.forget(remotePeerId));
      this.emitPeers();
    }
  }

  /**
   * Close a channel to a peer the person disconnected, and say so: their side
   * redials for as long as it does not know. Older versions pause for two minutes.
   */
  private closeApart(conn: import('peerjs').DataConnection): void {
    try { conn.send(JSON.stringify({ type: 'goodbye', from: this.peerId, apart: true, ts: now() })); } catch { /* ignore */ }
    // Give it a moment to leave the channel first.
    setTimeout(() => { try { conn.close(); } catch { /* ignore */ } }, GOODBYE_FLUSH_MS);
  }

  // ═══════════════════════════════════════════════════════════════════
  // ACTIVE PEER EXCHANGE — peers share live connections for mesh growth
  // ═══════════════════════════════════════════════════════════════════

  private getActiveExchangePeers(): Array<{
    peerId: string;
    nodeId: string;
    alias: string;
    lastSeenAt: number;
    trustScore: number;
    username?: string;
    displayName?: string;
    avatarRef?: string;
    userId?: string;
    walletAddress?: string;
    namespaceId?: string;
    discriminator?: string;
  }> {
    const activeSeenAt = now();
    return Array.from(this.connections.keys())
      .filter(peerId => this.connections.get(peerId)?.open && peerId !== this.peerId && !this.blockedPeers.has(peerId))
      .map(peerId => {
        const entry = this.library.get(peerId);
        const nodeId = entry?.nodeId ?? peerId.replace(/^peer-/, '');
        return {
          peerId,
          nodeId,
          alias: entry?.alias ?? `Node ${nodeId.slice(0, 6)}`,
          lastSeenAt: activeSeenAt,
          trustScore: entry?.trustScore ?? 0.3,
          userId: entry?.userId,
          username: entry?.username,
          displayName: entry?.displayName,
          avatarRef: entry?.avatarRef,
          walletAddress: entry?.walletAddress,
          namespaceId: entry?.namespaceId,
          discriminator: entry?.discriminator,
        };
      });
  }

  /**
   * What a library exchange hands on: every live connection (`active: true`)
   * plus saved contacts seen within the share window (`active: false`, with
   * their real last-seen time). No node is a "host": whoever is the first
   * contact passes on what it knows, and the receiver passes it on again, so
   * libraries roll through the mesh until each contact ages out.
   */
  private getSharedLibraryPeers(): Array<ReturnType<StandaloneSwarmMesh['getActiveExchangePeers']>[number] & { active: boolean }> {
    const active = this.getActiveExchangePeers().map(peer => ({ ...peer, active: true }));
    const cutoff = now() - SAVED_CONTACT_SHARE_WINDOW_MS;
    const saved = Array.from(this.library.values())
      .filter(entry => entry.peerId !== this.peerId
        && !this.blockedPeers.has(entry.peerId)
        && !this.connections.get(entry.peerId)?.open
        && entry.lastSeenAt > 0
        && entry.lastSeenAt >= cutoff)
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
      .slice(0, MAX_SHARED_SAVED_CONTACTS)
      .map(entry => {
        const nodeId = entry.nodeId ?? entry.peerId.replace(/^peer-/, '');
        return {
          peerId: entry.peerId,
          nodeId,
          alias: entry.alias ?? `Node ${nodeId.slice(0, 6)}`,
          lastSeenAt: entry.lastSeenAt,
          trustScore: entry.trustScore ?? 0.3,
          userId: entry.userId,
          username: entry.username,
          displayName: entry.displayName,
          avatarRef: entry.avatarRef,
          walletAddress: entry.walletAddress,
          namespaceId: entry.namespaceId,
          discriminator: entry.discriminator,
          active: false,
        };
      });
    return [...active, ...saved];
  }

  private sendLibraryExchange(conn: import('peerjs').DataConnection): void {
    if (!this.toggles.libraryExchange || !conn.open) return;
    const localTrust = this.getLocalTrustScore();
    const shareable = this.getSharedLibraryPeers();
    try {
     conn.send(JSON.stringify({
        type: 'library-exchange',
        peers: shareable,
        from: this.peerId,
        networkGenesis: getNetworkGenesisTimestamp(),
        senderTrustScore: localTrust,
      }));
      this.librarySentConnections.add(conn);
    } catch { /* ignore */ }
  }

  private handleLibraryExchange(fromPeerId: string, msg: Record<string, unknown>): void {
    for (const _step of this.handleLibraryExchangeSteps(fromPeerId, msg)) { /* compatibility for direct callers */ }
  }

  private *handleLibraryExchangeSteps(fromPeerId: string, msg: Record<string, unknown>): Generator<void, void, unknown> {
    if (!this.toggles.libraryExchange || fromPeerId === this.peerId || this.blockedPeers.has(fromPeerId)) return;
    const remote = msg.peers as Array<{ peerId: string; active?: boolean; userId?: string; nodeId?: string; alias?: string; lastSeenAt?: number; trustScore?: number; username?: string; displayName?: string; avatarRef?: string; walletAddress?: string; namespaceId?: string; discriminator?: string }> | undefined;
    if (!Array.isArray(remote)) return;

    // A real data edge is durable even when the sender shares an empty library.
    const senderConnection = this.connections.get(fromPeerId);
    if (senderConnection?.open && !this.library.has(fromPeerId)) this.addToLibrary(fromPeerId, 'library');

    // ── Adopt older network genesis from peer (rebirth, not new brain) ──
    const peerGenesis = msg.networkGenesis as number | undefined;
    if (peerGenesis && typeof peerGenesis === 'number') {
      adoptOlderGenesis(peerGenesis);
    }

    // Update lastSeenAt for the sender — they are clearly online
    const senderEntry = this.library.get(fromPeerId);
    if (senderEntry) {
      senderEntry.lastSeenAt = now();
      // Update sender's trust score if provided
      const senderTrust = msg.senderTrustScore as number | undefined;
      if (typeof senderTrust === 'number' && senderTrust >= 0 && senderTrust <= 1) {
        senderEntry.trustScore = senderTrust;
      }
      this.restorePeerEligibility(fromPeerId);
      this.saveLibrary();
    }

    const currentTime = now();
    let added = 0;
    let refreshed = 0;
    let metadataChanged = false;
    const dialCandidates = new Map<string, { peerId: string; lastSeenAt: number; trustScore: number }>();

    for (const rp of remote) {
      yield;
      if (rp && typeof rp.peerId === 'string' && this.blockedPeers.has(rp.peerId) && typeof rp.userId === 'string' && rp.userId) {
        // Gossip names the account a blocked node posts as: stop carrying it too.
        const learned = recordBlockedNode(rp.peerId, [rp.userId]);
        if (learned.length) { void stopSupportingNodeContent(rp.peerId, learned); this.dropBlockedAuthorContent(); }
      }
      if (!rp || typeof rp.peerId !== 'string' || !rp.peerId || rp.peerId === this.peerId || this.blockedPeers.has(rp.peerId)) continue;

      // Live connections of the sender count as seen now. Relayed saved
      // contacts keep their own last-seen time (never in the future), so a
      // relay cannot keep a gone user alive past the share window.
      const relayedActive = rp.active !== false;
      const relayedSeenAt = typeof rp.lastSeenAt === 'number' && Number.isFinite(rp.lastSeenAt)
        ? Math.min(rp.lastSeenAt, currentTime) : 0;
      if (!relayedActive && (relayedSeenAt <= 0 || currentTime - relayedSeenAt > SAVED_CONTACT_SHARE_WINDOW_MS)) continue;
      const activeLastSeen = relayedActive ? currentTime : relayedSeenAt;
      const nextNodeId = rp.nodeId ?? rp.peerId.replace(/^peer-/, '');
      const nextAlias = rp.alias ?? `Node ${nextNodeId.slice(0, 6)}`;
      const nextTrust = typeof rp.trustScore === 'number' ? rp.trustScore : undefined;

      // Update lastSeenAt for peers we're currently connected to
      if (this.connections.has(rp.peerId)) {
        const existing = this.library.get(rp.peerId);
        if (existing) {
          existing.lastSeenAt = currentTime; // connected to us: live now
          if (nextTrust !== undefined) existing.trustScore = nextTrust;
        }
        this.restorePeerEligibility(rp.peerId);
        continue;
      }

      // A relayed saved contact is an older observation than what we may
      // already know: it may only fill gaps, never roll back identity or
      // provenance learned from a newer sighting.
      let hintIsNewer = true;
      const existing = this.library.get(rp.peerId);
      if (existing) {
        const prevLastSeen = existing.lastSeenAt;
        hintIsNewer = relayedActive || relayedSeenAt > prevLastSeen;
        existing.nodeId = nextNodeId;
        if (hintIsNewer && typeof rp.alias === 'string' && rp.alias.trim() && !rp.alias.startsWith('Node ')) {
          if (existing.alias !== rp.alias) metadataChanged = true;
          existing.alias = rp.alias;
        }
        existing.lastSeenAt = Math.max(existing.lastSeenAt, activeLastSeen);
        if (hintIsNewer && nextTrust !== undefined) existing.trustScore = nextTrust;
        // Saved 'library' friends keep their reconnect window when gossip
        // repeats them; only a live sighting reclassifies the entry.
        if (relayedActive && existing.source !== 'manual') existing.source = 'exchange';
        if (existing.lastSeenAt > prevLastSeen) refreshed++;
      } else {
        this.library.set(rp.peerId, {
          peerId: rp.peerId,
          nodeId: nextNodeId,
          alias: nextAlias,
          addedAt: currentTime,
          lastSeenAt: activeLastSeen,
          autoConnect: true,
          source: 'exchange',
          trustScore: nextTrust,
        });
        added++;
      }

      // Relayed identity enriches disconnected contacts only; a connected
      // peer's own profile-exchange remains authoritative. Older packets
      // without profile fields must not erase previously learned identity.
      const entry = this.library.get(rp.peerId);
      if (entry) {
        for (const key of ['userId', 'username', 'displayName', 'avatarRef'] as const) {
          const value = rp[key];
          if (!hintIsNewer && entry[key]) continue;
          if (typeof value === 'string' && value.trim() && entry[key] !== value) {
            if (key === 'userId') this.clearNamespaceAnchor(entry);
            entry[key] = value;
            metadataChanged = true;
          }
        }
        // Relayed namespace coordinates are never copied: only a well-formed
        // wallet anchor is taken, and the #discriminator is derived locally.
        if (entry.userId && (hintIsNewer || !entry.walletAddress) && isPublicWalletAddress(rp.walletAddress)
          && entry.walletAddress?.toLowerCase() !== rp.walletAddress.toLowerCase()) {
          this.clearNamespaceAnchor(entry);
          entry.walletAddress = rp.walletAddress;
          metadataChanged = true;
          this.deriveNamespaceAnchor(rp.peerId, entry.userId, rp.walletAddress);
        }
        const label = entry.displayName || entry.username;
        if (label && entry.source !== 'manual' && entry.alias !== label) {
          entry.alias = label;
          metadataChanged = true;
        }
      }

      // Only peers live right now are dialed; saved contacts are remembered
      // and reached later through the normal reconnect and discovery paths.
      if (relayedActive && !this.isPeerCoolingDown(rp.peerId)) {
        this.restorePeerEligibility(rp.peerId);
        dialCandidates.set(rp.peerId, {
          peerId: rp.peerId,
          lastSeenAt: activeLastSeen,
          trustScore: nextTrust ?? this.library.get(rp.peerId)?.trustScore ?? 0.3,
        });
      }
    }

    if (added > 0 || refreshed > 0 || metadataChanged) {
      this.saveLibrary();
      console.log(`[SwarmMesh] 📚 Active-peer exchange from ${fromPeerId}: added=${added}, refreshed=${refreshed}`);

      // Rebroadcast our active peer view so other connected peers can expand too
      // Liveness refreshes alone must not circulate snapshots forever in triangles.
      if (added > 0 || metadataChanged) {
        this.rebroadcastLibrary(fromPeerId);
      }
    }

    if (dialCandidates.size > 0) {
      const preferred = Array.from(dialCandidates.keys());
      this.expandOnlineMesh('library-exchange', preferred);
      this.scheduleMeshExpansion('library-exchange-followup', preferred, 2_000);
      this.scheduleMeshExpansion('library-exchange-followup', preferred, 5_000);
    }
    // Reciprocate once per actual channel, including an empty guest library.
    // Mark only successful sends; a replacement channel gets a fresh handshake.
    if (senderConnection?.open && !this.librarySentConnections.has(senderConnection)) {
      this.sendLibraryExchange(senderConnection);
    }
  }

  /**
   * Rebroadcast our full library to all connected peers except the excluded one.
   * This is the key mechanism for triangle gossip: when A connects to C,
   * A rebroadcasts to B so B discovers C and dials them.
   */
  private rebroadcastLibrary(excludePeerId?: string): void {
    if (!this.toggles.libraryExchange) return;
    const shareable = this.getSharedLibraryPeers();

    if (shareable.length === 0) return;

    const payload = JSON.stringify({ type: 'library-exchange', peers: shareable, from: this.peerId, networkGenesis: getNetworkGenesisTimestamp() });
    let sent = 0;
    for (const [peerId, conn] of this.connections) {
      if (peerId === excludePeerId || !conn.open) continue;
      try {
        conn.send(payload);
        this.librarySentConnections.add(conn);
        sent++;
      } catch { /* ignore */ }
    }
    if (sent > 0) {
      console.log(`[SwarmMesh] 📡 Rebroadcast library (${shareable.length} peers) to ${sent} connection(s), excluding ${excludePeerId?.slice(0, 16) ?? 'none'}`);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // CONTENT SERVING
  // ═══════════════════════════════════════════════════════════════════

  addContent(item: Omit<ContentItem, 'hash'>): void {
    const hash = `${item.id}-${item.timestamp}`;
    const full: ContentItem = { ...item, hash };
    this.contentStore.set(item.id, full);
    this.broadcastInternal({ type: 'content-push', items: [full] });
    for (const h of this.contentHandlers) { try { h(full); } catch { /* ignore */ } }
    this.emitContentChange();
  }

  getContent(): ContentItem[] {
    return Array.from(this.contentStore.values());
  }

  broadcastNewPost(post: Record<string, unknown>): void {
    if (this.phase !== 'online') return;
    const id = post.id as string;
    if (!id) return;
    if (isCellScoped(post)) return; // private-cell content stays in its cell
    // Private-project content goes only to that project's proven members.
    if (isPrivateProjectContent(post)) { void this.sendPrivateProjectContent('post', post); return; }

    // Always update the content store with the latest version
    const item: ContentItem = {
      id,
      type: 'post',
      data: post,
      author: (post.author as string) ?? 'unknown',
      timestamp: post.createdAt ? new Date(post.createdAt as string).getTime() : Date.now(),
      hash: `${id}-${Date.now()}`,
    };
    this.contentStore.set(id, item);
    this.emitContentChange();

    this.broadcastInternal({ type: 'content-push', items: [item] });
    console.log(`[SwarmMesh] 📤 Broadcast post ${id} to ${this.connections.size} peer(s)`);

    // If post has manifest IDs, also broadcast the file data
    const manifestIds = post.manifestIds as string[] | undefined;
    if (Array.isArray(manifestIds) && manifestIds.length > 0) {
      void this.broadcastFileDataForPost(manifestIds);
    }
  }

  /**
   * Broadcast a project upsert to all connected peers.
   * Public projects ride the same content-push pipeline as posts.
   */
  broadcastProject(project: Record<string, unknown>): void {
    const id = project.id as string;
    if (!id) return;
    const settings = project.settings as { visibility?: string } | undefined;
    if ((settings?.visibility ?? 'public') === 'private') return;

    const meta = project.meta as { updatedAt?: string; createdAt?: string } | undefined;
    const ts = Date.parse(String(meta?.updatedAt ?? meta?.createdAt ?? '')) || Date.now();
    const item: ContentItem = {
      id: `project:${id}`,
      type: 'project',
      data: project,
      author: (project.owner as string) ?? 'unknown',
      timestamp: ts,
      hash: `project:${id}-${ts}`,
    };
    this.contentStore.set(item.id, item);
    this.emitContentChange();

    if (this.phase !== 'online' || this.connections.size === 0) {
      console.log(`[SwarmMesh] 📦 Queued project ${id} (no peers, will sync on connect)`);
      return;
    }
    this.broadcastInternal({ type: 'content-push', items: [item] });
    console.log(`[SwarmMesh] 📤 Broadcast project ${id} to ${this.connections.size} peer(s)`);
  }

  /**
   * Hand a private project to the owner's and invited guests' peers only,
   * this member's own other devices among them.
   * Private projects never enter the content store, so they are never
   * re-gossiped to the wider mesh, and they go only to peers that proved
   * their user id on this connection (`private-project-challenge`/`-proof`).
   * A peer who is offline now gets the current copy when they next prove
   * who they are (`sendPrivateProjectsToPeer`, `privateProjectLedger.ts`).
   */
  sendPrivateProject(project: Record<string, unknown>, extraRecipients: string[] = [], newMembers: string[] = []): void {
    const id = project.id as string;
    if (!id) return;
    const recipients = new Set<string>([
      ...projectMembers(project),
      ...(typeof project.owner === 'string' ? [project.owner] : []),
      ...extraRecipients,
    ]);
    const selfId = this.getLocalProfile().userId;
    // Told apart from the farewell to its guests: a deletion goes to own devices as such.
    if (selfId && projectsDeleted(selfId).includes(id)) recipients.delete(selfId);
    if (recipients.size === 0) return;
    let sent = 0;
    for (const [peerId, conn] of this.connections) {
      const userId = this.provenUserId(peerId);
      if (!userId || !recipients.has(userId) || !conn.open) continue;
      try {
        conn.send(this.privateProjectMessage(project, userId));
        sent++;
        // A just-invited guest also gets what was already written in the project.
        if (newMembers.includes(userId) && isOnProject(project, userId)) void this.sendPrivateProjectBacklog(conn, id);
      } catch { /* peer dropped; they get it on next connect */ }
    }
    if (sent > 0) console.log(`[SwarmMesh] 🔒 Sent private project ${id} to ${sent} member peer(s)`);
  }

  /** A private project for `userId`; our own other device is also told who was let in or out, and when. */
  private privateProjectMessage(project: Record<string, unknown>, userId: string): string {
    return JSON.stringify({ type: 'private-project', project, ...this.privateProjectNotes(project, userId), from: this.peerId });
  }

  private privateProjectNotes(project: Record<string, unknown>, userId: string): Record<string, unknown> {
    const selfId = this.getLocalProfile().userId;
    if (!selfId || selfId !== userId) return {};
    const id = project.id as string;
    return project.owner === selfId ? { revoked: revokedFrom(selfId, id) } : { joinedAt: projectJoinedAt(selfId, id) };
  }

  /** User id this peer proved on its current connection, or undefined. */
  provenUserId(peerId: string): string | undefined {
    const proven = this.privateProjectProven.get(peerId);
    if (!proven) return undefined;
    if (this.connections.get(peerId) !== proven.conn) {
      this.privateProjectProven.delete(peerId);
      return undefined;
    }
    return proven.userId;
  }

  /** Ask a peer to prove the user id it announced before any private project moves. */
  private challengePrivateProjectPeer(peerId: string, claimedUserId: string): void {
    const conn = this.connections.get(peerId);
    if (!conn?.open) return;
    if (this.provenUserId(peerId) === claimedUserId) return;
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    this.privateProjectChallenges.set(peerId, { nonce, claimedUserId, expiresAt: Date.now() + PRIVATE_PROJECT_PROOF_TTL_MS, conn });
    try { conn.send(JSON.stringify({ type: 'private-project-challenge', nonce, from: this.peerId })); } catch { /* ignore */ }
  }

  private async answerPrivateProjectChallenge(fromPeerId: string, msg: Record<string, unknown>): Promise<void> {
    const nonce = typeof msg.nonce === 'string' ? msg.nonce : '';
    if (!/^[0-9a-f]{32}$/.test(nonce) || !this.peerId) return;
    const selfId = this.getLocalProfile().userId;
    if (!selfId) return;
    try {
      const { getSynapseSigner } = await import('./synapseSigner');
      const signer = await getSynapseSigner();
      if (!signer) return;
      const signature = await signer.sign(privateProjectProofPayload(fromPeerId, this.peerId, nonce));
      const conn = this.connections.get(fromPeerId);
      if (!conn?.open) return;
      conn.send(JSON.stringify({
        type: 'private-project-proof',
        nonce,
        publicKey: signer.publicKey,
        signature: privateProjectToBase64(signature),
        from: this.peerId,
      }));
    } catch (err) {
      console.warn('[SwarmMesh] private project proof failed', err);
    }
  }

  private async checkPrivateProjectProof(fromPeerId: string, msg: Record<string, unknown>): Promise<void> {
    const pending = this.privateProjectChallenges.get(fromPeerId);
    if (!pending || pending.nonce !== msg.nonce || Date.now() > pending.expiresAt) return;
    this.privateProjectChallenges.delete(fromPeerId);
    if (!this.peerId || this.connections.get(fromPeerId) !== pending.conn) return;
    const ok = await verifyPrivateProjectProof({
      claimedUserId: pending.claimedUserId,
      publicKey: typeof msg.publicKey === 'string' ? msg.publicKey : '',
      signature: typeof msg.signature === 'string' ? msg.signature : '',
      payload: privateProjectProofPayload(this.peerId, fromPeerId, pending.nonce),
    });
    if (!ok || this.connections.get(fromPeerId) !== pending.conn) return;
    this.privateProjectProven.set(fromPeerId, { userId: pending.claimedUserId, conn: pending.conn });
    const held = this.privateProjectInbox.get(fromPeerId) ?? [];
    this.privateProjectInbox.delete(fromPeerId);
    for (const queued of held) {
      if (queued.type === 'private-project-content') await this.handlePrivateProjectContent(fromPeerId, queued);
      else if (queued.type === 'private-project-deleted') await this.handleDeletedPrivateProjects(fromPeerId, queued);
      else await this.handlePrivateProject(fromPeerId, queued);
    }
    await this.sendPrivateProjectsToPeer(fromPeerId, pending.claimedUserId);
  }

  /**
   * A peer just proved who they are: give them the private projects they
   * belong to, the current copy of any we removed them from, and the copy
   * without us of any we left (when they own it). Another device of our own
   * gets all of ours, those we left, and word of those we deleted.
   */
  private async sendPrivateProjectsToPeer(peerId: string, userId: string): Promise<void> {
    try {
      const selfId = this.getLocalProfile().userId;
      if (!selfId) return;
      const ownDevice = selfId === userId;
      const { getAll } = await import('../store');
      const projects = (await getAll('projects')) as Array<Record<string, unknown>>;
      const revoked = new Set(projectsRevokedFor(selfId, userId));
      const left = new Set(projectsLeft(selfId));
      const conn = this.connections.get(peerId);
      if (!conn?.open || this.provenUserId(peerId) !== userId) return;
      if (ownDevice) {
        this.sendDeletedPrivateProjects();
        // Taken out by their owner: nothing is kept of those but when. Of those
        // we left ourselves a copy without us is kept, to tell the owner with.
        const kept = new Set(projects.map((p) => p.id));
        this.tellOwnDevicesLeft([...left].filter((id) => !kept.has(id)));
        this.tellOwnDevicesLeft([...left].filter((id) => kept.has(id)), true);
      }
      for (const project of projects) {
        if (!isPrivateProjectRecord(project) || typeof project.id !== 'string') continue;
        const share =
          (ownDevice && left.has(project.id)) ||
          (isOnProject(project, selfId) && isOnProject(project, userId)) ||
          (project.owner === selfId && revoked.has(project.id)) ||
          (project.owner === userId && left.has(project.id));
        if (!share) continue;
        try { conn.send(this.privateProjectMessage(project, userId)); } catch { return; }
        if (isOnProject(project, selfId) && isOnProject(project, userId)) await this.sendPrivateProjectBacklog(conn, project.id);
      }
      // Deleted while they were away: nothing is left of it here but that they were on it.
      if (!ownDevice) for (const id of projectsDeleted(selfId)) if (revoked.has(id)) this.sayProjectGone(id, [userId]);
    } catch (err) {
      console.warn('[SwarmMesh] sendPrivateProjectsToPeer failed', err);
    }
  }

  /** Stands for this member's other device when its messages came in a sealed parcel. Never sent, so no peer can claim it. */
  private readonly parcelSender = `parcel:${crypto.randomUUID()}`;

  private parcelOwner: string | null = null;

  private privateProjectSender(peerId: string): string | undefined {
    if (peerId !== this.parcelSender) return this.provenUserId(peerId);
    // Someone else signed in while it was being taken in: it isn't theirs.
    return this.parcelOwner && this.parcelOwner === this.getLocalProfile().userId ? this.parcelOwner : undefined;
  }

  /** What this device would tell another of this member's devices about private projects (`account/accountParcels.ts`). */
  async privateProjectState(): Promise<Record<string, unknown>[]> {
    const selfId = this.getLocalProfile().userId;
    if (!selfId) return [];
    const { getAll } = await import('../store');
    const projects = ((await getAll('projects')) as Array<Record<string, unknown>>).filter((p) => isPrivateProjectRecord(p) && typeof p.id === 'string');
    const left = new Set(projectsLeft(selfId));
    const kept = new Set(projects.map((p) => p.id as string));
    const ids = projectsDeleted(selfId);
    const leftMessage = (which: string[], byChoice: boolean) => ({
      type: 'private-project-deleted', ids: [], left: Object.fromEntries(which.map((id) => [id, projectLeftAt(selfId, id)])), byChoice,
    });
    const messages: Record<string, unknown>[] = [
      { type: 'private-project-deleted', ids, revoked: Object.fromEntries(ids.map((id) => [id, revokedFrom(selfId, id)])) },
      leftMessage([...left].filter((id) => !kept.has(id)), false),
      leftMessage([...left].filter((id) => kept.has(id)), true),
    ];
    for (const project of projects) {
      const id = project.id as string;
      const on = isOnProject(project, selfId);
      if (!on && !left.has(id)) continue;
      messages.push({ type: 'private-project', project, ...this.privateProjectNotes(project, selfId) });
      if (on) messages.push(...await this.privateProjectContent(id));
    }
    return messages;
  }

  /** Take in what another of this member's devices sealed with `privateProjectState`. */
  takePrivateProjectState(userId: string, messages: unknown): Promise<void> {
    return new Promise((resolve) => this.queuePrivateProjectWork(async () => {
      try {
        this.parcelOwner = userId;
        for (const msg of (Array.isArray(messages) ? messages : []) as Record<string, unknown>[]) {
          if (!this.privateProjectSender(this.parcelSender)) return;
          if (msg?.type === 'private-project') await this.handlePrivateProject(this.parcelSender, msg);
          else if (msg?.type === 'private-project-deleted') await this.handleDeletedPrivateProjects(this.parcelSender, msg);
          else if (msg?.type === 'private-project-content') await this.handlePrivateProjectContent(this.parcelSender, msg);
        }
      } finally { resolve(); }
    }));
  }

  private async handlePrivateProject(fromPeerId: string, msg: Record<string, unknown>): Promise<void> {
    const project = msg.project as Record<string, unknown> | undefined;
    if (!project || typeof project.id !== 'string') return;
    const senderId = this.privateProjectSender(fromPeerId);
    if (!senderId) {
      // Their proof may still be on its way: hold a few until it lands.
      const held = this.privateProjectInbox.get(fromPeerId) ?? [];
      if (held.length < 50) held.push(msg);
      this.privateProjectInbox.set(fromPeerId, held);
      return;
    }
    const selfId = this.getLocalProfile().userId;
    if (!selfId) return;
    const { get } = await import('../store');
    const existing = (await get('projects', project.id)) as Record<string, unknown> | undefined;
    const decision = decideIncomingPrivateProject({
      incoming: project,
      existing,
      senderId,
      selfId,
      leftAt: projectLeftAt(selfId, project.id),
      joinedAt: typeof msg.joinedAt === 'number' ? msg.joinedAt : null,
      deleted: projectsDeleted(selfId).includes(project.id),
    });
    if (decision.action === 'ignore') return;
    if (decision.action === 'delete') {
      // So another of our own devices, still holding a copy from before, can't bring it back.
      noteProjectLeft(selfId, project.id, projectUpdatedAt(project) || Date.now());
      await this.deleteProjectFromDB(project.id);
      await this.deletePrivateProjectContent(project.id);
      this.tellOwnDevicesLeft([project.id]);
      return;
    }
    /** Guests this device only now hears were removed. */
    const removed: string[] = [];
    if (decision.clearLeft) clearProjectLeft(selfId, project.id);
    await this.writeProjectToDB(project);
    if (senderId === project.owner && senderId !== selfId && isOnProject(project, selfId)) {
      noteProjectJoined(selfId, project.id, projectUpdatedAt(project));
    }
    if (senderId === selfId) {
      // What was done on the other device is remembered here too, so this one
      // can tell a guest who was away.
      const stored = (await get('projects', project.id)) as Record<string, unknown> | undefined;
      const before = projectMembers(existing);
      const after = projectMembers(stored);
      if (project.owner === selfId) {
        for (const guest of before) if (!after.includes(guest)) noteGuestRevoked(selfId, project.id, guest);
        // Removed before this device had the project, or while it was away.
        const revoked = msg.revoked && typeof msg.revoked === 'object' ? Object.entries(msg.revoked as Record<string, unknown>).slice(0, 1_000) : [];
        const known = revokedFrom(selfId, project.id);
        for (const [guest, at] of revoked) {
          if (typeof at !== 'number' || after.includes(guest) || at <= (known[guest] ?? 0)) continue;
          noteGuestRevoked(selfId, project.id, guest, at);
          removed.push(guest);
        }
        for (const guest of after) if (!before.includes(guest)) clearGuestRevoked(selfId, project.id, guest);
      } else if (existing && !isOnProject(stored, selfId)) {
        noteProjectLeft(selfId, project.id, projectUpdatedAt(stored) || Date.now());
      } else if (typeof msg.joinedAt === 'number' && isOnProject(stored, selfId)) {
        noteProjectJoined(selfId, project.id, msg.joinedAt);
      }
    }
    // Not everyone is linked to everyone. What another of our own devices did
    // goes on to the members here, and what a member did to our own devices.
    // As it was settled here, which may join something of both copies.
    const settled = withoutOwnNotes((await get('projects', project.id)) as Record<string, unknown> ?? project);
    const news = isLaterCopy('project', settled, existing);
    if (senderId === selfId && (news || removed.length > 0)) {
      const [before, now] = [projectMembers(existing), projectMembers(settled)];
      this.sendPrivateProject(settled, [...removed, ...before.filter((m) => !now.includes(m))], now.filter((m) => !before.includes(m)));
    } else if (decision.redistribute) {
      // A guest left our project: pass the new member list to everyone else.
      this.sendPrivateProject(settled);
    } else if (news) {
      this.sendPrivateProjectToOwnDevices(settled);
    }
  }

  private sendPrivateProjectToOwnDevices(project: Record<string, unknown>): void {
    const selfId = this.getLocalProfile().userId;
    for (const [peerId, conn] of this.connections) {
      if (!selfId || this.provenUserId(peerId) !== selfId || !conn.open) continue;
      try { conn.send(this.privateProjectMessage(project, selfId)); } catch { /* sent on next connect */ }
    }
  }

  /** Tell this member's own other devices when they were let out of these projects. */
  private tellOwnDevicesLeft(projectIds: string[], byChoice = false): void {
    const selfId = this.getLocalProfile().userId;
    if (!selfId || projectIds.length === 0) return;
    const left = Object.fromEntries(projectIds.map((id) => [id, projectLeftAt(selfId, id)]));
    for (const [peerId, conn] of this.connections) {
      if (this.provenUserId(peerId) !== selfId || !conn.open) continue;
      try { conn.send(JSON.stringify({ type: 'private-project-deleted', ids: [], left, byChoice, from: this.peerId })); } catch { /* told on next connect */ }
    }
  }

  /** A last copy of a project we deleted, without its guests, so their devices drop it. */
  private sayProjectGone(id: string, guests: string[]): void {
    const owner = this.getLocalProfile().userId;
    if (!owner || guests.length === 0) return;
    this.sendPrivateProject({ id, owner, members: [owner], settings: { visibility: 'private' }, meta: { updatedAt: new Date().toISOString() } }, guests);
  }

  /** Tell this member's own other devices which private projects they deleted, and who is to hear of it. */
  sendDeletedPrivateProjects(): void {
    const selfId = this.getLocalProfile().userId;
    const ids = selfId ? projectsDeleted(selfId) : [];
    if (!selfId || ids.length === 0) return;
    const revoked = Object.fromEntries(ids.map((id) => [id, revokedFrom(selfId, id)]));
    for (const [peerId, conn] of this.connections) {
      if (this.provenUserId(peerId) !== selfId || !conn.open) continue;
      try { conn.send(JSON.stringify({ type: 'private-project-deleted', ids, revoked, from: this.peerId })); } catch { /* told on next connect */ }
    }
  }

  private async handleDeletedPrivateProjects(fromPeerId: string, msg: Record<string, unknown>): Promise<void> {
    const senderId = this.privateProjectSender(fromPeerId);
    if (!senderId) {
      const held = this.privateProjectInbox.get(fromPeerId) ?? [];
      if (held.length < 50) held.push(msg);
      this.privateProjectInbox.set(fromPeerId, held);
      return;
    }
    const selfId = this.getLocalProfile().userId;
    if (!selfId || senderId !== selfId || !Array.isArray(msg.ids)) return;
    const known = new Set(projectsDeleted(selfId));
    const news = { deleted: false, left: [] as string[] };
    const { get } = await import('../store');
    const revoked = (msg.revoked && typeof msg.revoked === 'object' ? msg.revoked : {}) as Record<string, unknown>;
    for (const id of msg.ids.slice(0, 1_000)) {
      if (typeof id !== 'string' || !id) continue;
      const project = (await get('projects', id)) as Record<string, unknown> | undefined;
      if (project && project.owner !== selfId) continue;
      if (!known.has(id)) {
        noteProjectDeleted(selfId, id);
        news.deleted = true;
      }
      // Its guests may only ever meet this device.
      const guests = new Map(projectMembers(project).filter((member) => member !== selfId).map((member) => [member, Date.now()]));
      for (const [guest, at] of Object.entries(revoked[id] ?? {}).slice(0, 1_000)) if (typeof at === 'number') guests.set(guest, at);
      const noted = revokedFrom(selfId, id);
      const unheard = [...guests].filter(([guest, at]) => at > (noted[guest] ?? 0));
      for (const [guest, at] of unheard) noteGuestRevoked(selfId, id, guest, at);
      if (unheard.length > 0) news.deleted = true;
      this.sayProjectGone(id, unheard.map(([guest]) => guest));
      if (!project) continue;
      await this.deleteProjectFromDB(id);
      await this.deletePrivateProjectContent(id);
    }
    const left = msg.left && typeof msg.left === 'object' ? Object.entries(msg.left as Record<string, unknown>).slice(0, 1_000) : [];
    for (const [id, at] of left) {
      if (typeof at !== 'number' || (projectLeftAt(selfId, id) ?? 0) >= at) continue;
      const project = (await get('projects', id)) as Record<string, unknown> | undefined;
      // Our own, or the owner has let us in again since.
      if (project?.owner === selfId || (projectJoinedAt(selfId, id) ?? 0) > at) continue;
      noteProjectLeft(selfId, id, at);
      news.left.push(id);
      if (!project) continue;
      if (msg.byChoice === true) {
        const updatedAt = new Date(Math.max(at, projectUpdatedAt(project) + 1)).toISOString();
        const without = { ...project, members: projectMembers(project).filter((m) => m !== selfId), meta: { ...(project.meta as object), updatedAt } };
        await this.writeProjectToDB(without);
        // Its owner may be linked only to this device.
        this.sendPrivateProject(without);
        continue;
      }
      await this.deleteProjectFromDB(id);
      await this.deletePrivateProjectContent(id);
    }
    // On to own devices the sender may not be linked to; what they know already goes no further.
    if (news.deleted) this.sendDeletedPrivateProjects();
    this.tellOwnDevicesLeft(news.left, msg.byChoice === true);
  }

  /**
   * Hand a post or comment written in a private project to that project's
   * proven members only. Never touches the content store.
   */
  async sendPrivateProjectContent(kind: 'post' | 'comment', data: Record<string, unknown>, to: (userId: string) => boolean = () => true): Promise<void> {
    const projectId = privateProjectOf(data);
    if (!projectId) return;
    try {
      const { get } = await import('../store');
      const project = (await get('projects', projectId)) as Record<string, unknown> | undefined;
      if (!project || !isPrivateProjectRecord(project)) return;
      let sent = 0;
      for (const [peerId, conn] of this.connections) {
        const userId = this.provenUserId(peerId);
        if (!userId || !isOnProject(project, userId) || !to(userId) || !conn.open) continue;
        try {
          conn.send(JSON.stringify({ type: 'private-project-content', kind, data, from: this.peerId }));
          sent++;
        } catch { /* they get it from the backlog on next connect */ }
      }
      if (sent > 0) console.log(`[SwarmMesh] 🔒 Sent private ${kind} to ${sent} member peer(s)`);
    } catch (err) {
      console.warn('[SwarmMesh] sendPrivateProjectContent failed', err);
    }
  }

  /** Every post and comment of a private project, for a member who just proved who they are. */
  private async sendPrivateProjectBacklog(conn: import('peerjs').DataConnection, projectId: string): Promise<void> {
    for (const message of await this.privateProjectContent(projectId)) {
      if (!conn.open) return;
      try { conn.send(JSON.stringify({ ...message, from: this.peerId })); } catch { return; }
    }
  }

  private async privateProjectContent(projectId: string): Promise<Record<string, unknown>[]> {
    const { getAll } = await import('../store');
    // Stop Support holds here too: this device never relays a post it opted out of.
    const posts = ((await getAll('posts')) as Array<Record<string, unknown>>)
      .filter((p) => privateProjectOf(p) === projectId && !isPostUnsupported(String(p.id)));
    const comments = ((await getAll('comments')) as Array<Record<string, unknown>>)
      .filter((c) => privateProjectOf(c) === projectId && !isPostUnsupported(String(c.postId)));
    return [
      ...posts.map((data) => ({ type: 'private-project-content', kind: 'post', data })),
      ...comments.map((data) => ({ type: 'private-project-content', kind: 'comment', data })),
    ];
  }

  private async handlePrivateProjectContent(fromPeerId: string, msg: Record<string, unknown>): Promise<void> {
    const data = msg.data as Record<string, unknown> | undefined;
    const kind = msg.kind;
    if (!data || typeof data.id !== 'string' || (kind !== 'post' && kind !== 'comment')) return;
    const projectId = privateProjectOf(data);
    if (!projectId) return;
    const senderId = this.privateProjectSender(fromPeerId);
    if (!senderId) {
      const held = this.privateProjectInbox.get(fromPeerId) ?? [];
      if (held.length < 200) held.push(msg);
      this.privateProjectInbox.set(fromPeerId, held);
      return;
    }
    const selfId = this.getLocalProfile().userId;
    if (!selfId) return;
    const { get } = await import('../store');
    const project = (await get('projects', projectId)) as Record<string, unknown> | undefined;
    // Only take it in when we and the sender are both on our copy of the project.
    if (!project || !isPrivateProjectRecord(project) || !isOnProject(project, selfId) || !isOnProject(project, senderId)) return;
    const store = kind === 'post' ? 'posts' : 'comments';
    const before = (await get(store, data.id)) as Record<string, unknown> | undefined;
    if (kind === 'post') {
      if (data.projectId !== projectId) return;
      if (isAuthorBlocked(typeof data.author === 'string' ? data.author : undefined)) return;
      await this.writePostToDB(data, fromPeerId);
    } else {
      await this.writeCommentToDB(data);
    }
    // Passed on as the project itself is (`handlePrivateProject`).
    const held = (await get(store, data.id)) as Record<string, unknown> | undefined;
    if (held && isLaterCopy(kind, held, before)) await this.sendPrivateProjectContent(kind, withoutOwnNotes(held), (userId) => senderId === selfId || userId === selfId);
  }

  /** True unless `item` belongs to a private project the peer hasn't proven membership of. */
  private async mayReceivePrivateProjectItem(peerId: string, item: unknown): Promise<boolean> {
    const projectId = privateProjectOf(item);
    if (!projectId) return true;
    const userId = this.provenUserId(peerId);
    if (!userId) return false;
    const { get } = await import('../store');
    const project = (await get('projects', projectId)) as Record<string, unknown> | undefined;
    return !!project && isOnProject(project, userId);
  }

  /** A removed guest's device drops the project's posts and comments with it. */
  private async deletePrivateProjectContent(projectId: string): Promise<void> {
    try {
      const { getAll, remove } = await import('../store');
      for (const store of ['posts', 'comments'] as const) {
        const items = (await getAll(store)) as Array<Record<string, unknown>>;
        for (const item of items) {
          if (privateProjectOf(item) === projectId && typeof item.id === 'string') await remove(store, item.id);
        }
      }
      window.dispatchEvent(new Event('p2p-posts-updated'));
      window.dispatchEvent(new Event('p2p-comments-updated'));
    } catch (err) {
      console.warn('[SwarmMesh] deletePrivateProjectContent failed', err);
    }
  }

  /**
   * Carry a private project's room signals (chat, presence, calls) to its
   * proven members only. Registered with the signaling bridge's gate.
   */
  private installPrivateRoomTransport(): void {
    setPrivateRoomTransport({
      broadcast: (roomId, payload) => {
        const selfId = this.getLocalProfile().userId;
        for (const [peerId, conn] of this.connections) {
          const userId = this.provenUserId(peerId);
          if (!userId || userId === selfId || !isPrivateRoomMember(roomId, userId) || !conn.open) continue;
          try { conn.send(JSON.stringify({ type: 'private-room-signal', roomId, payload, from: this.peerId })); } catch { /* dropped */ }
        }
      },
      sendTo: (roomId, peerId, payload) => {
        const userId = this.provenUserId(peerId);
        const conn = this.connections.get(peerId);
        if (!userId || !conn?.open || !isPrivateRoomMember(roomId, userId)) return false;
        try {
          conn.send(JSON.stringify({ type: 'private-room-signal', roomId, payload, from: this.peerId }));
          return true;
        } catch {
          return false;
        }
      },
    });
  }

  private handlePrivateRoomSignal(fromPeerId: string, msg: Record<string, unknown>): void {
    const roomId = typeof msg.roomId === 'string' ? msg.roomId : '';
    const payload = msg.payload as { roomId?: unknown } | undefined;
    if (!roomId || !payload || payload.roomId !== roomId || !projectIdForRoom(roomId)) return;
    // Both ends must be on the project, and the sender must have proven who they are.
    const senderId = this.provenUserId(fromPeerId);
    if (!senderId || !isPrivateRoomMember(roomId, senderId) || !isPrivateRoomMember(roomId, this.getLocalProfile().userId)) return;
    deliverPrivateRoomSignal(fromPeerId, payload);
  }

  private async deleteProjectFromDB(id: string): Promise<void> {
    try {
      const db = await this.openDB();
      if (!db.objectStoreNames.contains('projects')) { db.close(); return; }
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').delete(id);
      forgetPrivateProjectRoom(id);
      await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); tx.onabort = () => resolve(); });
      db.close();
      window.dispatchEvent(new Event('p2p-projects-updated'));
    } catch (err) {
      console.warn('[SwarmMesh] Project DB delete error:', err);
    }
  }

  /**
   * Pre-load every locally-stored public project into the content store so
   * the standard content-inventory exchange picks them up on each new peer
   * connection. Idempotent — call after start and after project mutations.
   */
  async hydrateProjectsIntoContentStore(): Promise<void> {
    try {
      const { getAll } = await import('../store');
      const projects = (await getAll('projects')) as Array<Record<string, unknown>>;
      syncPrivateProjectRooms(projects);
      let added = 0;
      for (const project of projects) {
        const id = project.id as string;
        if (!id) continue;
        const settings = project.settings as { visibility?: string } | undefined;
        if ((settings?.visibility ?? 'public') === 'private') continue;
        const meta = project.meta as { updatedAt?: string; createdAt?: string } | undefined;
        const ts = Date.parse(String(meta?.updatedAt ?? meta?.createdAt ?? '')) || Date.now();
        const key = `project:${id}`;
        const existing = this.contentStore.get(key);
        if (existing && existing.timestamp >= ts) continue;
        this.contentStore.set(key, {
          id: key,
          type: 'project',
          data: project,
          author: (project.owner as string) ?? 'unknown',
          timestamp: ts,
          hash: `${key}-${ts}`,
        });
        added++;
      }
      if (added > 0) {
        console.log(`[SwarmMesh] 🌱 Hydrated ${added} local project(s) into content store`);
        this.emitContentChange();
      }
    } catch (err) {
      console.warn('[SwarmMesh] hydrateProjectsIntoContentStore failed', err);
    }
  }

  /**
   * Broadcast a comment through the mesh so all peers save it to their local IndexedDB.
   */
  broadcastComment(comment: Record<string, unknown>): void {
    if (this.phase !== 'online') return;
    const id = comment.id as string;
    if (!id) return;
    if (isPrivateProjectContent(comment)) { void this.sendPrivateProjectContent('comment', comment); return; }

    const item: ContentItem = {
      id,
      type: 'comment',
      data: comment,
      author: (comment.author as string) ?? 'unknown',
      timestamp: comment.createdAt ? new Date(comment.createdAt as string).getTime() : Date.now(),
      hash: `${id}-${Date.now()}`,
    };
    this.contentStore.set(id, item);
    this.broadcastInternal({ type: 'content-push', items: [item] });
    console.log(`[SwarmMesh] 💬 Broadcast comment ${id} to ${this.connections.size} peer(s)`);
  }

  // ═══════════════════════════════════════════════════════════════════
  // MENTION ALERTS — relay @mention notifications via swarm
  // ═══════════════════════════════════════════════════════════════════

  private mentionAlertBuffer: Array<{
    targetUserId: string;
    postId: string;
    triggeredBy: string;
    triggeredByName: string;
    content: string;
    ts: number;
  }> = [];

  broadcastMentionAlert(alert: {
    targetUserId: string;
    postId: string;
    triggeredBy: string;
    triggeredByName: string;
    content: string;
  }): void {
    if (this.phase !== 'online') return;
    const payload = { type: 'mention-alert' as const, ...alert, ts: now(), from: this.peerId };
    this.broadcastInternal(payload);
    // Buffer for offline peers (max 50)
    this.mentionAlertBuffer.push({ ...alert, ts: now() });
    if (this.mentionAlertBuffer.length > 50) this.mentionAlertBuffer.shift();
    console.log(`[SwarmMesh] 📢 Broadcast mention-alert for @${alert.targetUserId.slice(0, 12)}`);
  }

  private handleMentionAlert(_from: string, msg: Record<string, unknown>): void {
    const targetUserId = msg.targetUserId as string;
    if (!targetUserId) return;

    // Check if this mention is for us
    const localNodeId = this.nodeId;
    const localPeerId = this.peerId;
    const localUserId = this.getLocalProfile().userId;
    if (targetUserId !== localNodeId && targetUserId !== localPeerId && targetUserId !== localUserId) {
      // Not for us — relay to other peers (gossip)
      return;
    }

    // Create a local notification
    try {
      import('@/lib/notifications').then(({ createNotification }) => {
        createNotification({
          userId: targetUserId,
          type: 'mention',
          triggeredBy: (msg.triggeredBy as string) || 'unknown',
          triggeredByName: (msg.triggeredByName as string) || 'Someone',
          postId: (msg.postId as string) || undefined,
          content: (msg.content as string) || 'mentioned you',
        });
      }).catch(() => { /* ignore */ });
    } catch { /* ignore */ }
    console.log(`[SwarmMesh] 📬 Received mention-alert — creating notification`);
  }

  // ═══════════════════════════════════════════════════════════════════
  // STOP SUPPORT — posts this node sovereignly opted out of
  // (src/lib/content/unsupportedPostsStore.ts owns the list)
  // ═══════════════════════════════════════════════════════════════════

  private unsupportedKnown = new Set<string>();

  private watchUnsupportedPosts(): void {
    this.unsupportedKnown = new Set(listUnsupportedPosts().map((e) => e.postId));
    subscribeUnsupportedPosts(() => this.syncUnsupportedPosts());
    void hydrateUnsupportedPosts();
  }

  /** Apply Stop Support / Resume Support to the live mesh state. */
  private syncUnsupportedPosts(): void {
    const current = listUnsupportedPosts();
    const now = new Set(current.map((e) => e.postId));
    let changed = false;
    for (const entry of current) {
      // Deregister from the local seed pool and drop the relay copy.
      for (const manifestId of entry.manifestIds) {
        this.fileSeeders.get(manifestId)?.delete(this.peerId);
        this.clearAssetRetry(manifestId);
      }
      if (this.contentStore.delete(entry.postId)) changed = true;
    }
    for (const postId of this.unsupportedKnown) {
      if (!now.has(postId)) void this.restoreSupportedPost(postId);
    }
    this.unsupportedKnown = now;
    if (changed) this.emitContentChange();
  }

  /** Resume Support: serve the post again and re-register its media. */
  private async restoreSupportedPost(postId: string): Promise<void> {
    try {
      const { get } = await import('../store');
      const post = await get<Record<string, unknown>>('posts', postId);
      if (!post || isPostUnsupported(postId)) return;
      const createdAt = typeof post.createdAt === 'string' ? post.createdAt : undefined;
      this.contentStore.set(postId, {
        id: postId,
        type: 'post',
        data: post,
        author: typeof post.author === 'string' ? post.author : 'unknown',
        timestamp: createdAt ? new Date(createdAt).getTime() : Date.now(),
        hash: `${postId}-${createdAt ?? Date.now()}`,
      });
      this.emitContentChange();
      const manifestIds = Array.isArray(post.manifestIds)
        ? post.manifestIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
      for (const manifestId of manifestIds) {
        const { complete } = await this.ensureManifestAndChunks(manifestId);
        if (complete) this.announceSeeding(manifestId);
      }
    } catch (err) {
      console.warn('[SwarmMesh] Resume support failed for', postId, err);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // CONTENT LIFECYCLE — signed tombstones, author presence, fadeout
  // (src/lib/p2p/contentLifecycle.ts owns the rules; this is transport)
  // ═══════════════════════════════════════════════════════════════════

  private lifecycle: typeof import('./contentLifecycle') | null = null;
  private lifecycleAttach: Promise<typeof import('./contentLifecycle') | null> | null = null;

  private attachContentLifecycle(): Promise<typeof import('./contentLifecycle') | null> {
    if (!this.lifecycleAttach) {
      this.lifecycleAttach = import('./contentLifecycle')
        .then(async (lc) => {
          await lc.ensureLifecycleLoaded();
          lc.registerTombstoneTransport((tombstones, excludePeerId) => {
            const payload = JSON.stringify({ type: 'content-tombstone', tombstones, from: this.peerId });
            let reached = 0;
            for (const [peerId, conn] of this.connections) {
              if (peerId === excludePeerId || !conn.open) continue;
              try { conn.send(payload); reached++; } catch { /* ignore */ }
            }
            return reached;
          });
          lc.onContentPurged((ids) => {
            let n = 0;
            for (const id of ids) if (this.contentStore.delete(id)) n++;
            if (n > 0) this.emitContentChange();
          });
          this.lifecycle = lc;
          return lc;
        })
        .catch((err) => {
          console.warn('[SwarmMesh] Content lifecycle unavailable:', err);
          this.lifecycleAttach = null;
          return null;
        });
    }
    return this.lifecycleAttach;
  }

  private sendLifecycleState(conn: import('peerjs').DataConnection): void {
    const lc = this.lifecycle;
    if (!lc) return;
    try {
      const hints = lc.getPresenceHints();
      if (Object.keys(hints).length > 0) {
        conn.send(JSON.stringify({ type: 'author-presence', hints, from: this.peerId }));
      }
      const tombstones = lc.getActiveTombstones();
      if (tombstones.length > 0) {
        conn.send(JSON.stringify({ type: 'content-tombstone', tombstones, from: this.peerId }));
      }
    } catch { /* ignore */ }
    // Deletions made while the identity key was locked go out once it can sign.
    void lc.flushPendingTombstones().catch(() => { /* retried on the next connect or sweep */ });
  }

  private sendContentInventory(conn: import('peerjs').DataConnection): void {
    const mesh = this;
    function* inventory(): Generator<void, void, unknown> {
      let ids: string[] = [];
      for (const id of mesh.contentStore.keys()) {
        ids.push(id);
        if (ids.length >= CONTENT_PUSH_BATCH) {
          try { conn.send(JSON.stringify({ type: 'content-inventory', ids, from: mesh.peerId })); } catch { return; }
          ids = [];
        }
        yield;
      }
      if (ids.length) try { conn.send(JSON.stringify({ type: 'content-inventory', ids, from: mesh.peerId })); } catch { /* ignore */ }
    }
    void runCooperatively(inventory(), () => mesh.connections.get(conn.peer) === conn && conn.open).catch(() => {});
  }

  // ═══════════════════════════════════════════════════════════════════
  // MESSAGE HANDLING
  // ═══════════════════════════════════════════════════════════════════

  private handleMessage(from: string, raw: unknown): void {
    try {
      const parsedFrom = performance.now();
      const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!data || typeof data !== 'object') return;
      const msg = data as { type?: string; [key: string]: unknown };
      if (msg.type === 'chunk-response') this.pieceParseMs = performance.now() - parsedFrom;

      // Feed every peer message into the shared neural engine. The module is
      // resolved once and then called synchronously — this runs for every
      // presence / movement / relay packet, so no per-message promise. Its
      // field nudge is queued (fieldInjectQueue), not applied inline.
      {
        const kind = msg.type === 'ping' || msg.type === 'pong' ? 'ping' as const
          : msg.type === 'content-push' ? 'sync' as const
          : msg.type === networkScoped('blockchain-tx') || msg.type === networkScoped('mining-ack') ? 'chunk' as const
          : 'gossip' as const;
        withSharedNeuralEngine((engine) => engine.onInteraction(from, { kind, success: true }));
      }

      if (typeof msg.type === 'string' && msg.type.startsWith('channel:')) {
        this.handleChannelMessage(from, msg.type, msg.payload);
        return;
      }

      switch (msg.type) {
        case 'content-inventory': void runCooperatively(this.handleInventorySteps(from, msg)).catch(() => {}); break;
        case 'content-request':
          if (msg.priority === true) this.handlePriorityRequest(from, msg);
          else this.handleRequest(from, msg);
          break;
        case 'content-push':
          // A priority reply holds a few posts someone is waiting on: take it
          // in now rather than behind a joining peer's whole sync backlog.
          if (msg.priority === true) { for (const _step of this.handlePushSteps(from, msg)) { /* run now */ } }
          else void runCooperatively(this.handlePushSteps(from, msg)).catch(() => {});
          break;
        case 'file-manifest': void this.handleFileManifest(from, msg); break;
        case 'manifest-request': void this.handleManifestRequest(from, msg); break;
        case 'manifest-response': this.resolveAssetRequest(msg); break;
        case 'chunk-request': void this.handleChunkRequest(from, msg); break;
        case 'chunk-response': this.resolveAssetRequest(msg); break;
        case 'file-data': void this.handleFileData(msg); break;
        case 'seeding-available': this.handleSeedingAvailable(from, msg); break;
        case 'library-exchange': void runCooperatively(this.handleLibraryExchangeSteps(from, msg)).catch(() => {}); break;
        case 'profile-exchange': this.handleProfileExchange(from, msg); break;
        // Private-project messages run in arrival order, so a project lands before its posts.
        case 'private-project': this.queuePrivateProjectWork(() => this.handlePrivateProject(from, msg)); break;
        case 'private-project-deleted': this.queuePrivateProjectWork(() => this.handleDeletedPrivateProjects(from, msg)); break;
        case 'private-project-content': this.queuePrivateProjectWork(() => this.handlePrivateProjectContent(from, msg)); break;
        case 'private-room-signal': this.handlePrivateRoomSignal(from, msg); break;
        case 'private-project-challenge': void this.answerPrivateProjectChallenge(from, msg); break;
        case 'private-project-proof': this.queuePrivateProjectWork(() => this.checkPrivateProjectProof(from, msg)); break;
        case 'heartbeat': this.handleHeartbeat(from); this.introduceNeighbours(from, msg.links); this.handleNeighbourLinks(from, msg.links); break;
        case 'goodbye': this.handlePeerGoodbye(from, msg.apart === true); break;
        case 'mesh-knock': this.handleMeshKnock(from, msg.peerId); break;
        case 'heartbeat-ack': this.handleHeartbeatAck(from); break;
        case 'ping': this.handlePing(from, msg); break;
        case 'pong': this.handlePong(from, msg); break;
        case networkScoped('blockchain-tx'): this.handleMiningBroadcast(from, msg); break;
        case networkScoped('mining-ack'): this.handleMiningAck(from, msg); break;
        case 'block-vote': this.handleBlockVote(from, msg); break;
        case 'neural-state-digest': this.handleNeuralDigest(from, msg); break;
        // Named for this chain, so another chain's history never reaches our ledger.
        case networkScoped('chain-sync-request'): this.handleChainSyncRequest(from, msg); break;
        case networkScoped('chain-sync-response'): this.handleChainSyncResponse(from, msg); break;
        case networkScoped('chain-block'): this.handleChainBlock(from, msg); break;
        case networkScoped('chain-endorse'): this.handleChainEndorse(from, msg); break;
        case networkScoped('market-sync-request'): void this.handleMarketSyncRequest(from); break;
        case networkScoped('market-sync-response'): void this.handleMarketSyncResponse(from, msg); break;
        // One name on every chain: SWARM and another chain agree where they met. No ledger reads it.
        case 'cross-chain': this.withCrossChain((link) => link.receive(from, msg)); break;
        case 'mention-alert': this.handleMentionAlert(from, msg); break;
        case 'content-tombstone':
          void this.attachContentLifecycle()
            .then((lc) => lc?.receiveTombstones(msg.tombstones, from))
            .catch(() => { /* invalid tombstones are dropped */ });
          break;
        case 'author-presence': this.lifecycle?.receivePresenceHints(msg.hints); break;
        case 'app-release': getAppVersionWatch().notePeerRelease(msg); break;
        default: break;
      }
    } catch (e) {
      console.warn('[SwarmMesh] Parse error from', from, e);
    }
  }

  private handleInventory(from: string, msg: Record<string, unknown>): void {
    for (const _step of this.handleInventorySteps(from, msg)) { /* compatibility for direct callers */ }
  }

  private *handleInventorySteps(from: string, msg: Record<string, unknown>): Generator<void, void, unknown> {
    const ids = msg.ids as string[] | undefined;
    if (!Array.isArray(ids)) return;
    const needed: string[] = [];
    for (const id of ids) {
      if (typeof id === 'string' && !this.contentStore.has(id) && !isPostUnsupported(id)) needed.push(id);
      if (needed.length >= CONTENT_PUSH_BATCH) {
        const conn = this.connections.get(from);
        if (conn?.open) try { conn.send(JSON.stringify({ type: 'content-request', ids: needed.splice(0), from: this.peerId })); } catch { return; }
      }
      yield;
    }
    if (!needed.length) return;
    const conn = this.connections.get(from);
    if (conn) try { conn.send(JSON.stringify({ type: 'content-request', ids: needed, from: this.peerId })); } catch { /* ignore */ }
  }

  private handleRequest(from: string, msg: Record<string, unknown>): void {
    void runCooperatively(this.handleRequestSteps(from, msg)).catch(() => {});
  }

  private *handleRequestSteps(from: string, msg: Record<string, unknown>): Generator<void, void, unknown> {
    const ids = msg.ids as string[] | undefined;
    if (!Array.isArray(ids)) return;
    const conn = this.connections.get(from);
    if (!conn) return;
    const live = (id: string) => this.servableItem(id);
    const wanted: string[] = [];
    for (const id of ids) { if (live(id)) wanted.push(id); yield; }
    if (!wanted.length) return;
    // A new peer asks for everything we hold. One message with every post
    // meant serializing and chunking megabytes in a single task, which froze
    // this page as they joined; send it in small batches, one task each.
    // Receivers handle each content-push on its own, so older peers are fine.
    // Each batch is read when it goes out, so a post deleted or no longer
    // supported in the meantime is not sent.
    const batches: string[][] = [];
    for (let i = 0; i < wanted.length; i += CONTENT_PUSH_BATCH) { batches.push(wanted.slice(i, i + CONTENT_PUSH_BATCH)); yield; }
    this.sendPaced(from, conn, batches.map((batch) => () => {
      const items = batch.map(live).filter((i): i is ContentItem => !!i);
      return items.length ? { type: 'content-push', items, from: this.peerId } : null;
    }));
  }

  /** Drop posts and comments that just went private from the public content store. */
  forgetPublicContent(ids: string[]): void {
    let changed = false;
    for (const id of ids) if (this.contentStore.delete(id)) changed = true;
    if (changed) this.emitContentChange();
  }

  /** A held item we may hand out: not unsupported here, author not blocked. */
  private servableItem(id: string): ContentItem | undefined {
    const i = this.contentStore.get(id);
    return i && !(i.type === 'post' && isPostUnsupported(i.id)) && !isAuthorBlocked(itemAuthor(i)) && !isCellScoped(i.data) && !isPrivateProjectContent(i.data) ? i : undefined;
  }

  /**
   * A targeted ask for a few ids (a share-link guest waiting on one post).
   * Answered straight away on the channel instead of through the paced queue,
   * where it would wait behind a joining peer's full content and chain sync,
   * and behind timer throttling when this tab is in the background.
   */
  private handlePriorityRequest(from: string, msg: Record<string, unknown>): void {
    const ids = msg.ids as unknown;
    if (!Array.isArray(ids)) return;
    const conn = this.connections.get(from);
    if (!conn?.open) return;
    const items = ids
      .slice(0, PRIORITY_REQUEST_MAX_IDS)
      .filter((id): id is string => typeof id === 'string')
      .map((id) => this.servableItem(id))
      .filter((i): i is ContentItem => !!i);
    if (!items.length) return;
    try {
      conn.send(JSON.stringify({ type: 'content-push', items, from: this.peerId, priority: true }));
      const p = this.peerData.get(from);
      if (p) p.messagesSent++;
    } catch { /* channel closing */ }
  }

  /** Per peer: replies waiting to go out, one message per task. */
  private pacedQueues = new Map<string, { conn: import('peerjs').DataConnection; messages: Array<() => unknown> }>();

  /**
   * Send messages to one peer, one per task, so a large reply never holds the
   * main thread for long. Replies to the same peer queue behind each other, so
   * each one still arrives as an unbroken run of messages (chain-sync pages
   * are reassembled per peer). Stops if the channel closes or is replaced.
   * A message builder that returns null is skipped.
   */
  private sendPaced(peerId: string, conn: import('peerjs').DataConnection, messages: Array<() => unknown>): void {
    if (!messages.length) return;
    const queued = this.pacedQueues.get(peerId);
    if (queued && queued.conn === conn) { queued.messages.push(...messages); return; }
    const queue = { conn, messages: [...messages] };
    this.pacedQueues.set(peerId, queue);
    const mesh = this;
    function* send(): Generator<unknown, void, unknown> {
      while (queue.messages.length) {
        while (mesh.getBufferedAmount(peerId) > PACED_BUFFER_LIMIT) yield;
        const build = queue.messages.shift();
        if (!build) return;
        const packet = build();
        if (packet !== null) {
          const msg = typeof packet === 'string' ? packet : yield* stringifySteps(packet);
          // Recheck after serialization, which spans multiple browser turns.
          if (mesh.connections.get(peerId) !== conn || !conn.open) return;
          conn.send(msg);
          const p = mesh.peerData.get(peerId);
          if (p) p.messagesSent++;
        }
        yield;
      }
    }
    void runCooperatively(send(), () => this.pacedQueues.get(peerId) === queue && this.connections.get(peerId) === conn && conn.open)
      .catch(() => { /* channel closed */ })
      .finally(() => { if (this.pacedQueues.get(peerId) === queue) this.pacedQueues.delete(peerId); });
  }

  private handlePush(fromPeerId: string, msg: Record<string, unknown>): void {
    for (const _step of this.handlePushSteps(fromPeerId, msg)) { /* compatibility for direct callers */ }
  }

  private *handlePushSteps(fromPeerId: string, msg: Record<string, unknown>): Generator<void, void, unknown> {
    const items = msg.items as ContentItem[] | undefined;
    if (!Array.isArray(items)) return;
    let n = 0;
    const refused: Array<{ id?: string; author?: string }> = [];
    for (const item of items) {
      yield;
      if (!item.id || !isItemOwnData(item)) continue;
      // Stop Support: this node neither stores nor relays the post.
      if (item.type === 'post' && isPostUnsupported(item.id)) continue;
      // Blocked node: none of its content is taken in, from anyone.
      if (isAuthorBlocked(itemAuthor(item))) continue;
      // Private-project content never travels the public pipeline.
      if (isPrivateProjectContent(item.data)) continue;
      // Anti-resurrection: never take back deleted content; tell the sender why.
      const lc = this.lifecycle;
      if (lc && (item.type === 'post' || item.type === 'comment')) {
        const data = (item.data ?? {}) as { id?: unknown; author?: unknown };
        const author = typeof data.author === 'string' ? data.author : item.author;
        const postId = item.type === 'post' ? (typeof data.id === 'string' ? data.id : item.id) : undefined;
        if (lc.isPostTombstoned(postId, author)) {
          refused.push({ id: postId, author });
          continue;
        }
      }
      const existing = this.contentStore.get(item.id);
      const incomingTimestamp = typeof item.timestamp === 'number' ? item.timestamp : now();
      const shouldReplace =
        !existing ||
        incomingTimestamp >= existing.timestamp ||
        item.hash !== existing.hash;

      if (!shouldReplace) continue;

      this.contentStore.set(item.id, {
        ...item,
        timestamp: incomingTimestamp,
      });
      n++;
      if (item.type === 'post' && item.data) this.writePostToDB(item.data as Record<string, unknown>, fromPeerId);
      if (item.type === 'comment' && item.data) this.writeCommentToDB(item.data as Record<string, unknown>);
      if (item.type === 'project' && item.data) void this.writeProjectToDB(item.data as Record<string, unknown>);
      for (const h of this.contentHandlers) { try { h(item); } catch { /* ignore */ } }
    }
    if (refused.length > 0 && this.lifecycle) {
      const tombstones = this.lifecycle.tombstonesFor(refused);
      const conn = this.connections.get(fromPeerId);
      if (conn && tombstones.length > 0) {
        try { conn.send(JSON.stringify({ type: 'content-tombstone', tombstones, from: this.peerId })); } catch { /* ignore */ }
      }
    }
    if (n > 0) {
      console.log(`[SwarmMesh] 📦 ${n} new/updated item(s), total: ${this.contentStore.size}`);
      this.emitContentChange();
    }
  }

  private handleChannelMessage(from: string, type: string, payload: unknown): void {
    const channel = type.replace('channel:', '');
    if (!channel) return;
    const handlers = this.channelHandlers.get(channel);
    if (!handlers || handlers.size === 0) return;
    for (const handler of handlers) {
      try {
        handler(from, payload);
      } catch (error) {
        console.warn(`[SwarmMesh] Channel handler error (${channel}):`, error);
      }
    }
  }

  private handleHeartbeat(from: string): void {
    const conn = this.connections.get(from);
    if (conn) try { conn.send(JSON.stringify({ type: 'heartbeat-ack', from: this.peerId, ts: now() })); } catch { /* ignore */ }
  }

  private handleHeartbeatAck(from: string): void {
    const p = this.peerData.get(from);
    if (p) p.lastActivity = now();
    this.miningStats.heartbeatsReceived++;
    this.saveMiningStats();
  }

  private handlePing(from: string, msg: Record<string, unknown>): void {
    const conn = this.connections.get(from);
    if (conn) try { conn.send(JSON.stringify({ type: 'pong', from: this.peerId, echoTs: msg.ts, peerNow: networkNow() })); } catch { /* ignore */ }
  }

  private handlePong(from: string, msg: Record<string, unknown>): void {
    const echoTs = msg.echoTs as number | undefined;
    if (typeof echoTs !== 'number') return;
    const receivedAt = now();
    const rtt = receivedAt - echoTs;
    // Cadence Clock: newer peers also send their clock; older ones don't.
    if (typeof msg.peerNow === 'number') recordPeerClockSample(from, echoTs, msg.peerNow, receivedAt);
    const p = this.peerData.get(from);
    if (p) {
      if (echoTs <= receivedAt) p.lastPongFor = Math.max(p.lastPongFor ?? 0, echoTs);
      p.lastRttMs = rtt;
      p.avgRttMs = p.avgRttMs != null ? Math.round(p.avgRttMs * 0.7 + rtt * 0.3) : rtt;
      p.lastActivity = now();
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // MINING AS MOTION — mining broadcasts strengthen the mesh
  // ═══════════════════════════════════════════════════════════════════

  /**
   * Handle an incoming mining broadcast from a peer.
   * Treats it as a confirmed liveness signal, performs passive PEX
   * via the librarySnapshot, and sends a mining-ack for RTT measurement.
   */
  private handleMiningBroadcast(from: string, msg: Record<string, unknown>): void {
    const meta = msg.meta as Record<string, unknown> | undefined;
    const blockHeight = meta?.blockHeight ?? '?';
    const peerCount = meta?.peerCount ?? '?';

    // Per-block receive logs are noisy at scale — keep silent unless debugging.
    void blockHeight; void peerCount;

    // ── Stage: Liveness update ──
    const p = this.peerData.get(from);
    if (p) {
      p.lastActivity = now();
      p.lastMinedBlock = now();
    }

    // ── Stage: Track block relay ──
    this.miningStats.blocksRelayed++;

    // ── Stage: Passive PEX ──
    if (meta && Array.isArray(meta.librarySnapshot)) {
      let discovered = 0;
      let refreshed = 0;
      let dialed = 0;
      const activeSeenAt = now();

      const preferredPeerIds: string[] = [];

      for (const snapshotPeerId of meta.librarySnapshot) {
        if (typeof snapshotPeerId !== 'string') continue;
        if (snapshotPeerId === this.peerId || this.blockedPeers.has(snapshotPeerId)) continue;

        if (this.connections.has(snapshotPeerId)) {
          const existing = this.library.get(snapshotPeerId);
          if (existing) {
            existing.lastSeenAt = activeSeenAt;
            if (existing.source !== 'manual') existing.source = 'exchange';
          }
          this.restorePeerEligibility(snapshotPeerId);
          continue;
        }

        const existing = this.library.get(snapshotPeerId);
        if (existing) {
          const prevLastSeen = existing.lastSeenAt;
          existing.lastSeenAt = Math.max(existing.lastSeenAt, activeSeenAt);
          if (existing.source !== 'manual') existing.source = 'exchange';
          if (existing.lastSeenAt > prevLastSeen) refreshed++;
        } else {
          this.library.set(snapshotPeerId, {
            peerId: snapshotPeerId,
            nodeId: snapshotPeerId.replace(/^peer-/, ''),
            alias: `Node ${snapshotPeerId.slice(5, 11)}`,
            addedAt: activeSeenAt,
            lastSeenAt: activeSeenAt,
            autoConnect: true,
            source: 'exchange',
          });
          discovered++;
        }

        this.restorePeerEligibility(snapshotPeerId);

        if (!this.isPeerCoolingDown(snapshotPeerId) && this.isFreshEnoughToDial(snapshotPeerId)) {
          preferredPeerIds.push(snapshotPeerId);
          if (this.dialPeer(snapshotPeerId, 'exchange')) {
            dialed++;
          }
        }
      }

      this.miningStats.peersDiscovered += discovered;
      if (discovered > 0 || refreshed > 0) {
        this.saveLibrary();
      }
      // Only log PEX when something actually changed — silent steady-state.
      if (discovered > 0 || dialed > 0) {
        console.log(
          `[SwarmMesh][Mining] 🔗 PEX from block — discovered=${discovered}, refreshed=${refreshed}, dialed=${dialed}`
        );
      }
      if (preferredPeerIds.length > 0) {
        this.scheduleMeshExpansion('mining-pex-followup', preferredPeerIds, 2_000);
        this.scheduleMeshExpansion('mining-pex-followup', preferredPeerIds, 5_000);
      }
    }
    this.saveMiningStats();

    // ── Stage: Send mining-ack ──
    const conn = this.connections.get(from);
    if (conn) {
      try {
        conn.send(JSON.stringify({
          type: networkScoped('mining-ack'),
          from: this.peerId,
          blockHeight: this.miningStats.blocksMinedTotal,
          peerCount: this.connections.size,
          echoMinedAt: msg.minedAt,
          ts: now(),
        }));
      } catch (e) {
        console.warn(`[SwarmMesh][Mining] ❌ ACK FAILED to ${from.slice(0, 16)}…`, e);
      }

      // ── Stage: Send block-vote for CREATOR consensus ──
      const pendingBlockId = msg.pendingBlockId as string | undefined;
      const minerBlockHeight = msg.minerBlockHeight as number | undefined;
      if (pendingBlockId && typeof minerBlockHeight === 'number') {
        // Unsigned votes no longer confirm anything: agreement is a signed
        // endorsement of the actual chain block (see endorseChainBlock).
        const agree = false;
        try {
          conn.send(JSON.stringify({
            type: 'block-vote',
            from: this.peerId,
            pendingBlockId,
            minerBlockHeight,
            agree,
            voterBlockHeight: this.miningStats.blockHeight,
            voterConfirmed: this.miningStats.confirmedBlocks,
            ts: now(),
          }));
        } catch {
          console.warn(`[SwarmMesh][Mining] ❌ VOTE FAILED to ${from.slice(0, 16)}…`);
        }
      }
    }
  }

  /** Legacy unsigned block-vote: ignored (kept so older peers' messages are recognised). */
  private handleBlockVote(_from: string, _msg: Record<string, unknown>): void {
    // Unsigned block-votes (from older app versions) no longer confirm a round.
    // Rounds are confirmed only by signed endorsements: see handleChainEndorse.
  }

  /**
   * Handle a mining-ack response. Calculates RTT from the echoed
   * minedAt timestamp to measure connection quality.
   */
  private handleMiningAck(from: string, msg: Record<string, unknown>): void {
    this.miningStats.acksReceived++;
    this.saveMiningStats();
    const echoMinedAt = msg.echoMinedAt as number | undefined;
    const p = this.peerData.get(from);
    if (p) {
      p.lastActivity = now();
      if (typeof echoMinedAt === 'number') {
        const rtt = now() - echoMinedAt;
        p.miningRtt = rtt;
        p.lastRttMs = rtt;
        p.avgRttMs = p.avgRttMs != null ? Math.round(p.avgRttMs * 0.7 + rtt * 0.3) : rtt;
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // NEURAL STATE DIGEST — collective memory exchange
  // ═══════════════════════════════════════════════════════════════════

  private sendNeuralDigest(conn: import('peerjs').DataConnection): void {
    try {
      import('./sharedNeuralEngine').then(({ getSharedNeuralEngine }) => {
        const engine = getSharedNeuralEngine();
        const digest = engine.exportDigest();
        void stringifyCooperatively({ type: 'neural-state-digest', digest, from: this.peerId }, () => this.connections.get(conn.peer) === conn && conn.open).then(json => { if (json !== undefined && conn.open) conn.send(json); }).catch(() => {});
        console.log(`[SwarmMesh] 🧠 Sent neural digest (${digest.neurons.length} neurons, vocab=${Object.keys(digest.vocab ?? {}).length})`);
      }).catch(() => { /* ignore */ });
    } catch { /* ignore */ }
  }

  private handleNeuralDigest(_from: string, msg: Record<string, unknown>): void {
    const digest = msg.digest as Record<string, unknown> | undefined;
    if (!digest) return;
    try {
      import('./sharedNeuralEngine').then(({ getSharedNeuralEngine }) => {
        const engine = getSharedNeuralEngine();
        return runCooperatively(engine.importDigestSteps(digest as unknown as import('./neuralStateEngine').NeuralStateDigest))
          .then(() => engine.persistWhenIdle());
      }).catch(() => { /* invalid digest */ });
    } catch { /* ignore */ }
  }

  // ═══════════════════════════════════════════════════════════════════
  // BLOCKCHAIN CHAIN SYNC — full chain exchange across peers
  // ═══════════════════════════════════════════════════════════════════

  private handleChainSyncRequest(from: string, msg: Record<string, unknown> = {}): void {
    try {
      import('../blockchain/chain').then(({ getSwarmChain }) => {
        const chain = getSwarmChain();
        const blocks = chain.getChain();
        const conn = this.connections.get(from);
        if (!conn) return;
        const since = msg.since as ChainMark | null | undefined;
        // Older peers don't send `since` and don't understand pages: they
        // compare one response's length with their own chain, so give them
        // the whole chain in a single message, as before.
        const legacy = !('since' in msg);
        if (this.chainSending.has(conn)) return;
        const pages = planCatchup(blocks, since, legacy ? Infinity : undefined);
        // One page per task: a joiner with no chain mark gets the whole chain,
        // and serializing it all at once stalled this page.
        // Serialized in one go: a page is small, and walking it field by field
        // took over a second each, minutes for the whole chain.
        this.chainSending.add(conn);
        this.sendPaced(from, conn, pages.map((page) => () => {
          if (page.page === page.pages - 1) this.chainSending.delete(conn);
          return JSON.stringify({
            type: networkScoped('chain-sync-response'),
            // `chain` keeps its name so older peers still read the blocks.
            chain: page.blocks,
            fromIndex: page.fromIndex,
            totalLength: page.totalLength,
            tip: page.tip,
            page: page.page,
            pages: page.pages,
            full: page.full,
            from: this.peerId,
          });
        }));
        const sent = blocks.length - (pages[0]?.fromIndex ?? 0);
        console.log(
          `[SwarmMesh] ⛓️ Sent ${sent} of ${blocks.length} blocks to ${from.slice(0, 16)}… ` +
          `(${pages[0]?.full ? 'full chain' : `from #${pages[0]?.fromIndex}`}, ${pages.length} page(s))`,
        );
      }).catch(() => { /* ignore */ });
    } catch { /* ignore */ }
  }

  /**
   * Ask a peer for the blocks we lack. One request per peer at a time: every
   * new block used to ask again, and each answer was the whole chain. A
   * transfer cut short by a lost connection carries on from its last block,
   * from whichever peer we ask next. `full` asks for everything.
   */
  private async requestChain(peerId: string, full = false): Promise<void> {
    const conn = this.connections.get(peerId);
    if (!conn) return;
    const open = this.chainSyncAsked.get(peerId);
    if (open && open.conn === conn && (this.chainSyncWork.has(peerId) || now() - open.heardAt < CHAIN_SYNC_STALL_MS) && !full) {
      open.again = true;
      return;
    }
    const asked = { conn, heardAt: now(), total: 0, again: false, resume: null as ChainSyncPart | null };
    this.chainSyncAsked.set(peerId, asked);
    let since: ChainMark | null = null;
    if (!full) {
      const { getSwarmChain } = await import('../blockchain/chain');
      const chain = getSwarmChain();
      await chain.whenReady();
      const local = chain.getChain();
      asked.resume = this.takeUnfinishedSync(local.length);
      const last = asked.resume?.blocks[asked.resume.blocks.length - 1] as ChainMark | undefined;
      const mark = getChainMark(peerId);
      const overlap = local[local.length - 1 - CHAIN_SYNC_OVERLAP];
      if (last) since = { index: last.index, hash: last.hash };
      // A tip of theirs that we turned down: ask only for what is newer than it.
      else if (mark && local[mark.index]?.hash !== mark.hash) since = mark;
      else if (overlap) since = { index: overlap.index, hash: overlap.hash };
    }
    try { conn.send(JSON.stringify({ type: networkScoped('chain-sync-request'), from: this.peerId, since })); } catch { /* ignore */ }
  }

  /** The longest transfer a lost connection left behind, if it reaches past our own chain. */
  private takeUnfinishedSync(localLength: number): ChainSyncPart | null {
    let best: string | null = null;
    const reach = (part: ChainSyncPart) => part.fromIndex + part.blocks.length;
    for (const [peerId, part] of this.chainSyncPages) {
      const asked = this.chainSyncAsked.get(peerId);
      const live = asked && asked.conn === this.connections.get(peerId) && now() - asked.heardAt < CHAIN_SYNC_STALL_MS;
      if (live && part.blocks.length > 0 && asked.total > 0) continue;
      if (reach(part) <= localLength) { this.chainSyncPages.delete(peerId); continue; }
      if (!best || reach(part) > reach(this.chainSyncPages.get(best)!)) best = peerId;
    }
    if (!best) return null;
    const part = this.chainSyncPages.get(best)!;
    this.chainSyncPages.delete(best);
    return part;
  }

  /** How far the furthest chain transfer has come, for the mining screens. Null when none is running. */
  getChainSyncProgress(): { have: number; total: number } | null {
    let best: { have: number; total: number } | null = null;
    for (const [peerId, part] of this.chainSyncPages) {
      const total = this.chainSyncAsked.get(peerId)?.total ?? 0;
      const have = part.fromIndex + part.blocks.length;
      if (total > 0 && (!best || have > best.have)) best = { have, total };
    }
    return best;
  }

  private chainSyncWork = new Map<string, Promise<void>>();

  private handleChainSyncResponse(from: string, msg: Record<string, unknown>): void {
    const asked = this.chainSyncAsked.get(from);
    const previous = this.chainSyncWork.get(from) ?? Promise.resolve();
    const next = previous.then(() => this.processChainSyncResponse(from, msg)).catch(() => {});
    this.chainSyncWork.set(from, next);
    void next.finally(() => {
      if (this.chainSyncWork.get(from) === next) this.chainSyncWork.delete(from);
      const last = typeof msg.pages !== 'number' || (typeof msg.page === 'number' && msg.page >= msg.pages - 1);
      // Taking this answer in may have opened a new request, for the whole chain: leave that one be.
      if (!asked || !last || this.chainSyncWork.has(from) || this.chainSyncAsked.get(from) !== asked) return;
      this.chainSyncAsked.delete(from);
      // Blocks landed while this was on its way: fetch just those.
      if (asked.again) void this.requestChain(from);
    });
  }

  private async processChainSyncResponse(_from: string, msg: Record<string, unknown>): Promise<void> {
    const receivedChain = msg.chain as unknown[] | undefined;
    if (!Array.isArray(receivedChain)) return;
    // Older peers send one full chain with no paging fields.
    const page = typeof msg.page === 'number' ? msg.page : 0;
    const pages = typeof msg.pages === 'number' ? msg.pages : 1;
    const totalLength = typeof msg.totalLength === 'number' ? msg.totalLength : receivedChain.length;
    const isLastPage = page >= pages - 1;
    if (receivedChain.length === 0 && !isLastPage) return;
    try {
      const { getSwarmChain } = await import('../blockchain/chain');
        const chain = getSwarmChain();
        const localChain = chain.getChain();
        const harvest = totalLength > localChain.length;
        if (harvest && receivedChain.length > 0) {
          console.log(`[SwarmMesh] ⛓️ Received ${receivedChain.length} block(s) from ${_from.slice(0, 16)}… (their chain ${totalLength} vs ours ${localChain.length})`);
        }
        // Shared chain: collect the pages, then offer the whole picture to
        // fork choice once the last one is in. Nothing in a page touches our
        // ledger or markets before the assembled chain has passed validation.
        const fromIndex = typeof msg.fromIndex === 'number' ? msg.fromIndex : 0;
        const asked = this.chainSyncAsked.get(_from);
        if (asked) { asked.heardAt = now(); asked.total = totalLength; }
        if (page === 0 || !this.chainSyncPages.has(_from)) {
          const resume = asked?.resume;
          const last = resume?.blocks[resume.blocks.length - 1];
          const first = receivedChain[0] as { previousHash?: unknown } | undefined;
          const resumed = !!resume && page === 0 && fromIndex === resume.fromIndex + resume.blocks.length
            && (!first || first.previousHash === last?.hash);
          this.chainSyncPages.set(_from, resumed ? resume! : { fromIndex, blocks: [] });
          if (asked && !resumed) asked.resume = null;
        }
        const pendingPage = this.chainSyncPages.get(_from);
        if (!pendingPage) return;
        pendingPage.blocks.push(...receivedChain as Record<string, unknown>[]);
        if (!isLastPage) return;
        const collected = this.chainSyncPages.get(_from);
        this.chainSyncPages.delete(_from);
        const outcome = collected && collected.blocks.length > 0
          ? await this.adoptFromSync(_from, collected.fromIndex, collected.blocks)
          : 'kept';
        // Part of it came from an earlier transfer and didn't hold up: start clean.
        if (outcome === 'refused' && asked?.resume) {
          asked.resume = null;
          void this.requestChain(_from, true);
          return;
        }
        // Remember their tip only once we've taken in everything up to it,
        // so next time they send just what's newer.
        if (harvest && outcome !== 'refused') saveChainMark(_from, msg.tip as ChainMark | undefined);
        // Markets are derivable from chain history — rebuild anything missing,
        // once the page is idle (it walks every block).
        void import('../blockchain/marketSync').then(({ rebuildMarketsFromChain }) => rebuildMarketsFromChain()).catch(() => {});
    } catch { /* ignore */ }
  }

  /**
   * Shared chain: rebuild the peer's chain from what it sent and let fork
   * choice decide whether to switch to it. A partial answer only works if it
   * attaches to our own chain; if it doesn't, ask that peer for its full chain.
   * 'refused' covers everything we did not take a decision on or did not trust.
   */
  private async adoptFromSync(from: string, fromIndex: number, blocks: Record<string, unknown>[]): Promise<'adopted' | 'kept' | 'refused'> {
    try {
      const { getSwarmChain } = await import('../blockchain/chain');
      const chain = getSwarmChain();
      await chain.whenReady();
      const local = chain.getChain();
      let candidate: SwarmBlockShape[];
      if (fromIndex === 0) {
        candidate = blocks as unknown as SwarmBlockShape[];
      } else {
        const attachAt = local[fromIndex - 1];
        const first = blocks[0] as unknown as SwarmBlockShape | undefined;
        if (!attachAt || !first || first.previousHash !== attachAt.hash) {
          void this.requestChain(from, true);
          return 'refused';
        }
        candidate = [...(local.slice(0, fromIndex) as unknown as SwarmBlockShape[]), ...(blocks as unknown as SwarmBlockShape[])];
      }
      // Both sides rebuild the same diagnostic braid from the chain blocks
      // they exchanged. Never accept a peer's claimed health as authority.
      void import('../blockchain/cromo/cromoChainBridge')
        .then(({ braidWithPeer }) => braidWithPeer(
          local,
          candidate as unknown as import('../blockchain/types').SwarmBlock[],
          from,
        ))
        .catch(() => { /* read-only diagnostic */ });
      const result = await chain.adoptPeerChain(candidate as never);
      if (result === 'adopted') {
        for (const block of candidate) if (typeof block.hash === 'string') this.seenChainBlocks.add(block.hash);
        this.endorseCaughtUpBlocks(candidate);
        this.refreshPoolFromChain();
        this.withCrossChain((link) => link.chainMoved());
        await this.applyMarketHistory(blocks);
      }
      return result === 'invalid' ? 'refused' : result;
    } catch (err) {
      console.warn('[SwarmMesh] ⛓️ Chain adoption failed:', err);
      return 'refused';
    }
  }

  /** Replay the coin listings recorded in blocks we have just adopted, oldest first. */
  private async applyMarketHistory(blocks: Record<string, unknown>[]): Promise<void> {
    const listed = (blocks as unknown as import('../blockchain/types').SwarmBlock[])
      .flatMap((block) => block.transactions ?? [])
      .filter((tx) => typeof tx?.type === 'string' && tx.type.startsWith('coin_market_'));
    if (listed.length === 0) return;
    const { applyMarketTransaction } = await import('../blockchain/coinMarket');
    for (const tx of listed) {
      try { await applyMarketTransaction(tx); } catch { /* one bad listing must not stop the rest */ }
    }
  }

  private crossChain: Promise<import('../blockchain/cromo/crossChainLink').CrossChainLink> | null = null;

  /** Run `use` on the cross-chain link, once our own chain is loaded. Diagnostic only, so failures are silent. */
  private withCrossChain(use: (link: import('../blockchain/cromo/crossChainLink').CrossChainLink) => unknown): void {
    this.crossChain ??= Promise.all([import('../blockchain/cromo/crossChainLink'), import('../blockchain/chain')])
      .then(async ([{ CrossChainLink }, { getSwarmChain }]) => {
        const chain = getSwarmChain();
        await chain.whenReady();
        return new CrossChainLink({
          getChain: () => chain.getChain(),
          send: (peerId, message) => {
            const conn = this.connections.get(peerId);
            if (conn?.open) this.sendPaced(peerId, conn, [() => message]);
          },
        });
      });
    void this.crossChain.then(use).catch(() => { /* read-only diagnostic */ });
  }

  /** Shared chain: send a block we just mined to every connected peer. */
  announceChainBlock(block: unknown): void {
    const hash = (block as { hash?: unknown })?.hash;
    if (typeof hash !== 'string') return;
    this.rememberChainBlock(hash);
    this.broadcastInternal({ type: networkScoped('chain-block'), block });
    this.withCrossChain((link) => link.mined(block as import('../blockchain/types').SwarmBlock));
  }

  private rememberChainBlock(hash: string): void {
    this.seenChainBlocks.add(hash);
    if (this.seenChainBlocks.size > 2_000) {
      const oldest = this.seenChainBlocks.values().next().value;
      if (oldest !== undefined) this.seenChainBlocks.delete(oldest);
    }
  }

  /**
   * Shared chain: a peer mined (or relayed) a block. If it extends our tip,
   * add it and pass it on. If it's ahead of us, catch up from that peer, which
   * also runs fork choice when our chains have split.
   */
  private handleChainBlock(from: string, msg: Record<string, unknown>): void {
    const block = msg.block as SwarmBlockShape | undefined;
    if (!block || typeof block.hash !== 'string' || typeof block.index !== 'number') return;
    if (this.seenChainBlocks.has(block.hash)) return;
    this.rememberChainBlock(block.hash);
    // A live block was mined moments ago: its stamp must sit near the mesh
    // clock. Peers online now are the witnesses that keep block times honest.
    const stamped = Date.parse(String(block.timestamp ?? ''));
    if (!Number.isFinite(stamped) || Math.abs(stamped - networkNow()) > FUTURE_LIMIT_MS) return;
    void (async () => {
      try {
        const { getSwarmChain } = await import('../blockchain/chain');
        const chain = getSwarmChain();
        await chain.whenReady();
        const extendsTip = block.previousHash === chain.getLatestBlock().hash;
        if (await chain.appendPeerBlock(block as never)) {
          this.refreshPoolFromChain();
          this.withCrossChain((link) => link.chainMoved());
          void this.endorseChainBlock(block, true);
          const payload = JSON.stringify({ type: networkScoped('chain-block'), block, from: this.peerId });
          for (const [peerId, conn] of this.connections) {
            if (peerId === from) continue;
            try { conn.send(payload); } catch { /* ignore */ }
          }
          return;
        }
        // It built on our tip and still failed our checks: say so, signed.
        // (A rival for a height we already filled isn't a verdict: stay silent.)
        if (extendsTip && chain.getLatestBlock().hash === block.previousHash) {
          void this.endorseChainBlock(block, false);
          return;
        }
        if (block.index > chain.getLatestBlock().index) {
          this.unendorsedBlocks.add(block.hash);
          if (this.unendorsedBlocks.size > 50) this.unendorsedBlocks.delete(this.unendorsedBlocks.values().next().value!);
          void this.requestChain(from);
        }
      } catch (err) {
        console.warn('[SwarmMesh] ⛓️ Peer block failed:', err);
      }
    })();
  }

  // ═══════════════════════════════════════════════════════════════════
  // CREATOR MARKET SYNC — replicate profile markets across the mesh
  // ═══════════════════════════════════════════════════════════════════

  private async handleMarketSyncRequest(from: string): Promise<void> {
    try {
      const { buildMarketSnapshot } = await import('../blockchain/marketSync');
      const snapshot = await buildMarketSnapshot();
      if (!snapshot.tokens.length && !snapshot.vaults.length && !snapshot.holdings.length) return;
      const conn = this.connections.get(from);
      if (!conn) return;
      conn.send(JSON.stringify({ type: networkScoped('market-sync-response'), from: this.peerId, snapshot }));
      console.log(
        `[SwarmMesh] 🏪 Sent ${snapshot.tokens.length} market(s) to ${from.slice(0, 16)}…`,
      );
    } catch (err) {
      console.warn('[SwarmMesh] market-sync-request failed:', err);
    }
  }

  private async handleMarketSyncResponse(from: string, msg: Record<string, unknown>): Promise<void> {
    const snapshot = msg.snapshot as Parameters<
      typeof import('../blockchain/marketSync')['mergeMarketSnapshot']
    >[0];
    if (!snapshot) return;
    try {
      const [{ mergeMarketSnapshot }, { getCurrentUser }] = await Promise.all([
        import('../blockchain/marketSync'),
        import('../auth'),
      ]);
      const localUserId = getCurrentUser()?.id ?? null;
      const merged = await mergeMarketSnapshot(snapshot, localUserId);
      if (merged.tokens || merged.vaults || merged.holdings) {
        console.log(
          `[SwarmMesh] 🏪 Replicated ${merged.tokens} market(s) / ${merged.vaults} vault(s) / ` +
          `${merged.holdings} holding(s) from ${from.slice(0, 16)}…`,
        );
      }
    } catch (err) {
      console.warn('[SwarmMesh] market-sync-response failed:', err);
    }
  }

  /** Push a market snapshot (optionally a single token) to all connected peers. */
  async broadcastMarketSnapshot(tokenId?: string): Promise<void> {
    try {
      const { buildMarketSnapshot } = await import('../blockchain/marketSync');
      const snapshot = await buildMarketSnapshot(tokenId);
      if (!snapshot.tokens.length && !snapshot.vaults.length) return;
      this.broadcastInternal({ type: networkScoped('market-sync-response'), snapshot });
      console.log(`[SwarmMesh] 🏪 Broadcast market snapshot (${snapshot.tokens.length} token(s))`);
    } catch (err) {
      console.warn('[SwarmMesh] broadcastMarketSnapshot failed:', err);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // INTERVALS — Heartbeat, RTT ping, Content Sync
  // ═══════════════════════════════════════════════════════════════════

  private startIntervals(): void {
    this.clearIntervals();

    this.heartbeatTimer = setInterval(() => {
      this.observeConnectionTime();
      const t = now();
      const links = this.linksToAnnounce(t);
      for (const [peerId, peer] of this.peerData) {
        // Mining as Motion: peers actively mining get a longer stale threshold
        const isMining = peer.lastMinedBlock != null && (t - peer.lastMinedBlock) < MINING_COLD_THRESHOLD;
        const threshold = isMining ? PEER_STALE_THRESHOLD_MINING : PEER_STALE_THRESHOLD;

        const staleConn = this.connections.get(peerId);
        const linkState = (staleConn as { peerConnection?: RTCPeerConnection } | undefined)?.peerConnection?.connectionState;
        const linkLive = staleConn?.open === true && linkState === 'connected';
        if (shouldEvictQuietPeer(t - peer.lastActivity, threshold, linkLive)) {
          console.log(
            `[SwarmMesh][Mining] 🧊 STALE PEER ${peerId.slice(0, 16)}… removed — ` +
            `idle=${Math.round((t - peer.lastActivity) / 1000)}s, threshold=${threshold / 1000}s, ` +
            `wasMining=${isMining}`
          );
          const conn = this.connections.get(peerId);
          try { conn?.close(); } catch { /* ignore */ }
          this.connections.delete(peerId);
          this.peerData.delete(peerId);
          this.emitPeers();
          this.noteDroppedPeer(peerId);
          continue;
        }
        const conn = this.connections.get(peerId);
        if (conn) {
          try { conn.send(JSON.stringify({ type: 'heartbeat', from: this.peerId, links })); this.miningStats.heartbeatsSent++; } catch { /* ignore */ }
          try { conn.send(JSON.stringify({ type: 'ping', from: this.peerId, ts: now() })); } catch { /* ignore */ }
          this.miningStats.lastHeartbeatAt = now();
          this.saveMiningStats();
        }
      }

      this.sweepSilentPeers(t);

      // ── Feed connection health to neural engine / instinct hierarchy ──
      try {
        const librarySize = Math.max(this.library.size, 1);
        const connectedCount = this.connections.size;
        const connectionHealth = Math.min(1, connectedCount / librarySize);
        import('./sharedNeuralEngine').then(({ getSharedNeuralEngine }) => {
          const engine = getSharedNeuralEngine();
          // Store connectionHealth on the engine for instinct hierarchy consumption
          (engine as unknown as Record<string, number>)._connectionHealth = connectionHealth;
        }).catch(() => { /* ignore */ });
      } catch { /* ignore */ }
    }, HEARTBEAT_INTERVAL);

    this.contentSyncTimer = setInterval(() => {
      for (const [, conn] of this.connections) this.sendContentInventory(conn);
      void this.resumeUnfinishedFiles();
    }, CONTENT_SYNC_INTERVAL);

    // Low-frequency market reconciliation.
    let marketTick = 0;
    this.marketSyncTimer = setInterval(() => {
      marketTick++;
      if (this.connections.size === 0) return;
      for (const [, conn] of this.connections) {
        try { conn.send(JSON.stringify({ type: networkScoped('market-sync-request'), from: this.peerId })); } catch { /* ignore */ }
      }
      if (marketTick % 3 === 0) {
        import('../blockchain/marketSync')
          .then(({ rebuildMarketsFromChain }) => rebuildMarketsFromChain())
          .catch(() => { /* ignore */ });
      }
    }, MARKET_SYNC_INTERVAL);
  }

  private clearIntervals(): void {
    if (this.heartbeatTimer !== null) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
    if (this.contentSyncTimer !== null) { clearInterval(this.contentSyncTimer); this.contentSyncTimer = null; }
    if (this.marketSyncTimer !== null) { clearInterval(this.marketSyncTimer); this.marketSyncTimer = null; }
  }

  // ═══════════════════════════════════════════════════════════════════
  // BROADCAST
  // ═══════════════════════════════════════════════════════════════════

  private broadcastInternal(msg: Record<string, unknown>): void {
    const payload = JSON.stringify({ ...msg, from: this.peerId });
    for (const [peerId, conn] of this.connections) {
      try {
        conn.send(payload);
        const p = this.peerData.get(peerId);
        if (p) p.messagesSent++;
      } catch { /* ignore */ }
    }
    for (const peerId of this.stallTracker.relayedPeerIds()) {
      this.relaySend(peerId, { ...msg, from: this.peerId });
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // PEER INSTANCE
  // ═══════════════════════════════════════════════════════════════════

  private destroyPeer(): void {
    if (this.peer) { this.destroyPeerInstance(this.peer); this.peer = null; }
    for (const peer of this.formerPeers) this.destroyPeerInstance(peer);
    this.formerPeers.clear();
  }

  /**
   * Makes way for a new Peer. Destroying one closes its data channels, which
   * need no signaling once open, so a Peer that still carries links only lets
   * go of its server and is destroyed when the last of them has closed.
   */
  private retirePeer(): void {
    if (this.peer) { this.formerPeers.add(this.peer); this.peer = null; }
    const inUse = new Set([...this.connections.values()].filter(conn => conn.open).map(conn => conn.provider));
    for (const peer of this.formerPeers) {
      if (inUse.has(peer)) {
        peer.removeAllListeners?.();
        try { peer.disconnect(); } catch { /* already off */ }
      } else {
        this.formerPeers.delete(peer);
        this.destroyPeerInstance(peer);
      }
    }
  }

  private destroyPeerInstance(peer: import('peerjs').default): void {
    try {
      peer.removeAllListeners?.();
      if (!peer.destroyed) peer.destroy();
    } catch { /* ignore */ }
  }

  // ═══════════════════════════════════════════════════════════════════
  // EVENT SUBSCRIPTIONS
  // ═══════════════════════════════════════════════════════════════════

  onPhaseChange(handler: PhaseHandler): () => void {
    this.phaseHandlers.add(handler);
    handler(this.phase);
    return () => { this.phaseHandlers.delete(handler); };
  }

  onPeersChange(handler: PeerHandler): () => void {
    this.peerHandlers.add(handler);
    handler(Array.from(this.peerData.values()));
    return () => { this.peerHandlers.delete(handler); };
  }

  onContent(handler: ContentHandler): () => void {
    this.contentHandlers.add(handler);
    return () => { this.contentHandlers.delete(handler); };
  }

  onContentChange(handler: ContentChangeHandler): () => void {
    this.contentChangeHandlers.add(handler);
    handler(this.getContent());
    return () => { this.contentChangeHandlers.delete(handler); };
  }

  onAlert(handler: AlertHandler): () => void {
    this.alertHandlers.add(handler);
    return () => { this.alertHandlers.delete(handler); };
  }

  onToggleChange(handler: ToggleHandler): () => void {
    this.toggleHandlers.add(handler);
    handler(this.getToggles());
    return () => { this.toggleHandlers.delete(handler); };
  }

  onMiningChange(handler: MiningHandler): () => void {
    this.miningHandlers.add(handler);
    handler(this.getMiningStats());
    return () => { this.miningHandlers.delete(handler); };
  }

  // ═══════════════════════════════════════════════════════════════════
  // PROFILE EXCHANGE — peers share identity info on connect
  // ═══════════════════════════════════════════════════════════════════

  private getLocalProfile(): { userId?: string; username?: string; displayName?: string; avatarRef?: string } {
    try {
      const raw = localStorage.getItem(networkScoped('me'));
      if (!raw) return {};
      const user = JSON.parse(raw);
      return {
        userId: user._guest === true ? undefined : typeof user.id === 'string' ? user.id : undefined,
        username: user._guest === true ? undefined : user.username || undefined,
        displayName: user._guest === true ? user.guestName?.trim() || 'Guest' : user.displayName || user.username || undefined,
        avatarRef: user.profile?.avatarRef || undefined,
      };
    } catch { return {}; }
  }

  private sendProfileExchange(conn: import('peerjs').DataConnection): void {
    const profile = this.getLocalProfile();
    if (!profile.userId && !profile.username && !profile.displayName) return;
    try {
      conn.send(JSON.stringify({
        type: 'profile-exchange',
        from: this.peerId,
        userId: profile.userId,
        username: profile.username,
        displayName: profile.displayName,
        avatarRef: profile.avatarRef,
      }));
    } catch { /* ignore */ }
    if (profile.userId) void import('@/lib/blockchain/wallets/coldKey').then(async ({ getColdKeyReceivingAddress }) => {
      const walletAddress = await getColdKeyReceivingAddress(profile.userId ?? '');
      if (this.getLocalProfile().userId !== profile.userId || !conn.open) return;
      conn.send(JSON.stringify({ type: 'profile-exchange', from: this.peerId, ...profile, walletAddress }));
    }).catch(() => { /* older locked accounts announce identity without a fabricated address */ });
  }

  private handleProfileExchange(fromPeerId: string, msg: Record<string, unknown>): void {
    const userId = typeof msg.userId === 'string' && msg.userId.trim() ? msg.userId.trim() : undefined;
    const username = typeof msg.username === 'string' ? msg.username : undefined;
    const displayName = typeof msg.displayName === 'string' ? msg.displayName : undefined;
    const avatarRef = typeof msg.avatarRef === 'string' ? msg.avatarRef : undefined;

    if (!userId && !username && !displayName) return;

    // A live connection is the strongest sign an author is active (fadeout clock).
    if (userId) this.lifecycle?.noteAuthorSeen(userId);

    const entry = this.library.get(fromPeerId);
    if (entry) {
      if (entry.userId !== userId) this.clearNamespaceAnchor(entry);
      entry.userId = userId;
      entry.username = username;
      entry.displayName = displayName;
      entry.avatarRef = avatarRef;
      if (displayName) entry.alias = displayName;
      this.saveLibrary();
      this.emitPeers();
      if (userId && isPublicWalletAddress(msg.walletAddress)) {
        // Claim the wallet now so any pending derivation for an older wallet is discarded.
        if (entry.walletAddress?.toLowerCase() !== msg.walletAddress.toLowerCase()) this.clearNamespaceAnchor(entry);
        entry.walletAddress = msg.walletAddress;
        this.deriveNamespaceAnchor(fromPeerId, userId, msg.walletAddress);
      }
      if (userId) void import('@/lib/blockchain/wallets/nativeAddress')
        .then(({ hydrateNativeWalletPeer }) => hydrateNativeWalletPeer({ userId, username, displayName, avatarRef }))
        .catch(() => { /* address resolution retries durable hydration */ });
      // Initial library exchange can precede profile arrival. Share the
      // updated active contact with other peers once its own identity arrives.
      if (this.toggles.libraryExchange) this.rebroadcastLibrary(fromPeerId);
      if (userId) this.challengePrivateProjectPeer(fromPeerId, userId);
      console.log(`[SwarmMesh] 👤 Profile received from ${fromPeerId}: ${displayName ?? username}`);
    }
  }


  private clearNamespaceAnchor(entry: LibraryPeer): void {
    delete entry.walletAddress;
    delete entry.namespaceId;
    delete entry.discriminator;
  }

  /** Derive namespace coordinates locally from a peer's claimed userId + wallet anchor. */
  private deriveNamespaceAnchor(peerId: string, userId: string, walletAddress: string): void {
    void import('@/lib/uqrc/namespaceIdentity').then(async ({ namespaceIdentity }) => {
      const identity = await namespaceIdentity(userId, walletAddress);
      const entry = this.library.get(peerId);
      // Identity or wallet may have rotated while hashing; a superseded
      // derivation must never overwrite the newer anchor.
      if (!entry || entry.userId !== userId || entry.walletAddress?.toLowerCase() !== walletAddress.toLowerCase()) return;
      Object.assign(entry, identity, { walletAddress });
      this.saveLibrary();
    }).catch(() => { /* no namespace anchor without a real public address */ });
  }

  private observeConnectionTime(): void {
    const owner = this.getLocalProfile().userId;
    if (!owner) return;
    observeConnections(owner, Array.from(this.peerData.values()).map(peer => ({
      peerId: peer.peerId, connectedAt: peer.connectedAt, userId: this.library.get(peer.peerId)?.userId,
    })));
  }

  private emitPeers(): void {
    this.observeConnectionTime();
    const peers = Array.from(this.peerData.values());
    for (const h of this.peerHandlers) { try { h(peers); } catch { /* ignore */ } }
  }

  private emitAlert(message: string, level: 'info' | 'warn' | 'error'): void {
    console.log(`[SwarmMesh] Alert (${level}): ${message}`);
    for (const h of this.alertHandlers) { try { h(message, level); } catch { /* ignore */ } }
  }

  private emitContentChange(): void {
    const items = this.getContent();
    for (const h of this.contentChangeHandlers) { try { h(items); } catch { /* ignore */ } }
  }

  private emitToggles(): void {
    const t = this.getToggles();
    for (const h of this.toggleHandlers) { try { h(t); } catch { /* ignore */ } }
  }

  private emitMining(): void {
    const s = this.getMiningStats();
    for (const h of this.miningHandlers) { try { h(s); } catch { /* ignore */ } }
  }

  // ═══════════════════════════════════════════════════════════════════
  // STATS
  // ═══════════════════════════════════════════════════════════════════

  getStats(): SwarmMeshStandaloneStats {
    const peers = Array.from(this.peerData.values());
    return {
      phase: this.phase,
      peerId: this.phase === 'online' ? this.peerId : null,
      nodeId: this.nodeId,
      connectedPeers: this.connections.size,
      contentItems: this.contentStore.size,
      uptimeMs: this.startedAt ? now() - this.startedAt : 0,
      reconnectAttempt: this.reconnectAttempt,
      flags: this.getFlags(),
      toggles: this.getToggles(),
      miningStats: this.getMiningStats(),
      bootstrapOnline: peers.filter(p => p.source === 'bootstrap').length,
      libraryOnline: peers.filter(p => p.source === 'library' || p.source === 'exchange').length,
      assetSync: {
        manifestsPulled: this._assetSyncCounters.manifestsPulled,
        chunksPulled: this._assetSyncCounters.chunksPulled,
        chunksServed: this._assetSyncCounters.chunksServed,
        pendingManifests: this.assetRetryTimers.size,
        activeRetries: this.assetRetryAttempts.size,
        queuedOffline: this.pendingAssetQueue.size,
      },
  };
  }

  // ── File Transfer Preferences ──────────────────────────────────────

  static readonly PREFS_KEY = 'swarm-mesh-file-prefs';

  private _filePrefs: Record<string, { paused?: boolean; ignored?: boolean; hostFirst?: boolean }> | null = null;

  private loadFilePrefs(): Record<string, { paused?: boolean; ignored?: boolean; hostFirst?: boolean }> {
    if (this._filePrefs) return this._filePrefs;
    try {
      const raw = localStorage.getItem(StandaloneSwarmMesh.PREFS_KEY);
      this._filePrefs = raw ? JSON.parse(raw) : {};
    } catch { this._filePrefs = {}; }
    return this._filePrefs!;
  }

  private saveFilePrefs(): void {
    try { localStorage.setItem(StandaloneSwarmMesh.PREFS_KEY, JSON.stringify(this._filePrefs ?? {})); } catch {}
  }

  setFilePref(fileId: string, key: 'paused' | 'ignored' | 'hostFirst', value: boolean): void {
    const prefs = this.loadFilePrefs();

    // Enforce single-star: un-star any previously starred file first
    if (key === 'hostFirst' && value) {
      for (const [existingId, existingPref] of Object.entries(prefs)) {
        if (existingId !== fileId && existingPref.hostFirst) {
          existingPref.hostFirst = false;
        }
      }
    }

    if (!prefs[fileId]) prefs[fileId] = {};
    prefs[fileId][key] = value;
    this._filePrefs = prefs;
    this.saveFilePrefs();

    // If ignoring, cancel any pending retry
    if (key === 'ignored' && value) {
      this.clearAssetRetry(fileId);
    }
    // If pausing, cancel pending retry (will resume when unpaused)
    if (key === 'paused' && value) {
      this.clearAssetRetry(fileId);
    }
    // Resumed or un-ignored: ask everyone for it again right away.
    if (key !== 'hostFirst' && !value) {
      this.assetAskedAt.delete(fileId);
      this.lastResumeScanAt = 0;
      void this.resumeUnfinishedFiles();
    }
  }

  getFilePref(fileId: string): { paused: boolean; ignored: boolean; hostFirst: boolean } {
    const prefs = this.loadFilePrefs();
    const p = prefs[fileId];
    return { paused: p?.paused ?? false, ignored: p?.ignored ?? false, hostFirst: p?.hostFirst ?? false };
  }

  isFileBlocked(fileId: string): boolean {
    if (isManifestUnsupported(fileId) || isContentBurned(fileId)) return true;
    const p = this.getFilePref(fileId);
    return p.paused || p.ignored;
  }

  isHostFirst(fileId: string): boolean {
    return this.getFilePref(fileId).hostFirst;
  }

  /**
   * Returns per-file transfer info for the dashboard.
   */
  async getFileTransferList(): Promise<Array<{
    fileId: string;
    name: string;
    mime: string;
    totalChunks: number;
    receivedChunks: number;
    size: number;
    percent: number;
    retrying: boolean;
    transferState: 'active' | 'queued' | null;
    waitingFor: AssetWaitReason;
    owner: string;
    createdAt: number;
    prefs: { paused: boolean; ignored: boolean; hostFirst: boolean };
  }>> {
    try {
      const db = await this.openDB();
      if (!db.objectStoreNames.contains('manifests')) { db.close(); return []; }
      const manifests = await new Promise<StoredManifestLike[]>((resolve) => {
        const tx = db.transaction('manifests', 'readonly');
        const req = tx.objectStore('manifests').getAll();
        req.onsuccess = () => resolve(req.result ?? []);
        req.onerror = () => resolve([]);
      });

      // Build a set of all existing chunk refs in one pass for performance
      const hasChunkStore = db.objectStoreNames.contains('chunks');
      const existingChunkRefs = new Set<string>();
      if (hasChunkStore) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction('chunks', 'readonly');
          const req = tx.objectStore('chunks').getAllKeys();
          req.onsuccess = () => {
            for (const key of (req.result ?? [])) {
              if (typeof key === 'string') existingChunkRefs.add(key);
            }
            resolve();
          };
          req.onerror = () => resolve();
        });
      }

      // Files whose pieces were moved to the member's own server to free space.
      const onServer = new Set<string>();
      if (db.objectStoreNames.contains('personalServerSync')) {
        await new Promise<void>((resolve) => {
          const req = db.transaction('personalServerSync', 'readonly').objectStore('personalServerSync').getAll();
          req.onsuccess = () => {
            for (const r of (req.result ?? []) as Array<{ manifestId?: string; status?: string; error?: string }>) {
              // An upload given up on is closed as 'complete' too, but keeps its error.
              if (r.status === 'complete' && !r.error && r.manifestId) onServer.add(r.manifestId);
            }
            resolve();
          };
          req.onerror = () => resolve();
        });
      }

      const results: Array<{
        fileId: string; name: string; mime: string;
        totalChunks: number; receivedChunks: number; size: number;
        percent: number; retrying: boolean;
        transferState: 'active' | 'queued' | null;
        waitingFor: AssetWaitReason;
        owner: string; createdAt: number;
        prefs: { paused: boolean; ignored: boolean; hostFirst: boolean };
      }> = [];

      for (const m of manifests) {
        const fileId = m.fileId ?? '';
        if (!fileId) continue;
        const chunkRefs = Array.isArray(m.chunks) ? m.chunks.filter((r): r is string => typeof r === 'string') : [];
        const received = chunkRefs.filter(ref => existingChunkRefs.has(ref)).length;
        const mRec = m as Record<string, unknown>;
        const fileSize = typeof mRec.size === 'number' ? mRec.size as number : 0;
        // Fixed 1 MiB chunk size — 1:1 ratio of chunks to file size in MiB (rounded up)
        const total = fileSize > 0 ? Math.max(1, Math.ceil(fileSize / 1_048_576)) : chunkRefs.length;
        // Scale received count proportionally if DB refs use different chunk size
        const scaledReceived = chunkRefs.length > 0 && chunkRefs.length !== total
          ? Math.floor((received / chunkRefs.length) * total)
          : received;
        results.push({
          fileId,
          name: mRec.originalName as string ?? fileId.slice(0, 12),
          mime: mRec.mime as string ?? 'unknown',
          totalChunks: total,
          receivedChunks: scaledReceived,
          size: fileSize,
          // From the real pieces and rounded down, so a file missing one never reads as finished.
          percent: chunkRefs.length > 0 ? Math.floor((received / chunkRefs.length) * 100) : total > 0 ? 0 : 100,
          retrying: this.assetRetryTimers.has(fileId),
          transferState: this.getAssetPullState(fileId),
          waitingFor: onServer.has(fileId) ? 'on-server'
            : isManifestUnsupported(fileId) || isContentBurned(fileId) ? 'stopped'
            : chunkRefs.length === 0 ? 'no-source'
            : this.assetWaitReason(fileId),
          owner: (mRec.owner as string) ?? '',
          createdAt: typeof mRec.createdAt === 'string' ? new Date(mRec.createdAt as string).getTime() : (typeof mRec.createdAt === 'number' ? mRec.createdAt as number : 0),
          prefs: this.getFilePref(fileId),
        });
      }
      db.close();
      return results;
    } catch {
      return [];
    }
  }

  getConnectedPeers(): string[] {
    return Array.from(this.connections.keys());
  }

  getConnectedPeerIds(): string[] {
    return this.getConnectedPeers();
  }

  // ═══════════════════════════════════════════════════════════════════
  // RELAY FALLBACK — per peer, only for stalled NEW dials
  // ═══════════════════════════════════════════════════════════════════

  /**
   * Peers reached over the Gun relay because their direct dial stalled and
   * who have answered over it ("Connected (relay)"). An unanswered route is
   * still tried for sending but is never reported as connected.
   */
  getRelayedPeerIds(): string[] {
    return this.stallTracker.relayedPeerIds()
      .filter(peerId => !this.connections.has(peerId) && this.stallTracker.isConfirmed(peerId));
  }

  isPeerRelayed(peerId: string): boolean {
    return this.stallTracker.isConfirmed(peerId) && !this.connections.has(peerId);
  }

  onRelayChange(handler: (relayedPeerIds: string[]) => void): () => void {
    this.relayChangeHandlers.add(handler);
    return () => { this.relayChangeHandlers.delete(handler); };
  }

  /** Recent stalled-dial candidate-pair diagnoses (newest last). */
  getStallDiagnoses(): Array<{ peerId: string; at: number; reason: StallReason; diagnosis: StallDiagnosis }> {
    return [...this.stallDiagnoses];
  }

  /** Watch a fresh dial (ours or theirs) for a stall. Never touches open links. */
  private watchNewDial(peerId: string, conn: import('peerjs').DataConnection): void {
    if (!this.stallTracker.watchNewDial(peerId)) return;
    this.dialConns.set(peerId, conn);
    // PeerJS reports ICE `failed` as a negotiation-failed error just before
    // it closes the channel: count it as a stall now rather than in 8 s.
    try {
      conn.on('error', (err: Error & { type?: string }) => {
        if (err?.type === 'negotiation-failed' && this.dialConns.get(peerId) === conn) {
          this.stallTracker.noteIceFailed(peerId);
        }
      });
    } catch { /* ignore */ }
  }

  private handleDialStall(peerId: string, reason: StallReason): void {
    if (this.phase !== 'online' || this.blockedPeers.has(peerId)) {
      this.stallTracker.drop(peerId);
      return;
    }
    console.warn(`[SwarmMesh] 🐢 Direct path to ${peerId} stalled (${reason}) — chat, presence and posts go via relay while the direct dial keeps trying`);
    void this.logStalledCandidatePairs(peerId, reason);
    this.ensureRelayListening();
    void this.relayLink.ensureStarted(this.peerId);
    // Knock over the relay; the route counts as connected only once they answer.
    this.relaySend(peerId, { type: 'relay-hello', from: this.peerId });
    this.sendRelayProfile(peerId);
  }

  private handleRelayRouteEnded(peerId: string, why: 'direct' | 'idle' | 'dropped'): void {
    this.relayPresenceThrottle.forget(peerId);
    if (why === 'direct') console.log(`[SwarmMesh] ⚡ ${peerId} back on a direct link — relay route dropped`);
    else console.log(`[SwarmMesh] Relay route to ${peerId} ended (${why})`);
    this.releaseIdleRelayInbox();
    this.emitRelayChange();
  }

  /**
   * The last relay route (answered or not) ended: release the Gun inbox.
   * Watches on other pending dials stay; the next stall starts the inbox again.
   */
  private releaseIdleRelayInbox(): void {
    if (this.stallTracker.relayedPeerIds().length > 0) return;
    if (!this.relayLink.isActive() && !this.relayUnsub && !this.relayPruneTimer) return;
    this.relayUnsub?.();
    this.relayUnsub = null;
    if (this.relayPruneTimer) { clearInterval(this.relayPruneTimer); this.relayPruneTimer = null; }
    this.relayLink.stop();
    console.log('[SwarmMesh] Relay inbox released (no routes left)');
  }

  /** Log which ICE candidate pair failed on the stalled dial (first build step: find the device). */
  private async logStalledCandidatePairs(peerId: string, reason: StallReason): Promise<void> {
    const pc = this.dialConns.get(peerId)?.peerConnection as RTCPeerConnection | undefined;
    const states = { iceConnectionState: pc?.iceConnectionState ?? null, iceGatheringState: pc?.iceGatheringState ?? null };
    let diagnosis: StallDiagnosis;
    try {
      const report = pc ? await pc.getStats() : null;
      diagnosis = summarizeCandidatePairs(report ? (report.values() as Iterable<Record<string, unknown>>) : [], states);
    } catch {
      diagnosis = summarizeCandidatePairs([], states);
    }
    this.stallDiagnoses.push({ peerId, at: now(), reason, diagnosis });
    if (this.stallDiagnoses.length > 20) this.stallDiagnoses.shift();
    console.warn(`[SwarmMesh] 🔎 Stalled dial ${peerId} (${reason}, ICE ${states.iceConnectionState ?? 'n/a'}): ${diagnosis.hint}`);
    console.warn('[SwarmMesh] 🔎 Local candidate types:', diagnosis.localTypes.join(',') || 'none', '| remote:', diagnosis.remoteTypes.join(',') || 'none');
    if (diagnosis.pairs.length > 0) {
      const rows = diagnosis.pairs.map(p => ({
        state: p.state,
        nominated: p.nominated,
        local: p.local ? `${p.local.type}/${p.local.protocol} ${p.local.address}:${p.local.port ?? ''}${p.local.networkType ? ` (${p.local.networkType})` : ''}` : 'n/a',
        remote: p.remote ? `${p.remote.type}/${p.remote.protocol} ${p.remote.address}:${p.remote.port ?? ''}` : 'n/a',
        checksSent: p.requestsSent,
        answers: p.responsesReceived,
      }));
      try { console.table(rows); } catch { console.warn(rows); }
    }
    this.recordCellDiagnostic(peerId, 'dial-stalled', `${reason}: ${diagnosis.hint}`);
  }

  private ensureRelayListening(): void {
    if (!this.relayUnsub) {
      this.relayUnsub = this.relayLink.onMessage((from, raw) => this.handleRelayedMessage(from, raw));
    }
    if (!this.relayPruneTimer) {
      this.relayPruneTimer = setInterval(() => {
        this.stallTracker.pruneIdle();
        if (this.stallTracker.relayedPeerIds().length === 0 && this.relayPruneTimer) {
          clearInterval(this.relayPruneTimer);
          this.relayPruneTimer = null;
        }
      }, 60_000);
    }
  }

  /** Inbound relay traffic: only from a peer whose handshake with us stalled, only while no direct link exists. */
  private handleRelayedMessage(from: string, raw: string): void {
    if (this.phase === 'off') return;
    if (!this.stallTracker.isRelayed(from) || this.connections.has(from) || this.blockedPeers.has(from)) return;
    let msg: { type?: unknown; payload?: unknown };
    try { msg = JSON.parse(raw); } catch { return; }
    if (!isRelayableMessage(msg)) return;
    if (this.stallTracker.noteRelayActivity(from)) {
      console.log(`[SwarmMesh] 🛰️ ${from} answered over the relay — Connected (relay)`);
      this.emitRelayChange();
    }
    if (msg.type === 'relay-hello') {
      // Answer a first knock once so their side confirms the route too.
      if ((msg as { ack?: unknown }).ack !== true) {
        this.relaySend(from, { type: 'relay-hello', from: this.peerId, ack: true });
        this.sendRelayProfile(from);
      }
      return;
    }
    this.handleMessage(from, raw);
  }

  /** Send one mesh message over the relay; false when the peer is not relayed or the message may not go. */
  private relaySend(peerId: string, msg: Record<string, unknown>): boolean {
    if (!this.stallTracker.isRelayed(peerId) || this.connections.has(peerId)) return false;
    if (!isRelayableMessage(msg)) return false;
    if (!this.relayPresenceThrottle.allow(peerId, msg, now())) return false;
    const raw = JSON.stringify(msg);
    if (!fitsRelay(raw)) return false;
    return this.relayLink.send(peerId, raw);
  }

  private sendRelayProfile(peerId: string): void {
    const profile = this.getLocalProfile();
    if (!profile.userId && !profile.username && !profile.displayName) return;
    this.relaySend(peerId, {
      type: 'profile-exchange',
      from: this.peerId,
      userId: profile.userId,
      username: profile.username,
      displayName: profile.displayName,
      avatarRef: profile.avatarRef,
    });
  }

  private emitRelayChange(): void {
    const ids = this.getRelayedPeerIds();
    for (const h of this.relayChangeHandlers) { try { h(ids); } catch { /* ignore */ } }
  }

  private stopRelayFallback(): void {
    const hadRoutes = this.stallTracker.relayedPeerIds().length > 0;
    this.stallTracker.reset();
    this.dialConns.clear();
    this.relayUnsub?.();
    this.relayUnsub = null;
    if (this.relayPruneTimer) { clearInterval(this.relayPruneTimer); this.relayPruneTimer = null; }
    this.relayLink.stop();
    if (hadRoutes) this.emitRelayChange();
  }

  /**
   * Ask open peers for specific content ids. Used by the share-link preview:
   * a guest names the one post it is waiting for instead of depending only
   * on the full inventory exchange at channel open. Replies arrive as the
   * usual content-push. Returns how many peers were asked.
   */
  requestContent(ids: string[], peerId?: string): number {
    const wanted = ids
      .filter((id) => typeof id === 'string' && id.length > 0 && !isPostUnsupported(id))
      .slice(0, PRIORITY_REQUEST_MAX_IDS);
    if (!wanted.length) return 0;
    // `priority` gets an immediate reply from current peers; older peers
    // ignore the flag and answer through their normal paced queue.
    const payload = JSON.stringify({ type: 'content-request', ids: wanted, from: this.peerId, priority: true });
    const targets = peerId
      ? [peerId.startsWith('peer-') ? peerId : `peer-${peerId}`]
      : Array.from(this.connections.keys());
    let asked = 0;
    for (const target of targets) {
      const conn = this.connections.get(target);
      if (!conn?.open) continue;
      try { conn.send(payload); asked++; } catch { /* channel closing */ }
    }
    return asked;
  }

  getPeerDetails(): SwarmPeer[] {
    return Array.from(this.peerData.values());
  }

  getContentBlockCount(): number {
    return this.contentStore.size;
  }

  // ═══════════════════════════════════════════════════════════════════
  // TORRENT SWARM — Multi-peer content distribution
  // ═══════════════════════════════════════════════════════════════════

  private torrentSwarmInstance: import('./torrentSwarm.standalone').TorrentSwarm | null = null;
  /**
   * The torrent subsystem's Gun relay. The mesh creates it, so the mesh owns
   * it and releases it exactly once: on replacement, explicit stop, hard
   * loss, failed startup or when its own start completes too late.
   */
  private torrentGunRelay: import('./transports/gunAdapter').GunAdapter | null = null;
  /** Bumped by every torrent start and stop; async steps check it after each await. */
  private torrentGeneration = 0;
  private torrentStarting = false;

  private startTorrentSwarm(): void {
    if (this.torrentSwarmInstance || this.torrentStarting) return;
    const generation = ++this.torrentGeneration;
    this.torrentStarting = true;
    const isCurrent = () => generation === this.torrentGeneration && this.phase === 'online';
    void (async () => {
      try {
        // Lazy import to preserve standalone pattern
        const { createMeshTorrentAdapter } = await import('./meshTorrentAdapter');
        const { TorrentSwarm } = await import('./torrentSwarm.standalone');
        if (!isCurrent()) return;
        const adapter = createMeshTorrentAdapter(this, this.peerId);
        const swarm = new TorrentSwarm(adapter);
        this.torrentSwarmInstance = swarm;
        swarm.start();
        console.log('[SwarmMesh] 🌊 TorrentSwarm started — multi-peer content distribution active');

        // Media coins ride the same mesh adapter: whole-coin hand-offs
        // that loop peer to peer back to their creator.
        import('@/lib/blockchain/mediaCoinRuntime')
          .then(({ startMediaCoinRuntime }) => {
            if (generation === this.torrentGeneration && this.torrentSwarmInstance === swarm) startMediaCoinRuntime(adapter);
          })
          .catch(err => console.warn('[SwarmMesh] Failed to start media coin runtime:', err));

        // Wire Gun relay for secondary content delivery
        void this.attachGunRelayToTorrent(generation, swarm);

        // Auto re-seed legacy files that used larger chunk sizes
        this.autoReseedLegacyFiles();
      } catch (err) {
        console.warn('[SwarmMesh] Failed to start TorrentSwarm:', err);
      } finally {
        if (generation === this.torrentGeneration) this.torrentStarting = false;
      }
    })();
  }

  private async attachGunRelayToTorrent(
    generation: number,
    swarm: import('./torrentSwarm.standalone').TorrentSwarm,
  ): Promise<void> {
    const isCurrent = () => generation === this.torrentGeneration && this.torrentSwarmInstance === swarm;
    let gun: import('./transports/gunAdapter').GunAdapter | null = null;
    try {
      const { GunAdapter } = await import('./transports/gunAdapter');
      if (!isCurrent()) return;
      gun = new GunAdapter({
        // gun-manhattan.herokuapp.com went away with Heroku's free tier; a
        // dead relay here just reconnected forever. Share the live list.
        peers: GUN_RELAYS,
        graphKey: 'swarm-space/torrent',
        // Its own sockets: a failed mesh send can put piece bytes on Gun, so
        // torrent traffic does not share coordination's relay connections.
        trafficClass: 'torrent',
      });
      // Owned from creation, so a stop during start releases it.
      this.torrentGunRelay?.stop();
      this.torrentGunRelay = gun;
      await gun.start({ peerId: this.peerId });
      if (!isCurrent() || this.torrentGunRelay !== gun) {
        // Overtaken while starting; whoever replaced or stopped us released it already
        // unless it is still ours, in which case release it now.
        if (this.torrentGunRelay === gun) { this.torrentGunRelay = null; gun.stop(); }
        return;
      }
      swarm.attachGunRelay(gun);
      console.log('[SwarmMesh] 🔗 Gun relay wired to TorrentSwarm');
    } catch (err) {
      console.warn('[SwarmMesh] Gun relay attach failed:', err);
      if (gun && this.torrentGunRelay === gun) { this.torrentGunRelay = null; gun.stop(); }
    }
  }

  /** Stop the torrent subsystem, its media coin runtime and its Gun relay. Idempotent. */
  private stopTorrentSwarm(): void {
    this.torrentGeneration++;
    this.torrentStarting = false;
    const relay = this.torrentGunRelay;
    this.torrentGunRelay = null;
    if (relay) { try { relay.stop(); } catch { /* ignore */ } }
    if (this.torrentSwarmInstance) {
      this.torrentSwarmInstance.stop();
      this.torrentSwarmInstance = null;
      import('@/lib/blockchain/mediaCoinRuntime')
        .then(({ stopMediaCoinRuntime }) => stopMediaCoinRuntime())
        .catch(() => {});
      console.log('[SwarmMesh] 🌊 TorrentSwarm stopped');
    }
  }

  getTorrentSwarm(): import('./torrentSwarm.standalone').TorrentSwarm | null {
    return this.torrentSwarmInstance;
  }

  // ═══════════════════════════════════════════════════════════════════
  // DELETE / RESEED — Exposed to dashboard
  // ═══════════════════════════════════════════════════════════════════

  async deleteFile(fileId: string): Promise<boolean> {
    // Remove from TorrentSwarm in-memory state
    if (this.torrentSwarmInstance) {
      // Try to find manifest by fileId (torrent manifests use their own IDs)
      const allManifests = this.torrentSwarmInstance.getAllManifests();
      for (const m of allManifests) {
        if (m.id === fileId || m.name === fileId) {
          this.torrentSwarmInstance.remove(m.id);
        }
      }
    }

    // Remove file prefs
    const prefs = this.loadFilePrefs();
    delete prefs[fileId];
    this._filePrefs = prefs;
    this.saveFilePrefs();

    // Cancel any pending asset retries
    const retryTimer = this.assetRetryTimers.get(fileId);
    if (retryTimer) {
      clearTimeout(retryTimer);
      this.assetRetryTimers.delete(fileId);
      this.assetRetryAttempts.delete(fileId);
    }

    // Delete from IndexedDB (manifest + chunks)
    try {
      const { deleteManifest } = await import('../fileEncryption');
      await deleteManifest(fileId);
      console.log(`[SwarmMesh] 🗑️ Deleted file ${fileId} from IndexedDB`);
      return true;
    } catch (err) {
      console.warn('[SwarmMesh] Failed to delete file from IndexedDB:', err);
      return false;
    }
  }

  /**
   * Clear every incomplete media transfer that is not moving right now:
   * cancel its retry, take it out of the pull line and drop the manifest and
   * partial chunks. Complete files, the file being pulled, ignored files and
   * coin-engraved files are kept. A post that still needs its media pulls it
   * again later from a peer that actually has it.
   */
  async flushStuckTransfers(): Promise<{ flushed: number; kept: number }> {
    const list = await this.getFileTransferList();
    // Waiting work lives in several places: stored manifests, the pull line
    // (which can hold files whose manifest isn't fetched yet), retry timers
    // and the offline parking lot.
    const ids = new Set<string>();
    for (const f of list) if (f.percent < 100) ids.add(f.fileId);
    for (const e of this.assetPullQueue) ids.add(e.manifestId);
    for (const id of this.assetRetryTimers.keys()) ids.add(id);
    for (const id of this.pendingAssetQueue.keys()) ids.add(id);

    let flushed = 0;
    let kept = 0;
    const flushedSet = getFlushedAssets();
    const targets: string[] = [];
    for (const id of ids) {
      if (this.getFilePref(id).ignored) continue;
      if (this.activeAssetPull === id) { kept++; continue; }
      targets.push(id);
      flushedSet.add(id);
    }
    // Mark first, so callers resumed by the cancelled pulls below don't
    // schedule a fresh retry.
    saveFlushedAssets(flushedSet);

    // 1. In-memory cleanup first, all synchronous. Callers resumed by the
    //    cancelled pulls see the flushed mark and stop (ensureManifestAndChunks
    //    returns at once for flushed ids), so nothing cascades back in.
    const targetSet = new Set(targets);
    const cancelled = this.assetPullQueue.filter((e) => targetSet.has(e.manifestId));
    this.assetPullQueue = this.assetPullQueue.filter((e) => !targetSet.has(e.manifestId));
    for (const id of targets) {
      this.assetPulls.delete(id);
      this.clearAssetRetry(id);
      this.pendingAssetQueue.delete(id);
    }
    const prefs = this.loadFilePrefs();
    let prefsChanged = false;
    for (const id of targets) if (prefs[id]) { delete prefs[id]; prefsChanged = true; }
    if (prefsChanged) { this._filePrefs = prefs; this.saveFilePrefs(); }
    for (const e of cancelled) e.resolve({ changed: false, complete: false });

    // 2. One IndexedDB transaction for every manifest and its chunks, instead
    //    of two per file (hundreds of files made the page hang).
    const { deleted, engraved } = await this.deleteManifestsBatch(targets);
    flushed += deleted;
    kept += engraved.length;
    for (const id of engraved) clearFlushedAsset(id);

    // Torrents that are waiting, paused or failed go too; the one downloading stays.
    const swarm = this.torrentSwarmInstance;
    if (swarm) {
      for (const p of swarm.getAllProgress()) {
        if (p.state === 'queued' || p.state === 'paused' || p.state === 'error' || p.state === 'idle') {
          swarm.remove(p.manifestId);
          flushed++;
        }
      }
    }
    console.log(`[SwarmMesh] 🧹 Flushed ${flushed} stuck transfer(s), kept ${kept}`);
    return { flushed, kept };
  }

  /** Delete many manifests and their chunks in one transaction. Engraved (coin-bound) files are left alone. */
  private async deleteManifestsBatch(ids: string[]): Promise<{ deleted: number; engraved: string[] }> {
    if (ids.length === 0) return { deleted: 0, engraved: [] };
    const db = await this.openDB();
    try {
      const stores = ['manifests', 'chunks'].filter((n) => db.objectStoreNames.contains(n));
      if (!stores.includes('manifests')) return { deleted: 0, engraved: [] };
      return await new Promise((resolve) => {
        const tx = db.transaction(stores, 'readwrite');
        const manifests = tx.objectStore('manifests');
        const chunks = stores.includes('chunks') ? tx.objectStore('chunks') : null;
        let deleted = 0;
        const engraved: string[] = [];
        for (const id of ids) {
          const req = manifests.get(id);
          req.onsuccess = () => {
            const m = req.result as { chunks?: unknown; _coinId?: string } | undefined;
            if (m?._coinId) { engraved.push(id); return; }
            if (m && chunks && Array.isArray(m.chunks)) {
              for (const ref of m.chunks) if (typeof ref === 'string') chunks.delete(ref);
            }
            if (m) manifests.delete(id);
            deleted++;
          };
        }
        tx.oncomplete = () => resolve({ deleted, engraved });
        tx.onerror = () => resolve({ deleted: 0, engraved });
        tx.onabort = () => resolve({ deleted: 0, engraved });
      });
    } finally {
      db.close();
    }
  }

  async reseedFile(fileId: string): Promise<void> {
    // First, unflag seedingPaused on the manifest in IndexedDB
    try {
      const db = await this.openDB();
      if (db.objectStoreNames.contains('manifests')) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction('manifests', 'readwrite');
          const store = tx.objectStore('manifests');
          const req = store.get(fileId);
          req.onsuccess = () => {
            const record = req.result as Record<string, unknown> | undefined;
            if (record && record.seedingPaused) {
              delete record.seedingPaused;
              delete record.pausedAt;
              store.put(record);
              console.log(`[SwarmMesh] ♻️ Unpaused manifest ${fileId} for re-seed`);
            }
            resolve();
          };
          req.onerror = () => resolve();
          tx.oncomplete = () => db.close();
        });
      } else {
        db.close();
      }
    } catch { /* best effort */ }

    if (!this.torrentSwarmInstance) {
      console.warn('[SwarmMesh] Cannot reseed — TorrentSwarm not running');
      return;
    }
    const allManifests = this.torrentSwarmInstance.getAllManifests();
    for (const m of allManifests) {
      if (m.id === fileId || m.name === fileId) {
        const result = await this.torrentSwarmInstance.reseed(m.id);
        if (result) {
          this.emitAlert(`Re-seeded "${m.name}" with ${result.totalChunks} chunks`, 'info');
        }
        return;
      }
    }
    console.warn(`[SwarmMesh] File "${fileId}" not found in TorrentSwarm for reseed`);
  }

  // ═══════════════════════════════════════════════════════════════════
  // AUTO RE-SEED — Migrate legacy files to 1 MiB chunk standard
  // ═══════════════════════════════════════════════════════════════════

  private autoReseedLegacyFiles(): void {
    if (!this.torrentSwarmInstance) return;
    const ts = this.torrentSwarmInstance;
    const allManifests = ts.getAllManifests();
    if (allManifests.length === 0) return;

    console.log(`[SwarmMesh] 🔄 Checking ${allManifests.length} file(s) for legacy chunk migration…`);

    let reseedQueue: Array<{ id: string; name: string; currentChunks: number; expectedChunks: number }> = [];

    for (const m of allManifests) {
      const size = (m as unknown as Record<string, unknown>).size as number | undefined;
      if (!size || size <= 0) continue;
      const expectedChunks = Math.max(1, Math.ceil(size / 1_048_576));
      if (m.totalChunks !== expectedChunks) {
        reseedQueue.push({
          id: m.id,
          name: m.name,
          currentChunks: m.totalChunks,
          expectedChunks,
        });
      }
    }

    if (reseedQueue.length === 0) {
      console.log('[SwarmMesh] ✅ All files already use 1 MiB chunk standard');
      return;
    }

    console.log(`[SwarmMesh] 🔄 Auto re-seeding ${reseedQueue.length} legacy file(s)…`);

    // Process sequentially with delays to avoid UI freezing
    const processNext = async (index: number) => {
      if (index >= reseedQueue.length || !this.torrentSwarmInstance) return;
      const item = reseedQueue[index];
      try {
        const result = await this.torrentSwarmInstance.reseed(item.id);
        if (result) {
          console.log(`[SwarmMesh] ✅ Re-seeded "${item.name}": ${item.currentChunks} → ${result.totalChunks} chunks`);
          this.emitAlert(`Auto re-seeded "${item.name}" (${item.currentChunks}→${result.totalChunks} chunks)`, 'info');
        }
      } catch (err) {
        console.warn(`[SwarmMesh] ⚠️ Failed to re-seed "${item.name}":`, err);
      }
      // Small delay between files to keep UI responsive
      setTimeout(() => processNext(index + 1), 500);
    };

    // Start after a 2s delay to let the TorrentSwarm fully initialize
    setTimeout(() => processNext(0), 2000);
  }



  addTransaction(actionType: string, _target: string, meta: Record<string, unknown>, txId = `tx-${now()}-${Math.random().toString(36).slice(2, 6)}`): string {
    console.log(`[SwarmMesh] ⛓️ TX: ${actionType} (${txId})`);
    this.broadcastInternal({ type: networkScoped('blockchain-tx'), txId, actionType, meta });
    return txId;
  }

  async send(channel: string, peerId: string, payload: unknown): Promise<boolean> {
    const conn = this.connections.get(peerId);
    if (!conn) return this.relaySend(peerId, { type: `channel:${channel}`, payload, from: this.peerId });
    try {
      conn.send(JSON.stringify({ type: `channel:${channel}`, payload, from: this.peerId }));
      return true;
    } catch { return false; }
  }

  /**
   * Bytes waiting to go out to a peer: the browser's data-channel buffer
   * plus PeerJS's own send queue. Bulk senders (torrents) hold back while
   * this is high so chat, signaling and calls are not stuck behind them.
   */
  getBufferedAmount(peerId: string): number {
    const conn = this.connections.get(peerId) as (import('peerjs').DataConnection & { bufferSize?: number }) | undefined;
    if (!conn) return 0;
    const channelBuffered = conn.dataChannel?.bufferedAmount ?? 0;
    // PeerJS chunks large strings and queues them itself once the channel is full.
    const peerjsQueued = typeof conn.bufferSize === 'number' ? conn.bufferSize * 16 * 1024 : 0;
    return channelBuffered + peerjsQueued;
  }

  broadcast(channel: string, payload: unknown): void {
    for (const peerId of this.getConnectedPeerIds()) {
      void this.send(channel, peerId, payload);
    }
    for (const peerId of this.stallTracker.relayedPeerIds()) {
      if (!this.connections.has(peerId)) void this.send(channel, peerId, payload);
    }
  }

  private channelHandlers = new Map<string, Set<(peerId: string, payload: unknown) => void>>();

  onMessage(channel: string, handler: (peerId: string, payload: unknown) => void): () => void {
    if (!this.channelHandlers.has(channel)) this.channelHandlers.set(channel, new Set());
    this.channelHandlers.get(channel)!.add(handler);
    return () => { this.channelHandlers.get(channel)?.delete(handler); };
  }

  // ═══════════════════════════════════════════════════════════════════
  // INDEXEDDB BRIDGE
  // ═══════════════════════════════════════════════════════════════════

  /**
   * Broadcast attachment manifest metadata so peers can request chunks on-demand.
   */
  private async broadcastFileDataForPost(manifestIds: string[]): Promise<void> {
    try {
      const db = await this.openDB();
      for (const fileId of manifestIds) {
        if (!db.objectStoreNames.contains('manifests')) continue;
        const manifest = await new Promise<Record<string, unknown> | null>(resolve => {
          const tx = db.transaction('manifests', 'readonly');
          const req = tx.objectStore('manifests').get(fileId);
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => resolve(null);
        });
        if (!manifest) continue;

        // Broadcast manifest only; peers pull chunks individually to avoid large payload failures.
        this.broadcastInternal({
          type: 'file-manifest',
          manifest,
          fileId,
        });
        console.log(`[SwarmMesh] 📎 Broadcast file manifest ${fileId}`);
      }
      db.close();
    } catch (err) {
      console.warn('[SwarmMesh] Failed to broadcast file manifest:', err);
    }
  }

  private async openDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(APP_DB_NAME);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private async loadPostsFromDB(): Promise<void> {
    try {
      const db = await this.openDB();
      if (!db.objectStoreNames.contains('posts')) { db.close(); return; }
      const tx = db.transaction('posts', 'readonly');
      const req = tx.objectStore('posts').getAll();
      await new Promise<void>((resolve, reject) => {
        req.onsuccess = () => {
          const posts = req.result as Array<{ id: string; author?: string; createdAt?: string; [key: string]: unknown }>;
          let n = 0;
          for (const post of posts) {
            if (!post.id || this.contentStore.has(post.id) || isPostUnsupported(post.id) || isAuthorBlocked(post.author)) continue;
            // Private-cell and local-only posts never join the main mesh store.
            if (post._localOnly === true || typeof post._cellScope === 'string' || isPrivateProjectContent(post)) continue;
            this.contentStore.set(post.id, {
              id: post.id, type: 'post', data: post,
              author: post.author ?? 'unknown',
              timestamp: post.createdAt ? new Date(post.createdAt).getTime() : Date.now(),
              hash: `${post.id}-${post.createdAt ?? Date.now()}`,
            });
            n++;
          }
          console.log(`[SwarmMesh] 📂 Loaded ${n} posts from IndexedDB`);
          this.emitContentChange();
          resolve();
        };
        req.onerror = () => reject(req.error);
      });
      db.close();
    } catch (err) {
      console.warn('[SwarmMesh] DB load error:', err);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // AUTHOR PROOFS (src/lib/p2p/authorProof.ts owns the rules)
  // ═══════════════════════════════════════════════════════════════════

  private watchingOwnProofs = false;

  /** Sign the member's own unsigned work now, and again whenever their key comes back. */
  private watchOwnProofs(): void {
    void this.shareOwnProofs();
    if (this.watchingOwnProofs || typeof window === 'undefined') return;
    this.watchingOwnProofs = true;
    for (const name of ['wallet-lock-changed', 'user-login']) window.addEventListener(name, () => void this.shareOwnProofs());
  }

  private async shareOwnProofs(): Promise<void> {
    try {
      for (const { kind, item } of await proveOwnContent()) {
        if (item._localOnly === true) continue;
        const held = this.contentStore.get(kind === 'project' ? `project:${String(item.id)}` : String(item.id));
        if (held) held.data = item;
        if (kind === 'post') this.broadcastNewPost(item);
        else if (kind === 'comment') this.broadcastComment(item);
        else this.broadcastProject(item);
      }
    } catch (err) {
      console.warn('[SwarmMesh] signing own content failed', err);
    }
  }

  /**
   * Store a peer's item once its author checks out. The relay copy follows:
   * this node only passes on what it would keep itself.
   */
  private async storeIncoming(
    kind: AuthoredKind, incoming: Record<string, unknown>, prepare?: Parameters<typeof storeFromPeer>[2],
  ): Promise<{ stored: Record<string, unknown> | null; held: Record<string, unknown> | null }> {
    const result = await storeFromPeer(kind, incoming, prepare);
    const id = String(incoming.id);
    const key = kind === 'project' ? `project:${id}` : id;
    const relay = this.contentStore.get(key);
    if (relay && result.held && !isPrivateProjectContent(result.held)) relay.data = result.held;
    else if (relay && this.contentStore.delete(key)) this.emitContentChange();
    return result;
  }

  private normalizeBlogFlags(postData: Record<string, unknown>): Record<string, unknown> {
    const normalized = { ...postData };
    const explicit = normalized.blogClassification;
    const explicitIsBlog = explicit === 'blog' || explicit === 'book';
    const content = typeof normalized.content === 'string' ? normalized.content : '';
    const charCount = content.length;
    const hasLinks = /https?:\/\/[^\s]+|www\.[^\s]+/i.test(content);
    const manifestIds = Array.isArray(normalized.manifestIds)
      ? normalized.manifestIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    const type = typeof normalized.type === 'string' ? normalized.type : 'text';
    const hasMedia = manifestIds.length > 0 || type === 'image' || type === 'video' || type === 'file';
    const isBook = explicit === 'book' || charCount >= 250_000;
    const shouldBeBlog = isBook || (charCount >= 1_000 && (hasMedia || hasLinks || charCount >= 3_000));

    if (!explicitIsBlog && !shouldBeBlog) {
      return normalized;
    }

    normalized.blogClassification = isBook ? 'book' : 'blog';
    normalized.blogLocked = true;
    return normalized;
  }

  private pendingNotices = new Set<string>();

  /**
   * Fire a window "something changed" event once for a burst of writes.
   * A joining peer can hand us hundreds of posts, and every feed, card and
   * wall billboard reloads from IndexedDB on each event; one per post made
   * the page stall while they arrived.
   */
  private notifySoon(eventName: string): void {
    if (this.pendingNotices.has(eventName)) return;
    this.pendingNotices.add(eventName);
    setTimeout(() => {
      this.pendingNotices.delete(eventName);
      // The page (or a test's window) may have gone while this waited.
      if (typeof window === 'undefined') return;
      window.dispatchEvent(new Event(eventName));
    }, NOTICE_COALESCE_MS);
  }

  private async writePostToDB(postData: Record<string, unknown>, sourcePeerId?: string): Promise<void> {
    try {
      if (!postData.id) return;
      // Tombstoned, or its author faded here and we did not favorite it: don't store.
      const lc = await this.attachContentLifecycle();
      if (lc && !(await lc.shouldAcceptIncomingPost(postData as { id?: string; author?: string }))) {
        if (this.contentStore.delete(String(postData.id))) this.emitContentChange();
        return;
      }
      const { stored, held } = await this.storeIncoming('post', this.normalizeBlogFlags(postData), (settled, before) => ({
        // A copy of a post first made on this device stays marked as its own.
        ...settled, _origin: before ? before._origin ?? 'synced' : settled._origin ?? 'synced',
      }));

      const manifestIds = Array.isArray(held?.manifestIds)
        ? held.manifestIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
      if (manifestIds.length > 0) {
        void this.ensurePostAssets(manifestIds, sourcePeerId);
      }

      if (stored) {
        console.log(`[SwarmMesh] 💾 Upserted post ${String(stored.id)} in IndexedDB (origin=${String(stored._origin)})`);
        this.notifySoon('p2p-posts-updated');

        // Trigger entity voice evaluation for new synced posts
        if (stored._origin === 'synced' && !isPrivateProjectContent(stored)) {
          window.dispatchEvent(new CustomEvent('p2p-entity-voice-evaluate', { detail: stored }));
        }

        // If this post carries stream metadata, notify the streaming layer
        // so peers can hydrate the room and show Join controls
        const streamMeta = stored.stream as Record<string, unknown> | undefined;
        if (streamMeta && typeof streamMeta === 'object' && streamMeta.roomId) {
          window.dispatchEvent(new CustomEvent('p2p-stream-post-received', { detail: stored }));
        }
      }
    } catch (err) {
      console.warn('[SwarmMesh] DB write error:', err);
    }
  }

  private async writeCommentToDB(commentData: Record<string, unknown>): Promise<void> {
    try {
      if (!commentData.id) return;
      // Comments on deleted posts or by deleted accounts stay deleted.
      const lc = await this.attachContentLifecycle();
      if (lc && !(await lc.shouldAcceptIncomingComment(commentData))) {
        if (this.contentStore.delete(String(commentData.id))) this.emitContentChange();
        return;
      }
      const { stored } = await this.storeIncoming('comment', commentData);
      if (stored) {
        console.log(`[SwarmMesh] 💾 Saved comment ${commentData.id} to IndexedDB`);
        this.notifySoon('p2p-comments-updated');
      }
    } catch (err) {
      console.warn('[SwarmMesh] Comment DB write error:', err);
    }
  }

  private async writeProjectToDB(projectData: Record<string, unknown>): Promise<void> {
    try {
      const id = projectData.id as string;
      if (!id) return;
      const { stored } = await this.storeIncoming('project', projectData);
      if (stored) {
        notePrivateProjectRoom(stored);
        console.log(`[SwarmMesh] 💾 Upserted project ${id} in IndexedDB`);
        window.dispatchEvent(new Event('p2p-projects-updated'));
      }
    } catch (err) {
      console.warn('[SwarmMesh] Project DB write error:', err);
    }
  }

  private clearPendingAssetRequests(): void {
    for (const pending of this.pendingAssetRequests.values()) {
      clearTimeout(pending.timeoutId);
      pending.resolve(null);
    }
    this.pendingAssetRequests.clear();
  }

  private clearAssetRetry(manifestId: string): void {
    const timer = this.assetRetryTimers.get(manifestId);
    if (timer) {
      clearTimeout(timer);
      this.assetRetryTimers.delete(manifestId);
    }
    this.assetRetryAttempts.delete(manifestId);
  }

  private clearAssetRetryTimers(): void {
    for (const timer of this.assetRetryTimers.values()) {
      clearTimeout(timer);
    }
    this.assetRetryTimers.clear();
    this.assetRetryAttempts.clear();
    this.pendingAssetQueue.clear();
  }

  private scheduleAssetRetry(manifestId: string, sourcePeerId?: string): void {
    if (this.assetRetryTimers.has(manifestId)) {
      return;
    }

    // Skip if previously exhausted (persisted across refreshes) or flushed
    if (getExhaustedRetries().has(manifestId) || getFlushedAssets().has(manifestId)) {
      return;
    }

    // Soft-retry: while the mesh is offline, park the request instead of
    // burning attempts against dead peers. drainPendingAssetQueue() picks
    // it up as soon as any connection lands.
    if (this.connections.size === 0) {
      if (!this.pendingAssetQueue.has(manifestId)) {
        this.pendingAssetQueue.set(manifestId, sourcePeerId);
      }
      return;
    }

    const attempt = (this.assetRetryAttempts.get(manifestId) ?? 0) + 1;
    if (attempt > ASSET_RETRY_MAX_ATTEMPTS) {
      console.warn(`[SwarmMesh] ⚠️ Exhausted asset retries for ${manifestId}`);
      this.assetRetryAttempts.delete(manifestId);
      markRetryExhausted(manifestId);
      return;
    }

    this.assetRetryAttempts.set(manifestId, attempt);
    const timer = setTimeout(() => {
      this.assetRetryTimers.delete(manifestId);
      // Connection may have dropped while the timer was pending — re-check.
      if (this.connections.size === 0) {
        this.pendingAssetQueue.set(manifestId, sourcePeerId);
        return;
      }
      void this.ensurePostAssets([manifestId], sourcePeerId);
    }, ASSET_RETRY_INTERVAL_MS);
    this.assetRetryTimers.set(manifestId, timer);
  }

  /** Fire parked retries once at least one peer is connected. */
  private drainPendingAssetQueue(): void {
    if (this.pendingAssetQueue.size === 0) return;
    if (this.connections.size === 0) return;
    const drained = Array.from(this.pendingAssetQueue.entries());
    this.pendingAssetQueue.clear();
    for (const [manifestId, sourcePeerId] of drained) {
      this.scheduleAssetRetry(manifestId, sourcePeerId);
    }
  }

  /** Connected peers that haven't failed to serve this file recently. */
  private peersWorthAsking(manifestId: string): string[] {
    const asked = this.assetAskedAt.get(manifestId);
    const cutoff = Date.now() - ASSET_REASK_MS;
    return [...this.connections.keys()].filter((peerId) => (asked?.get(peerId) ?? 0) <= cutoff);
  }

  private assetWaitReason(manifestId: string): AssetWaitReason {
    if (this.connections.size === 0) return 'offline';
    if (this.assetRetryTimers.has(manifestId)) return 'soon';
    return this.peersWorthAsking(manifestId).length > 0 ? 'soon' : 'no-source';
  }

  /**
   * Go back to files this device holds only part of. Post sync asks for a
   * post's media only when the post itself arrives, and gives up after a
   * burst of tries, so without this a file left unfinished by a reload or a
   * lost peer was never asked for again. Each file is tried once per
   * connected peer, then again every ASSET_REASK_MS, one file at a time.
   */
  private async resumeUnfinishedFiles(): Promise<void> {
    if (this.resumingFiles || this.connections.size === 0) return;
    const newPeer = [...this.connections.keys()].some((id) => !this.lastResumePeers.has(id));
    if (!newPeer && Date.now() - this.lastResumeScanAt < ASSET_RESUME_SCAN_MS) return;
    this.resumingFiles = true;
    this.lastResumeScanAt = Date.now();
    this.lastResumePeers = new Set(this.connections.keys());
    try {
      const flushed = getFlushedAssets();
      const waiting = (await this.getFileTransferList()).filter((f) =>
        f.percent < 100 && f.waitingFor === 'soon' && !f.transferState && !f.retrying && !flushed.has(f.fileId));
      let changed = false;
      for (const { fileId } of waiting.sort((a, b) => Number(b.prefs.hostFirst) - Number(a.prefs.hostFirst) || a.size - b.size)) {
        // Things may have moved on while earlier files had their turn.
        if (this.connections.size === 0) break;
        if (this.isFileBlocked(fileId) || this.assetRetryTimers.has(fileId)) continue;
        if (getFlushedAssets().has(fileId) || this.peersWorthAsking(fileId).length === 0) continue;
        const result = await this.ensureManifestAndChunks(fileId);
        changed = result.changed || changed;
        if (result.complete) this.finishAssetPull(fileId);
        void this.emitTransferProgress(fileId);
      }
      if (changed) this.notifySoon('p2p-posts-updated');
    } catch (err) {
      console.warn('[SwarmMesh] Resuming unfinished files failed:', err);
    } finally {
      this.resumingFiles = false;
    }
  }

  /** Every piece is here: stop retrying and let others fetch the file from us. */
  private finishAssetPull(manifestId: string): void {
    this.assetAskedAt.delete(manifestId);
    this.clearAssetRetry(manifestId);
    clearRetryExhausted(manifestId);
    this.announceSeeding(manifestId);
  }

  /** Remember which of the peers just asked couldn't serve the file. */
  private noteAssetAsked(manifestId: string, askedPeers: string[], complete: boolean): void {
    if (complete) { this.assetAskedAt.delete(manifestId); return; }
    const asked = this.assetAskedAt.get(manifestId) ?? new Map<string, number>();
    for (const peerId of askedPeers) {
      // A peer lost on the way never had its say: ask it again once it is back.
      if (this.connections.has(peerId)) asked.set(peerId, Date.now());
      else asked.delete(peerId);
    }
    this.assetAskedAt.set(manifestId, asked);
  }

  /**
   * A piece is about 1.4 MB on the wire, so a slow link can need longer than
   * the ask waits. Keep the late piece instead of asking for it forever.
   */
  private async keepLateChunk(message: Record<string, unknown>, requestId: string): Promise<void> {
    const ask = this.lateChunkAsks.get(requestId);
    if (!ask) return;
    this.lateChunkAsks.delete(requestId);
    const chunk = message.chunk as StoredChunkLike | undefined;
    if (message.found !== true || chunk?.ref !== ask.chunkRef) return;
    try {
      // Flushed or deleted since it was asked for: nothing left to put it in.
      if (!(await this.getManifestFromDB(ask.manifestId))) return;
      if (!(await this.saveChunkToDB(chunk))) return;
    } catch { return; }
    this._assetSyncCounters.chunksPulled++;
    // This peer does serve, only slowly: let its files have another turn.
    const from = typeof message.from === 'string' ? message.from : '';
    for (const asked of this.assetAskedAt.values()) asked.delete(from);
    this.lastResumeScanAt = 0;

    // The pull has already ended, so what it does for a finished file is done here.
    const file = (await this.getFileTransferList()).find((f) => f.fileId === ask.manifestId);
    if (file?.percent === 100) this.finishAssetPull(ask.manifestId);
    void this.emitTransferProgress(ask.manifestId);
    this.notifySoon('p2p-posts-updated');
  }

  private createAssetRequestId(): string {
    return `asset-${now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private getAssetCandidatePeers(sourcePeerId?: string): string[] {
    const ordered: string[] = [];
    if (sourcePeerId && this.connections.has(sourcePeerId)) {
      ordered.push(sourcePeerId);
    }
    // The peer that announced the file stays first; everyone else is asked
    // along the lowest-resistance synaptic path (smooth, fast, not busy).
    const rest = [...this.connections.keys()].filter((peerId) => peerId !== sourcePeerId);
    ordered.push(...this.rankPeersBySynapticPath(rest));
    return ordered;
  }

  /** A torrent piece ask was answered or failed: teaches the dispatch weights. */
  noteSourceOutcome(peerId: string, elapsedMs: number, ok: boolean): void {
    recordSourceOutcome(peerId, elapsedMs, ok, Date.now(), this.peerData.get(peerId)?.avgRttMs ?? null);
  }

  /**
   * Order open links by synaptic resistance (`synapticDispatch.ts`), using
   * our own measured RTTs first. Ordering only: nothing is added or dropped.
   */
  rankPeersBySynapticPath(peerIds: readonly string[]): string[] {
    if (peerIds.length < 2) return [...peerIds];
    try {
      return rankBySynapticPath(peerIds, { rttOf: (id) => this.peerData.get(id)?.avgRttMs ?? null });
    } catch {
      return [...peerIds];
    }
  }

  private async sendAssetRequest(
    peerId: string,
    payload: Record<string, unknown>,
    expectedType: PendingAssetRequest['expectedType'],
    chunkOf?: string,
  ): Promise<Record<string, unknown> | null> {
    const conn = this.connections.get(peerId);
    if (!conn || conn.open !== true) {
      return null;
    }

    const requestId = this.createAssetRequestId();
    const askedAt = Date.now();
    // Every answer (or silence) teaches the synaptic dispatch weights.
    const learn = (ok: boolean) => recordSourceOutcome(peerId, Date.now() - askedAt, ok, Date.now(), this.peerData.get(peerId)?.avgRttMs ?? null);
    return new Promise((resolve) => {
      const timeoutId = setTimeout(() => {
        const pending = this.pendingAssetRequests.get(requestId);
        if (!pending) {
          return;
        }
        this.pendingAssetRequests.delete(requestId);
        if (chunkOf && typeof payload.chunkRef === 'string') {
          this.lateChunkAsks.set(requestId, { chunkRef: payload.chunkRef, manifestId: chunkOf });
          setTimeout(() => this.lateChunkAsks.delete(requestId), LATE_CHUNK_GRACE_MS);
        }
        learn(false);
        pending.resolve(null);
      }, ASSET_REQUEST_TIMEOUT_MS);

      this.pendingAssetRequests.set(requestId, {
        resolve: (message) => {
          if (message) learn(true);
          resolve(message);
        },
        timeoutId,
        expectedType,
      });

      try {
        conn.send(JSON.stringify({
          ...payload,
          requestId,
          from: this.peerId,
        }));
      } catch {
        clearTimeout(timeoutId);
        this.pendingAssetRequests.delete(requestId);
        resolve(null);
      }
    });
  }

  private resolveAssetRequest(message: Record<string, unknown>): void {
    const requestId = typeof message.requestId === 'string' ? message.requestId : null;
    const type = typeof message.type === 'string' ? message.type : null;
    if (!requestId || !type) {
      return;
    }

    const pending = this.pendingAssetRequests.get(requestId);
    if (!pending && type === 'chunk-response') {
      void this.keepLateChunk(message, requestId);
      return;
    }
    if (!pending || pending.expectedType !== type) {
      return;
    }

    clearTimeout(pending.timeoutId);
    this.pendingAssetRequests.delete(requestId);
    pending.resolve(message);
  }

  private async getManifestFromDB(fileId: string): Promise<StoredManifestLike | null> {
    const db = await this.openDB();
    try {
      if (!db.objectStoreNames.contains('manifests')) {
        return null;
      }
      return await new Promise<StoredManifestLike | null>((resolve) => {
        const tx = db.transaction('manifests', 'readonly');
        const req = tx.objectStore('manifests').get(fileId);
        req.onsuccess = () => resolve((req.result as StoredManifestLike | null) ?? null);
        req.onerror = () => resolve(null);
      });
    } finally {
      db.close();
    }
  }

  private async saveManifestToDB(manifest: StoredManifestLike): Promise<boolean> {
    const fileId = typeof manifest.fileId === 'string' ? manifest.fileId : null;
    if (!fileId) {
      return false;
    }
    // Peers re-broadcast post manifests on every sync; without this a flushed
    // file is back in the Transfers list within seconds. Opening the post or
    // a seeder announce lifts the flag before pulling, so those still save.
    if (getFlushedAssets().has(fileId)) {
      return false;
    }

    const db = await this.openDB();
    try {
      if (!db.objectStoreNames.contains('manifests')) {
        return false;
      }

      const existing = await new Promise<StoredManifestLike | null>((resolve) => {
        const tx = db.transaction('manifests', 'readonly');
        const req = tx.objectStore('manifests').get(fileId);
        req.onsuccess = () => resolve((req.result as StoredManifestLike | null) ?? null);
        req.onerror = () => resolve(null);
      });

      const shouldWrite = !existing || (!existing.fileKey && Boolean(manifest.fileKey));
      if (!shouldWrite) {
        return false;
      }

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('manifests', 'readwrite');
        tx.objectStore('manifests').put(manifest);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } finally {
      db.close();
    }
  }

  private async getChunkFromDB(chunkRef: string): Promise<StoredChunkLike | null> {
    const db = await this.openDB();
    try {
      if (!db.objectStoreNames.contains('chunks')) {
        return null;
      }
      return await new Promise<StoredChunkLike | null>((resolve) => {
        const tx = db.transaction('chunks', 'readonly');
        const req = tx.objectStore('chunks').get(chunkRef);
        req.onsuccess = () => resolve((req.result as StoredChunkLike | null) ?? null);
        req.onerror = () => resolve(null);
      });
    } finally {
      db.close();
    }
  }

  /** The pieces not here yet. Looks up keys only: a piece is over a megabyte. */
  private async missingChunks(chunkRefs: string[]): Promise<string[]> {
    if (chunkRefs.length === 0) return [];
    const db = await this.openDB();
    try {
      if (!db.objectStoreNames.contains('chunks')) return chunkRefs;
      const store = db.transaction('chunks', 'readonly').objectStore('chunks');
      const here = await Promise.all(chunkRefs.map((ref) => new Promise<boolean>((resolve) => {
        const req = store.getKey(ref);
        req.onsuccess = () => resolve(req.result !== undefined);
        req.onerror = () => resolve(false);
      })));
      return chunkRefs.filter((_, i) => !here[i]);
    } finally {
      db.close();
    }
  }

  private async saveChunkToDB(chunk: StoredChunkLike): Promise<boolean> {
    const chunkRef = typeof chunk.ref === 'string' ? chunk.ref : null;
    if (!chunkRef) {
      return false;
    }

    const db = await this.openDB();
    try {
      if (!db.objectStoreNames.contains('chunks')) {
        return false;
      }

      const existing = await new Promise<boolean>((resolve) => {
        const tx = db.transaction('chunks', 'readonly');
        const req = tx.objectStore('chunks').getKey(chunkRef);
        req.onsuccess = () => resolve(req.result !== undefined);
        req.onerror = () => resolve(false);
      });

      if (existing) {
        return false;
      }

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('chunks', 'readwrite');
        tx.objectStore('chunks').put(chunk);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } finally {
      db.close();
    }
  }

  private async requestManifestFromPeers(manifestId: string, sourcePeerId?: string): Promise<StoredManifestLike | null> {
    const candidates = this.getAssetCandidatePeers(sourcePeerId);
    for (const peerId of candidates) {
      const response = await this.sendAssetRequest(
        peerId,
        { type: 'manifest-request', manifestId },
        'manifest-response',
      );

      if (!response || response.found !== true) {
        continue;
      }

      const manifest = response.manifest as StoredManifestLike | undefined;
      if (manifest && typeof manifest.fileId === 'string') {
        return manifest;
      }
    }

    return null;
  }

  private async requestChunkFromPeers(chunkRef: string, manifestId: string, sourcePeerId?: string): Promise<StoredChunkLike | null> {
    const candidates = this.getAssetCandidatePeers(sourcePeerId);
    for (const peerId of candidates) {
      const response = await this.sendAssetRequest(
        peerId,
        { type: 'chunk-request', chunkRef },
        'chunk-response',
        manifestId,
      );

      if (!response || response.found !== true) {
        continue;
      }

      const chunk = response.chunk as StoredChunkLike | undefined;
      if (chunk && typeof chunk.ref === 'string') {
        return chunk;
      }
    }

    return null;
  }

  // ── Single-flight media pull queue ────────────────────────────────
  // Post media (manifest + chunks) is pulled one file at a time, FIFO,
  // across every caller: post sync from each peer, retries, seeding
  // announces and on-demand loads. A second ask for a file already queued
  // or in flight shares the same pull instead of starting another. Files
  // someone is looking at (`{ next: true }`) go ahead of all others, in the
  // order they were asked for. A pull steps aside for them between two
  // pieces and carries on later from the pieces it has.
  private assetPulls = new Map<string, Promise<{ changed: boolean; complete: boolean }>>();
  private assetPullQueue: Array<{
    manifestId: string;
    sourcePeerId?: string;
    /** Someone is looking at it. */
    wanted: boolean;
    /** Pieces arrived in an earlier turn. */
    changed: boolean;
    resolve: (r: { changed: boolean; complete: boolean }) => void;
  }> = [];
  private activeAssetPull: string | null = null;
  /** The file being pulled is one someone is looking at. */
  private activePullWanted = false;
  /** How long the last piece took to parse, the measure of this device's speed. */
  private pieceParseMs = 0;

  /** 'active' while a file's chunks are being pulled, 'queued' while it waits its turn. */
  getAssetPullState(fileId: string): 'active' | 'queued' | null {
    if (this.activeAssetPull === fileId) return 'active';
    return this.assetPullQueue.some((e) => e.manifestId === fileId) ? 'queued' : null;
  }

  public ensureManifestAndChunks(
    manifestId: string,
    sourcePeerId?: string,
    opts: { next?: boolean } = {},
  ): Promise<{ changed: boolean; complete: boolean }> {
    // A flushed file is only pulled again when someone opens it (`next`) or
    // a seeder announces it (which lifts the flag first).
    if (getFlushedAssets().has(manifestId)) {
      if (!opts.next) return Promise.resolve({ changed: false, complete: false });
      clearFlushedAsset(manifestId);
    }
    const existing = this.assetPulls.get(manifestId);
    if (existing) {
      if (opts.next) {
        if (this.activeAssetPull === manifestId) this.activePullWanted = true;
        const idx = this.assetPullQueue.findIndex((e) => e.manifestId === manifestId);
        if (idx >= 0 && !this.assetPullQueue[idx].wanted) {
          const [entry] = this.assetPullQueue.splice(idx, 1);
          this.queueAssetPull({ ...entry, wanted: true });
        }
      }
      return existing;
    }

    const run = new Promise<{ changed: boolean; complete: boolean }>((resolve) => {
      this.queueAssetPull({ manifestId, sourcePeerId, wanted: opts.next === true, changed: false, resolve });
    });
    this.assetPulls.set(manifestId, run);
    void this.pumpAssetPulls();
    return run;
  }

  /**
   * Files someone is looking at line up ahead of the rest. One that stepped
   * aside keeps its place: `resumed` puts a background file first among those.
   */
  private queueAssetPull(entry: StandaloneSwarmMesh['assetPullQueue'][number], resumed = false): void {
    const at = entry.wanted || resumed ? this.assetPullQueue.findIndex((e) => !e.wanted) : -1;
    if (at < 0) this.assetPullQueue.push(entry);
    else this.assetPullQueue.splice(at, 0, entry);
  }

  /** Whether the active pull should let a file someone is looking at go first. */
  private shouldStepAside(piecesThisTurn: number): boolean {
    if (!this.assetPullQueue[0]?.wanted) return false;
    return !this.activePullWanted || piecesThisTurn >= ASSET_PULL_TURN_PIECES;
  }

  /** Give the page time back after a piece. Nobody is watching a hidden tab, and its timers crawl. */
  private async restAfterPiece(): Promise<void> {
    if (typeof document === 'undefined' || document.hidden) return;
    const share = this.activePullWanted ? PIECE_REST_WANTED : PIECE_REST_BACKGROUND;
    const rest = Math.min(PIECE_REST_MAX_MS, this.pieceParseMs * PIECE_WORK_PER_PARSE * share);
    if (rest >= 1) await this.sleep(rest);
  }

  private async pumpAssetPulls(): Promise<void> {
    if (this.activeAssetPull !== null) return;
    const entry = this.assetPullQueue.shift();
    if (!entry) return;
    this.activeAssetPull = entry.manifestId;
    this.activePullWanted = entry.wanted;
    let result = { changed: false, complete: false };
    const askedPeers = [...this.connections.keys()];
    try {
      const turn = await this.pullManifestAndChunks(entry.manifestId, entry.sourcePeerId);
      result = { changed: turn.changed || entry.changed, complete: turn.complete };
      if (turn.steppedAside) {
        this.queueAssetPull({ ...entry, wanted: this.activePullWanted, changed: result.changed }, true);
        this.activeAssetPull = null;
        void this.pumpAssetPulls();
        return;
      }
      this.noteAssetAsked(entry.manifestId, askedPeers, result.complete);
    } catch (err) {
      console.warn(`[SwarmMesh] Media pull failed for ${entry.manifestId}:`, err);
    }
    this.activeAssetPull = null;
    this.assetPulls.delete(entry.manifestId);
    entry.resolve(result);
    void this.pumpAssetPulls();
  }

  private async pullManifestAndChunks(
    manifestId: string,
    sourcePeerId?: string
  ): Promise<{ changed: boolean; complete: boolean; steppedAside?: boolean }> {
    // Respect user file preferences
    if (this.isFileBlocked(manifestId)) {
      return { changed: false, complete: false };
    }

    let changed = false;
    let manifest = await this.getManifestFromDB(manifestId);
    let complete = true;

    if (!manifest) {
      const fetchedManifest = await this.requestManifestFromPeers(manifestId, sourcePeerId);
      if (!fetchedManifest) {
        return { changed: false, complete: false };
      }

      manifest = fetchedManifest;
      changed = (await this.saveManifestToDB(fetchedManifest)) || changed;
      console.log(`[SwarmMesh] 📎 Pulled missing manifest ${manifestId}`);
      this._assetSyncCounters.manifestsPulled++;
    }

    const chunkRefs = Array.isArray(manifest.chunks)
      ? manifest.chunks.filter((ref): ref is string => typeof ref === 'string' && ref.length > 0)
      : [];

    const missing = await this.missingChunks(chunkRefs);
    let consecutiveMisses = 0;
    let asked = 0;
    for (const chunkRef of missing) {
      if (this.shouldStepAside(asked)) return { changed, complete: false, steppedAside: true };
      asked++;

      const fetchedChunk = await this.requestChunkFromPeers(chunkRef, manifestId, sourcePeerId);
      if (!fetchedChunk) {
        complete = false;
        // Files are pulled one at a time, so a file nobody can serve right
        // now yields its turn (the retry timer brings it back) instead of
        // timing out chunk after chunk while the rest of the line waits.
        if (++consecutiveMisses >= ASSET_PULL_MAX_CONSECUTIVE_MISSES) break;
        continue;
      }
      consecutiveMisses = 0;

      const saved = await this.saveChunkToDB(fetchedChunk);
      changed = saved || changed;
      if (saved) {
        console.log(`[SwarmMesh] 📦 Pulled missing chunk ${chunkRef}`);
        this._assetSyncCounters.chunksPulled++;
        // Emit incremental progress every few chunks
        if (this._assetSyncCounters.chunksPulled % 3 === 0) {
          void this.emitTransferProgress(manifestId);
        }
      }
      await this.restAfterPiece();
    }

    return { changed, complete };
  }

  private async ensurePostAssets(manifestIds: string[], sourcePeerId?: string): Promise<void> {
    let changed = false;

    // Filter out manifests that have exhausted retries across refreshes
    const exhausted = getExhaustedRetries();
    const flushed = getFlushedAssets();
    const eligible = manifestIds.filter(id => !exhausted.has(id) && !flushed.has(id));
    if (eligible.length === 0) return;

    // Skip manifests we already have complete locally (self-seeded)
    const needsSync: string[] = [];
    for (const id of eligible) {
      const selfSeeded = this.fileSeeders.get(id)?.has(this.peerId);
      if (selfSeeded) {
        // Already complete — no need to fetch or retry
        this.clearAssetRetry(id);
        continue;
      }
      needsSync.push(id);
    }

    if (needsSync.length === 0) return;

    // Sort by priority: starred first, then smallest size first
    const prioritized = await this.prioritizeManifests(needsSync);

    for (const manifestId of prioritized) {
      const result = await this.ensureManifestAndChunks(manifestId, sourcePeerId);
      changed = result.changed || changed;

      if (result.complete) {
        this.finishAssetPull(manifestId);
      } else {
        this.scheduleAssetRetry(manifestId, sourcePeerId);
      }

      // Dispatch progress event for UI
      this.emitTransferProgress(manifestId);
    }

    if (changed && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('p2p-posts-updated'));
    }
  }

  /**
   * Sort manifest IDs by priority:
   *   1. Host-first starred item (only one allowed)
   *   2. Smallest file size first
   */
  private async prioritizeManifests(manifestIds: string[]): Promise<string[]> {
    if (manifestIds.length <= 1) return manifestIds;

    const entries: { id: string; starred: boolean; size: number }[] = [];
    for (const id of manifestIds) {
      const pref = this.getFilePref(id);
      let size = Infinity;
      try {
        const manifest = await this.getManifestFromDB(id);
        if (manifest && typeof (manifest as Record<string, unknown>).size === 'number') {
          size = (manifest as Record<string, unknown>).size as number;
        }
      } catch { /* noop */ }
      entries.push({ id, starred: pref.hostFirst, size });
    }

    entries.sort((a, b) => {
      // Starred items always first
      if (a.starred !== b.starred) return a.starred ? -1 : 1;
      // Then smaller files first
      return a.size - b.size;
    });

    return entries.map(e => e.id);
  }

  /**
   * Once a file is fully downloaded, announce to all peers
   * that we can now seed it — enabling auto-seeding.
   */
  private announceSeeding(manifestId: string): void {
    if (isManifestUnsupported(manifestId) || isContentBurned(manifestId) || !sharesFiles()) return;
    // Track ourselves as a seeder
    if (!this.fileSeeders.has(manifestId)) {
      this.fileSeeders.set(manifestId, new Set());
    }
    this.fileSeeders.get(manifestId)!.add(this.peerId);

    this.broadcastInternal({
      type: 'seeding-available',
      manifestId,
      peerId: this.peerId,
    });
  }

  /**
   * Emit a content-transfer-progress event for UI components (e.g. stream cards).
   */
  private async emitTransferProgress(manifestId: string): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      const manifest = await this.getManifestFromDB(manifestId);
      if (!manifest) return;
      const chunkRefs = Array.isArray(manifest.chunks)
        ? manifest.chunks.filter((r): r is string => typeof r === 'string')
        : [];
      const total = chunkRefs.length;
      if (total === 0) return;

      let received = 0;
      const db = await this.openDB();
      if (db.objectStoreNames.contains('chunks')) {
        const existingKeys = await new Promise<Set<string>>((resolve) => {
          const tx = db.transaction('chunks', 'readonly');
          const req = tx.objectStore('chunks').getAllKeys();
          req.onsuccess = () => {
            const s = new Set<string>();
            for (const k of (req.result ?? [])) {
              if (typeof k === 'string') s.add(k);
            }
            resolve(s);
          };
          req.onerror = () => resolve(new Set());
        });
        received = chunkRefs.filter(r => existingKeys.has(r)).length;
      }
      db.close();

      const mRec = manifest as Record<string, unknown>;
      window.dispatchEvent(new CustomEvent('content-transfer-progress', {
        detail: {
          manifestId,
          fileName: (mRec.originalName as string) ?? manifestId.slice(0, 12),
          mime: (mRec.mime as string) ?? 'unknown',
          totalChunks: total,
          receivedChunks: received,
          percent: Math.round((received / total) * 100),
          size: typeof mRec.size === 'number' ? mRec.size : 0,
          complete: received >= total,
        },
      }));
    } catch { /* noop */ }
  }

  private async handleFileManifest(fromPeerId: string, msg: Record<string, unknown>): Promise<void> {
    const incomingManifest = msg.manifest as StoredManifestLike | undefined;
    const fileIdFromMessage = typeof msg.fileId === 'string' ? msg.fileId : null;
    const manifestFileId = typeof incomingManifest?.fileId === 'string' ? incomingManifest.fileId : null;
    const fileId = fileIdFromMessage ?? manifestFileId;

    if (!incomingManifest || !fileId) {
      return;
    }

    const normalizedManifest: StoredManifestLike = {
      ...incomingManifest,
      fileId,
    };
    const saved = await this.saveManifestToDB(normalizedManifest);
    if (saved) {
      console.log(`[SwarmMesh] 📎 Received manifest ${fileId} from ${fromPeerId}`);
    }

    void this.ensurePostAssets([fileId], fromPeerId);
  }

  private async handleManifestRequest(fromPeerId: string, msg: Record<string, unknown>): Promise<void> {
    const requestId = typeof msg.requestId === 'string' ? msg.requestId : null;
    const manifestId = typeof msg.manifestId === 'string' ? msg.manifestId : null;
    if (!requestId || !manifestId) {
      return;
    }

    let manifest = isManifestUnsupported(manifestId) || isContentBurned(manifestId) ? null : await this.getManifestFromDB(manifestId);
    // A private-project file's manifest carries its key: members only.
    if (manifest && !(await this.mayReceivePrivateProjectItem(fromPeerId, manifest))) manifest = null;
    const conn = this.connections.get(fromPeerId);
    if (!conn) {
      return;
    }

    try {
      conn.send(JSON.stringify({
        type: 'manifest-response',
        requestId,
        manifestId,
        found: Boolean(manifest),
        manifest: manifest ?? undefined,
        from: this.peerId,
      }));
    } catch {
      // noop
    }
  }

  private async handleChunkRequest(fromPeerId: string, msg: Record<string, unknown>): Promise<void> {
    const requestId = typeof msg.requestId === 'string' ? msg.requestId : null;
    const chunkRef = typeof msg.chunkRef === 'string' ? msg.chunkRef : null;
    if (!requestId || !chunkRef) {
      return;
    }

    let chunk = isChunkUnsupported(chunkRef) || !sharesFiles() ? null : await this.getChunkFromDB(chunkRef);
    if (chunk && !(await waitToShare(typeof chunk.cipher === 'string' ? chunk.cipher.length : 0))) chunk = null;
    const conn = this.connections.get(fromPeerId);
    if (!conn) {
      return;
    }

    try {
      const found = Boolean(chunk);
      conn.send(JSON.stringify({
        type: 'chunk-response',
        requestId,
        chunkRef,
        found,
        chunk: chunk ?? undefined,
        from: this.peerId,
      }));
      if (found) this._assetSyncCounters.chunksServed++;
    } catch {
      // noop
    }
  }

  /**
   * Handle a peer announcing they finished downloading a file and can now seed it.
   * We can request missing chunks from them.
   */
  private handleSeedingAvailable(fromPeerId: string, msg: Record<string, unknown>): void {
    const manifestId = typeof msg.manifestId === 'string' ? msg.manifestId : null;
    if (!manifestId) return;
    if (this.isFileBlocked(manifestId)) return;

    // A real seeder showed up: a flushed file may be pulled again.
    clearFlushedAsset(manifestId);

    // Track this peer as a seeder for this file
    if (!this.fileSeeders.has(manifestId)) {
      this.fileSeeders.set(manifestId, new Set());
    }
    this.fileSeeders.get(manifestId)!.add(fromPeerId);

    // If we have an incomplete copy, try to pull from this new seeder
    void this.ensureManifestAndChunks(manifestId, fromPeerId).then(({ complete, changed }) => {
      if (complete) {
        this.clearAssetRetry(manifestId);
        // We are also a seeder now (local)
        this.fileSeeders.get(manifestId)?.add(this.peerId);
      }
      if (changed && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('p2p-posts-updated'));
      }
    });
  }

  /**
   * Get the number of known seeders for a file (peers that have announced seeding).
   * Includes self if we have the complete file.
   */
  getFileSeederCount(manifestId: string): number {
    const seeders = this.fileSeeders.get(manifestId);
    if (!seeders) return 0;
    // Filter to only currently connected peers + self
    let count = 0;
    for (const peerId of seeders) {
      if (peerId === this.peerId || this.connections.has(peerId)) {
        count++;
      }
    }
    return count;
  }

  /**
   * Get seeder counts for all tracked files.
   */
  getAllFileSeederCounts(): Map<string, number> {
    const result = new Map<string, number>();
    for (const [manifestId] of this.fileSeeders) {
      result.set(manifestId, this.getFileSeederCount(manifestId));
    }
    return result;
  }

  /**
   * Handle incoming file data (manifest + chunks) from a peer.
   */
  private async handleFileData(msg: Record<string, unknown>): Promise<void> {
    try {
      const manifest = msg.manifest as Record<string, unknown> | undefined;
      const chunks = msg.chunks as Record<string, unknown>[] | undefined;
      const fileId = msg.fileId as string | undefined;
      if (!manifest || !fileId) return;

      const db = await this.openDB();

      // Write manifest to IndexedDB
      if (db.objectStoreNames.contains('manifests')) {
        const existing = await new Promise<unknown>(resolve => {
          const tx = db.transaction('manifests', 'readonly');
          const req = tx.objectStore('manifests').get(fileId);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        });

        // Only write if manifest doesn't exist or existing one lacks fileKey
        const existingManifest = existing as Record<string, unknown> | null;
        if (!existingManifest || !existingManifest.fileKey) {
          const tx = db.transaction('manifests', 'readwrite');
          tx.objectStore('manifests').put(manifest);
          console.log(`[SwarmMesh] 📎 Saved manifest ${fileId}`);
        }
      }

      // Write chunks to IndexedDB
      if (Array.isArray(chunks) && chunks.length > 0 && db.objectStoreNames.contains('chunks')) {
        const tx = db.transaction('chunks', 'readwrite');
        const store = tx.objectStore('chunks');
        for (const chunk of chunks) {
          if (chunk.ref) {
            store.put(chunk);
          }
        }
        console.log(`[SwarmMesh] 📎 Saved ${chunks.length} chunks for ${fileId}`);
      }

      db.close();

      // Notify UI to re-attempt loading attachments
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('p2p-posts-updated'));
      }
    } catch (err) {
      console.warn('[SwarmMesh] File data handling error:', err);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // UTILITY
  // ═══════════════════════════════════════════════════════════════════

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// ═══════════════════════════════════════════════════════════════════════
// SINGLETON
// ═══════════════════════════════════════════════════════════════════════

let _instance: StandaloneSwarmMesh | null = null;

export function getSwarmMeshStandalone(): StandaloneSwarmMesh {
  if (!_instance) _instance = new StandaloneSwarmMesh();
  return _instance;
}

/** SwarmOS has the engine, and this page speaks as it (src/swarmos.ts). Set before anything asks for the mesh. */
export function setSwarmMesh(mesh: StandaloneSwarmMesh): void {
  if (_instance) throw new Error('This page is on SWARM already');
  _instance = mesh;
}

export function destroySwarmMeshStandalone(): void {
  _instance?.stop();
  _instance = null;
}
