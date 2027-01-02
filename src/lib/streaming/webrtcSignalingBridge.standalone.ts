/**
 * ═══════════════════════════════════════════════════════════════════════
 * WEBRTC SIGNALING BRIDGE — Routes WebRTC signals through SWARM Mesh
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Bridges WebRTC offer/answer/ICE candidate exchange over the mesh's
 * channel system so peers can establish real audio/video connections.
 *
 * Design principles:
 *   - Standalone: zero React imports
 *   - Uses mesh channel:webrtc-signal for signaling
 *   - Uses mesh channel:webrtc-room for room join/leave coordination
 *   - Each peer's WebRTCManager calls into this bridge to send signals
 * ═══════════════════════════════════════════════════════════════════════
 */

import { assertMayActSync } from '@/lib/agents/citizenship/mayAct';
import { CHAT_WIRE_MAX_LENGTH } from '@/lib/chat/chatLimits';
import { BRAIN_ROOM_ID, isNetworkChatRoom } from '@/lib/chat/networkChatRoom';
import { isMeetingRoom, meetingHostPeerId } from '@/lib/meeting/meetingRoom';
import { isRoleplayRoom } from '@/lib/roleplay/roleplayPath';
import { causalNow, networkNow, observeCausalTimestamp, reconcileLiveTimestamp, syncNetworkClock } from '@/lib/time/networkClock';
import { causalOrder } from '@/lib/chat/chatOrder';
import { readReaction, supersedes } from '@/lib/chat/reactions';
import {
  isRoomGraphPeerPresent,
  joinRoomGraph,
  leaveRoomGraph,
  onRoomGraphPeer,
  onRoomGraphPeerGone,
  onRoomInboxSignal,
  sendRoomInboxSignal,
} from './roomGraph';
import { OPEN_HORIZON_MS, RoomDirectWeb, type RoomLinkInfo, type RoomLinkState } from './roomDirectWeb';

// ── Types ──────────────────────────────────────────────────────────────

interface SignalEnvelope {
  msgType:
    | 'offer'
    | 'answer'
    | 'candidate'
    | 'join-room'
    | 'leave-room'
    | 'room-heartbeat'
    | 'room-sync'
    | 'reconnect-request'
    | 'reconnect-ack'
    | 'chat-message'
    | 'screen-share-state'
    | 'screen-view'
    | 'camera-view'
    | 'media-state'
    | 'presence'
    | 'room-hello'
    | 'chat-history-request'
    | 'chat-history'
    | 'chat-here'
    | 'room-moderation'
    | 'room-game'
    // Room direct web (roomDirectWeb.ts). Older versions ignore these.
    | 'direct-knock'
    | 'direct-probe'
    | 'peer-witness';
  from: string;       // mesh peerId (peer-xxx)
  to?: string;        // target mesh peerId (for directed signals)
  roomId: string;
  userId?: string;
  username?: string;
  avatarRef?: string;
  data?: unknown;      // SDP or ICE candidate
  participants?: string[]; // for room-sync
  /** Relay hop count (absent = direct). */
  hops?: number;
  /** Unique message id for directed call signals (dedup across routes). */
  mid?: string;
  ts: number;
}

type SignalHandler = (envelope: SignalEnvelope) => void;
export interface RoomChatMessage {
  id: string;
  roomId: string;
  senderPeerId: string;
  senderUserId?: string;
  senderUsername?: string;
  senderAvatarRef?: string;
  text: string;
  ts: number;
  replyToId?: string;
  replyToUsername?: string;
  replyToPreview?: string;
  /** Prompt correlation; transport sender remains the generating user. */
  infinityReplyTo?: string;
  /** Author was not shy when writing this line, so Infinity may learn it. */
  infinityLearn?: boolean;
}
type RoomChatHandler = (message: RoomChatMessage) => void;

/** Lightweight presence broadcast — who you are and which avatar you chose. */
export interface RoomPresence {
  roomId: string;
  peerId: string;
  userId?: string;
  username?: string;
  avatarId?: string;
  color?: string;
  /**
   * World-space position of this peer's avatar (sim units). Optional —
   * scenes that don't track a 3D body simply omit it. Used by the Brain
   * Universe so every peer knows the *actual* location of every other
   * peer (instead of only the deterministic spawn estimate), which makes
   * spawn-overlap and "stuck off Earth" bugs traceable across the mesh.
   */
  position?: [number, number, number];
  /**
   * The same position relative to Earth's centre, in Earth's own spinning
   * frame. Earth orbits and spins (about 3.5 m/s at the surface), so a
   * world-space point goes stale the moment it is sent, and two devices
   * whose clocks differ by a few seconds place it metres apart. The
   * Earth-local point means the same spot on the ground on every device.
   */
  local?: [number, number, number];
  /**
   * Brain physics protocol version. Absent → pre-versioning peer (v0).
   * Consumers compare against `BRAIN_PHYSICS_VERSION` to decide whether
   * to trust the broadcast altitude or pin the avatar to the shell.
   */
  pv?: number;
  /**
   * Boats (Brain sea): the boat this peer owns, the deck spot they stand
   * on, and an oar stroke on someone else's boat. Opaque here; validated
   * by `decodeBoatPresence` (lib/brain/sea/fleet.ts) on the way in.
   */
  boat?: unknown;
  /** True while this peer is a ghost (Health 0); drawn spectral for everyone. */
  ghost?: boolean;
  /** Rides a unicycle (`lib/brain/unicycle.ts`); older releases draw them on foot. */
  riding?: boolean;
  /** Looks on at a game through its stream, without playing. */
  watching?: boolean;
  ts: number;
}
type RoomPresenceHandler = (presence: RoomPresence) => void;

// Minimal mesh interface
interface MeshLike {
  broadcast(channel: string, payload: unknown): void;
  send(channel: string, peerId: string, payload: unknown): Promise<boolean>;
  onMessage(channel: string, handler: (peerId: string, payload: unknown) => void): () => void;
  getConnectedPeerIds(): string[];
  /** Peers reached over the relay because their direct dial stalled. */
  getRelayedPeerIds?(): string[];
  getPeerId(): string;
  dialViaBus?(peerId: string, source?: 'exchange' | 'manual'): boolean;
  registerPeerConnection?(peerId: string): boolean;
  /** Dial a peer another member vouches is online now, clearing old failures. */
  punchRoomPeer?(peerId: string): boolean;
  /** Send the mesh's own ping on the open channel. */
  pingPeer?(peerId: string): void;
  /** Round trip from the mesh's own ping, if it was answered at or after `since`. */
  getPeerRttMs?(peerId: string, since: number): number | null;
  /** 'off' while networking is switched off (used to resume the room graph). */
  getPhase?(): string;
  /** Runs just before the mesh is switched off, while links are still open. */
  onBeforeStop?(handler: () => void): () => void;
  /** A peer said goodbye or went silent for minutes: it is gone. */
  onPeerDeparted?(handler: (peerId: string, reason: 'goodbye' | 'silent') => void): () => void;
}

import { loadBlocklistFromStorage } from '../p2p/blocklistStore';
import {
  getPrivateRoomTransport,
  isPrivateProjectRoom,
  setPrivateRoomIncomingHandler,
} from '../p2p/privateProjectRooms';

/** Room id of a signal envelope when that room belongs to a private project. */
function privateRoomOf(payload: unknown): string | null {
  const roomId = payload && typeof payload === 'object' ? (payload as { roomId?: unknown }).roomId : undefined;
  return typeof roomId === 'string' && isPrivateProjectRoom(roomId) ? roomId : null;
}

/**
 * Host controls of a meeting room, supplied by `lib/meeting/meetingModeration`.
 * Someone the host removed is ignored here, before anything they send can
 * reach the call, the chat or another member.
 */
export interface RoomGuard {
  isRemoved(roomId: string, peerId: string, userId?: string): boolean;
  hasRemoved(roomId: string): boolean;
  /** A removed person asked to join again. */
  onRemovedKnock(roomId: string, peerId: string): void;
  /** `fromPeerId` is the direct link it arrived on, or null for a forwarded copy. */
  onModeration(roomId: string, fromPeerId: string | null, data: unknown): void;
}
let roomGuard: RoomGuard | null = null;
export function setRoomGuard(guard: RoomGuard | null): void { roomGuard = guard; }

/** May Infinity learn what is said here? What a character says in a game is not what its player means. */
const isLearnableRoom = (roomId: string): boolean =>
  !isPrivateProjectRoom(roomId) && !isMeetingRoom(roomId) && !isRoleplayRoom(roomId);

function isRemovedFromRoom(roomId: string, peerId: string, userId?: string): boolean {
  return isMeetingRoom(roomId) && (roomGuard?.isRemoved(roomId, peerId, userId) ?? false);
}

/**
 * A private project's room never touches the public mesh: every signal for
 * it (chat, history, presence, joins, call setup) goes only to the
 * project's proven members through the private-room transport.
 */
function gateMesh(mesh: MeshLike): MeshLike {
  return {
    broadcast: (channel, payload) => {
      const roomId = channel === SIGNAL_CHANNEL ? privateRoomOf(payload) : null;
      if (roomId) { getPrivateRoomTransport()?.broadcast(roomId, payload); return; }
      const envelope = payload as Partial<SignalEnvelope> | null;
      if (channel === SIGNAL_CHANNEL && envelope?.roomId && isMeetingRoom(envelope.roomId)
        && envelope.msgType !== 'room-moderation' && roomGuard?.hasRemoved(envelope.roomId)) {
        // Someone removed from a meeting may still be a mesh neighbour: skip them.
        for (const peerId of reachablePeerIds(mesh)) {
          if (isRemovedFromRoom(envelope.roomId, peerId)) continue;
          void mesh.send(channel, peerId, payload).catch(() => undefined);
        }
        return;
      }
      mesh.broadcast(channel, payload);
    },
    send: (channel, peerId, payload) => {
      const roomId = channel === SIGNAL_CHANNEL ? privateRoomOf(payload) : null;
      if (roomId) return Promise.resolve(getPrivateRoomTransport()?.sendTo(roomId, peerId, payload) ?? false);
      // Someone removed from a meeting gets only the host's list: they are not
      // told anything, nor asked to carry anything for a pair without a link.
      const envelope = payload as Partial<SignalEnvelope> | null;
      if (channel === SIGNAL_CHANNEL && envelope?.roomId && envelope.msgType !== 'room-moderation'
        && isRemovedFromRoom(envelope.roomId, peerId)) return Promise.resolve(false);
      return mesh.send(channel, peerId, payload);
    },
    onMessage: (channel, handler) => mesh.onMessage(channel, handler),
    getConnectedPeerIds: () => mesh.getConnectedPeerIds(),
    getRelayedPeerIds: mesh.getRelayedPeerIds ? () => mesh.getRelayedPeerIds!() : undefined,
    getPeerId: () => mesh.getPeerId(),
    dialViaBus: mesh.dialViaBus ? (...args) => mesh.dialViaBus!(...args) : undefined,
    registerPeerConnection: mesh.registerPeerConnection ? (peerId) => mesh.registerPeerConnection!(peerId) : undefined,
    punchRoomPeer: mesh.punchRoomPeer ? (peerId) => mesh.punchRoomPeer!(peerId) : undefined,
    pingPeer: mesh.pingPeer ? (peerId) => mesh.pingPeer!(peerId) : undefined,
    getPeerRttMs: mesh.getPeerRttMs ? (peerId, since) => mesh.getPeerRttMs!(peerId, since) : undefined,
    getPhase: mesh.getPhase ? () => mesh.getPhase!() : undefined,
    onBeforeStop: mesh.onBeforeStop ? (h) => mesh.onBeforeStop!(h) : undefined,
    onPeerDeparted: mesh.onPeerDeparted ? (h) => mesh.onPeerDeparted!(h) : undefined,
  };
}

// ── Constants ──────────────────────────────────────────────────────────

const SIGNAL_CHANNEL = 'webrtc-signal';

// ── Singleton State ────────────────────────────────────────────────────

let meshRef: MeshLike | null = null;
/** The mesh as handed to startSignalingBridge (meshRef is its private-room gate). */
let meshSource: MeshLike | null = null;
let unsubChannel: (() => void) | null = null;
const roomDialAt = new Map<string, number>();

function dialRoomPeer(peerId: string): void {
  if (!meshRef || !peerId || peerId === meshRef.getPeerId()) return;
  if (loadBlocklistFromStorage().some(entry => entry.peerId === peerId)) return;
  const last = roomDialAt.get(peerId);
  if (last !== undefined && Date.now() - last < 12000) return;
  roomDialAt.set(peerId, Date.now());
  if (meshRef.registerPeerConnection) meshRef.registerPeerConnection(peerId);
  else if (!meshRef.getConnectedPeerIds().includes(peerId)) meshRef.dialViaBus?.(peerId);
}

/** All calls (Brain and streams) share the same durable, backoff-respecting handoff. */
export function registerMediaPeerConnection(peerId: string): void {
  dialRoomPeer(peerId);
}
let meshExpansionTimer: ReturnType<typeof setInterval> | null = null;
let knownPeerSnapshot: Set<string> = new Set();
const signalHandlers = new Set<SignalHandler>();
const roomChatHandlers = new Set<RoomChatHandler>();
const roomChatLog = new Map<string, RoomChatMessage[]>();
const roomPresenceHandlers = new Set<RoomPresenceHandler>();
/** roomId -> peerId -> presence */
const roomPresenceLog = new Map<string, Map<string, RoomPresence>>();
/** Most recent presence WE broadcast for each room (for replay to new peers). */
const myLastPresence = new Map<string, RoomPresence>();
/** roomId -> last hello timestamp. Prevents preview + dock duplicate hellos from offer-storming the room. */
const lastHelloAt = new Map<string, number>();
const MAX_CHAT_MESSAGES_PER_ROOM = 200;
/**
 * Reactions arrive as chat lines and are kept apart from them, so they are
 * never shown, counted or learned as messages: roomId -> one entry for each
 * message, emoji and person, the newest say standing.
 */
const roomReactions = new Map<string, Map<string, RoomChatMessage>>();
const roomReactionHandlers = new Set<(roomId: string) => void>();
const MAX_REACTIONS_PER_ROOM = 600;
/** Reactions a history request names as already here. */
const MAX_REACTION_IDS_ASKED = 300;
/** Serialized size of the reactions in one packet: with its envelope it fits the 48 KB relay limit. */
const REACTION_PACKET_CHARS = 40_000;

// ── Chat history sync ──────────────────────────────────────────────────
// A peer opening a room's chat asks a few connected peers for the log
// they already hold; they answer directly with the newest messages,
// split into size-bounded packets so long (30k-char) messages still fit.
/** Peers asked per request — enough to cover gaps without a flood. */
const HISTORY_FANOUT = 3;
/** Most message text characters one reply carries in total. */
const HISTORY_MAX_TOTAL_CHARS = 1_000_000;
/** Soft size of one history packet (one oversized message still goes alone). */
const HISTORY_PACKET_CHARS = 60_000;
/** Longest text accepted from a history packet. */
const HISTORY_MAX_TEXT_CHARS = 64_000;
/** One answer per requester and room in this window. */
const HISTORY_REPLY_COOLDOWN_MS = 5_000;
/** roomId -> number of open chat views interested in its history. */
const historyInterest = new Map<string, number>();
/** `${roomId}|${peerId}` -> last time we answered that peer's request. */
const historyRepliedAt = new Map<string, number>();
const roomChatHistoryHandlers = new Set<(roomId: string) => void>();
let historySeq = 0;

// Track which rooms we've joined (roomId -> participant mesh peerIds)
const joinedRooms = new Map<string, Set<string>>();
/** The room the local call layer is in, kept across bridge restarts. */
let activeJoin: { roomId: string; userId: string; username: string } | null = null;

// ── Departed / silent peer tracking ────────────────────────────────────
/** `${roomId}|${peerId}` -> time the peer left. Stale echoes never revive them. */
const departedAt = new Map<string, number>();
/** `${roomId}|${peerId}` -> time a peer was evicted for going quiet. Unlike a
 *  real departure, anything we hear from them afterwards brings them back. */
const silentAt = new Map<string, number>();
/** `${roomId}|${peerId}` -> last time we heard anything from the peer. */
const lastHeardAt = new Map<string, number>();
const presenceRemovedHandlers = new Set<(roomId: string, peerId: string) => void>();
// Room heartbeats only refresh lastHeardAt and revive soft evictions. They
// never remove anyone: quiet is not a goodbye, and a silence timer here kept
// dropping live peers whose background tabs or busy Brain frames went quiet.
// A room member goes only on a leave-room, a mesh goodbye, the mesh's own
// long silence check (handleMeshPeerDeparted), or the dead-peer check below.
const ROOM_HEARTBEAT_MS = 7_000;
/**
 * A member we have heard nothing from for this long AND have no live call
 * with is gone. Both signals must be dead: a quiet peer whose call still
 * carries media stays, and so does a peer whose call failed but whose room
 * heartbeats still arrive. Without this, a peer that crashed, lost power, or
 * was only ever named in someone's room-sync stayed in the room for good.
 */
export const ROOM_PEER_GONE_MS = 2 * 60_000;
/** How long a soft (silent/gone) eviction blocks third-party room-sync relists. */
const SILENT_MEMORY_MS = 30 * 60_000;
/** Asks the call layer whether a call with `peerId` is up (or briefly blipping). */
let callLivenessProbe: ((peerId: string) => boolean) | null = null;
export function registerCallLivenessProbe(probe: ((peerId: string) => boolean) | null): void {
  callLivenessProbe = probe;
}
let sweepTimer: ReturnType<typeof setInterval> | null = null;
const roomKey = (roomId: string, peerId: string) => `${roomId}|${peerId}`;

/** Subscribe to "this peer is gone from the room" (left or went silent). */
export function onRoomPresenceRemoved(handler: (roomId: string, peerId: string) => void): () => void {
  presenceRemovedHandlers.add(handler);
  return () => { presenceRemovedHandlers.delete(handler); };
}

/** Forget a peer in a room everywhere and tell local listeners. */
function evictRoomPeer(roomId: string, peerId: string, reason: 'left' | 'silent' | 'local' | 'gone'): void {
  joinedRooms.get(roomId)?.delete(peerId);
  roomPresenceLog.get(roomId)?.delete(peerId);
  lastHeardAt.delete(roomKey(roomId, peerId));
  // Not in any room with us any more: stop knocking, probing and asking.
  if (![...joinedRooms.values()].some((members) => members.has(peerId))) forgetRoomLink(peerId);
  if (reason === 'gone') {
    // No call and no traffic: drop them from the call and the world now.
    // Still a soft eviction, so their own next packet brings them back.
    silentAt.set(roomKey(roomId, peerId), Date.now());
    console.log(`[WebRTC-Bridge] 🪦 ${peerId} unreachable in ${roomId} — removing`);
    for (const h of signalHandlers) {
      try { h({ msgType: 'leave-room', from: peerId, roomId, ts: Date.now(), data: { reason: 'gone' } }); } catch { /* ignore */ }
    }
  } else if (reason === 'silent') {
    // Quiet is not gone: a mesh edge hiccup or a throttled background tab
    // stops heartbeats while the call itself is fine. Remember it softly
    // so the next packet from them revives the membership.
    silentAt.set(roomKey(roomId, peerId), Date.now());
    console.log(`[WebRTC-Bridge] 💤 ${peerId} silent in ${roomId} — removing`);
    for (const h of signalHandlers) {
      try { h({ msgType: 'leave-room', from: peerId, roomId, ts: Date.now(), data: { reason: 'silent' } }); } catch { /* ignore */ }
    }
  } else {
    silentAt.delete(roomKey(roomId, peerId));
    // 'local': we are the one going offline. Forget them without marking a
    // departure, so they are welcome back the moment our mesh returns.
    if (reason === 'left') departedAt.set(roomKey(roomId, peerId), Date.now());
  }
  for (const h of presenceRemovedHandlers) {
    try { h(roomId, peerId); } catch { /* ignore */ }
  }
}

/** Forget old departure records. Never removes a room member. */
function pruneDepartureMemory(now: number = Date.now()): void {
  for (const [k, t] of departedAt) {
    if (now - t > 5 * 60_000) departedAt.delete(k);
  }
  for (const [k, t] of silentAt) {
    if (now - t > SILENT_MEMORY_MS) silentAt.delete(k);
  }
}

/**
 * Remove members that are dead on every channel: nothing heard in the room
 * for ROOM_PEER_GONE_MS and no live call. Quiet peers with a working call
 * are never touched. Exported for tests.
 */
export function sweepGoneRoomPeers(now: number = Date.now()): void {
  const myPeerId = meshRef?.getPeerId();
  if (!myPeerId) return;
  for (const [roomId, members] of joinedRooms) {
    if (!members.has(myPeerId)) continue;
    const peers = new Set<string>(members);
    for (const peerId of roomPresenceLog.get(roomId)?.keys() ?? []) peers.add(peerId);
    for (const peerId of peers) {
      if (peerId === myPeerId) continue;
      const key = roomKey(roomId, peerId);
      const heard = lastHeardAt.get(key);
      // Never heard (e.g. named only in a room-sync): start their clock now.
      if (heard === undefined) { lastHeardAt.set(key, now); continue; }
      if (now - heard <= ROOM_PEER_GONE_MS) continue;
      let callLive = false;
      try { callLive = callLivenessProbe?.(peerId) ?? false; } catch { /* treat as no call */ }
      if (callLive) continue;
      evictRoomPeer(roomId, peerId, 'gone');
    }
  }
}

/**
 * True while `peerId` is a member of a room we are in and has not left.
 * Going quiet does not count as leaving. The call layer uses it to keep
 * trying to reach a peer that is still there instead of giving up.
 */
export function isRoomPeerPresent(roomId: string, peerId: string): boolean {
  const members = joinedRooms.get(roomId);
  if (!members) return false;
  const key = roomKey(roomId, peerId);
  if (departedAt.has(key)) return false;
  // A fresh heartbeat in the Gun room graph is presence too, even when the
  // mesh has gone quiet between us.
  if (isRoomGraphPeerPresent(roomId, peerId)) return true;
  if (silentAt.has(key)) return false;
  return members.has(peerId);
}

// ── Room graph web (Gun) ───────────────────────────────────────────────
const roomWebPeerHandlers = new Set<(roomId: string, peerId: string) => void>();

/**
 * A member of our room was seen in the Gun room graph (first sighting and
 * every heartbeat). The call layer closes the web from here: the lower
 * mesh ID dials any member it has no connection with.
 */
export function onRoomWebPeer(handler: (roomId: string, peerId: string) => void): () => void {
  roomWebPeerHandlers.add(handler);
  return () => { roomWebPeerHandlers.delete(handler); };
}

/** Graph departures are only trusted this long after a mesh leave-room. */
const GRAPH_REJOIN_AFTER_LEAVE_MS = 30_000;

function handleRoomGraphPeer(roomId: string, peerId: string): void {
  if (roomGraphPaused) return;
  const mesh = meshRef;
  const room = joinedRooms.get(roomId);
  if (!mesh || !room || !room.has(mesh.getPeerId()) || peerId === mesh.getPeerId()) return;
  if (loadBlocklistFromStorage().some(entry => entry.peerId === peerId)) return;
  if (isRemovedFromRoom(roomId, peerId)) return;
  const key = roomKey(roomId, peerId);
  const left = departedAt.get(key);
  // A heartbeat written just before a leave can still be in flight.
  if (left !== undefined && Date.now() - left < GRAPH_REJOIN_AFTER_LEAVE_MS) return;
  if (left !== undefined) departedAt.delete(key);
  silentAt.delete(key);
  lastHeardAt.set(key, Date.now());
  if (!room.has(peerId)) {
    room.add(peerId);
    console.log(`[WebRTC-Bridge] 🕸️ ${peerId} found in the ${roomId} room graph`);
  }
  // Also try to open a data link (backoff-respecting, like any room peer).
  dialRoomPeer(peerId);
  for (const h of roomWebPeerHandlers) {
    try { h(roomId, peerId); } catch { /* ignore */ }
  }
  flushPendingInbox(roomId, peerId);
}

/**
 * Call setup that reached us through our Gun room inbox. Only call setup
 * types, only for a room we are in, and only from someone the room knows.
 * It then takes the normal path, where the message id dedups it against
 * any copy that also came over the mesh.
 */
function handleRoomInboxSignal(roomId: string, fromPeerId: string, raw: Record<string, unknown>): void {
  const mesh = meshRef;
  const room = joinedRooms.get(roomId);
  if (roomGraphPaused || !mesh || !room || !room.has(mesh.getPeerId())) return;
  if (isPrivateProjectRoom(roomId)) return;
  const msgType = raw.msgType as SignalEnvelope['msgType'];
  if (typeof msgType !== 'string' || !CALL_SIGNAL_TYPES.has(msgType)) return;
  if (typeof raw.mid !== 'string' || !raw.mid) return;
  if (!room.has(fromPeerId) && !isRoomGraphPeerPresent(roomId, fromPeerId)) {
    // Their offer can beat their own heartbeat to us. Hold it briefly and
    // apply it the moment they show up in the room graph.
    const key = roomKey(roomId, fromPeerId);
    const held = pendingInbox.get(key) ?? [];
    if (held.length < PENDING_INBOX_MAX) held.push({ at: Date.now(), raw });
    pendingInbox.set(key, held);
    return;
  }
  handleIncoming(fromPeerId, { ...raw, to: mesh.getPeerId(), hops: MAX_CALL_SIGNAL_HOPS });
}

/** Inbox setup from someone we have not seen in the room yet, per room|peer. */
const pendingInbox = new Map<string, Array<{ at: number; raw: Record<string, unknown> }>>();
const PENDING_INBOX_MAX = 40;
const PENDING_INBOX_TTL_MS = 20_000;

function flushPendingInbox(roomId: string, peerId: string): void {
  const key = roomKey(roomId, peerId);
  const held = pendingInbox.get(key);
  if (!held) return;
  pendingInbox.delete(key);
  const now = Date.now();
  for (const { at, raw } of held) {
    if (now - at <= PENDING_INBOX_TTL_MS) handleRoomInboxSignal(roomId, peerId, raw);
  }
}

/**
 * A member wrote an explicit leave to the room graph. Members on another
 * mesh island never get the mesh leave-room, so this is their goodbye: it
 * takes the normal leave path. A heartbeat that merely ran out is not a
 * leave and changes nothing (silence handling stays with the mesh and the
 * call's own recovery).
 */
function handleRoomGraphPeerGone(roomId: string, peerId: string, reason: 'left' | 'expired'): void {
  if (reason !== 'left' || roomGraphPaused) return;
  const mesh = meshRef;
  const room = joinedRooms.get(roomId);
  if (!mesh || !room || !room.has(mesh.getPeerId()) || peerId === mesh.getPeerId()) return;
  if (!room.has(peerId) && !lastHeardAt.has(roomKey(roomId, peerId))) return;
  // Gun delivers slot writes late and out of order, and replays them when a
  // relay reconnects. A leave record from a refresh, a trip to Explore or a
  // networking toggle can land after the peer is back, and it used to close
  // a call that was carrying their voice and then drop all of their call
  // setup for minutes (the departure blocks everything but a fresh join).
  // Someone who really left closes their side, so our call fails on its own;
  // while it is still up, the graph's word is not enough.
  // So with a live call, check again shortly: a peer still here keeps
  // talking (mesh traffic or graph heartbeats), one who left goes quiet.
  let callLive = false;
  try { callLive = callLivenessProbe?.(peerId) ?? false; } catch { /* treat as no call */ }
  if (callLive) {
    const key = roomKey(roomId, peerId);
    if (graphLeaveChecks.has(key)) return;
    const leaveSeenAt = Date.now();
    console.log(`[WebRTC-Bridge] ${peerId} has a graph leave but a live call — checking before dropping them`);
    graphLeaveChecks.set(key, setTimeout(() => {
      graphLeaveChecks.delete(key);
      if (meshRef !== mesh || !joinedRooms.get(roomId)?.has(mesh.getPeerId())) return;
      if ((lastHeardAt.get(key) ?? 0) > leaveSeenAt) return;
      if (!joinedRooms.get(roomId)?.has(peerId) && !lastHeardAt.has(key)) return;
      applyRoomGraphLeave(roomId, peerId);
    }, GRAPH_LEAVE_CONFIRM_MS));
    return;
  }
  applyRoomGraphLeave(roomId, peerId);
}

/** Graph leave with a live call: how long to wait for any sign of life. */
export const GRAPH_LEAVE_CONFIRM_MS = 20_000;
const graphLeaveChecks = new Map<string, ReturnType<typeof setTimeout>>();

function applyRoomGraphLeave(roomId: string, peerId: string): void {
  console.log(`[WebRTC-Bridge] 👋 ${peerId} left ${roomId} (room graph)`);
  removePeerFromRoom(roomId, peerId);
}

/** End a peer's stay in a room on this device: membership, presence and call. */
export function removePeerFromRoom(roomId: string, peerId: string): void {
  evictRoomPeer(roomId, peerId, 'left');
  for (const h of signalHandlers) {
    try { h({ msgType: 'leave-room', from: peerId, roomId, ts: Date.now() }); } catch { /* ignore */ }
  }
}

/**
 * Networking was switched off: the room graph stops with the mesh, so no
 * heartbeat or inbox message can start a call (and our mic) while the user
 * has networking off. It resumes once the mesh is back online.
 */
let roomGraphPaused = false;
let roomGraphSawOff = false;

function pauseRoomGraph(): void {
  roomGraphPaused = true;
  roomGraphSawOff = false;
  pendingInbox.clear();
  leaveRoomGraph();
}

function maybeResumeRoomGraph(mesh: MeshLike, newPeers: number): void {
  if (!roomGraphPaused) return;
  const phase = mesh.getPhase?.();
  if (phase === 'off') { roomGraphSawOff = true; return; }
  const back = phase !== undefined ? roomGraphSawOff && phase === 'online' : newPeers > 0;
  if (!back) return;
  roomGraphPaused = false;
  const myPeerId = mesh.getPeerId();
  for (const [roomId, members] of joinedRooms) {
    if (members.has(myPeerId) && !isPrivateProjectRoom(roomId)) joinRoomGraph(roomId, myPeerId);
  }
}

let unsubRoomGraph: (() => void) | null = null;
function subscribeRoomGraph(): void {
  if (unsubRoomGraph) return;
  const offPeer = onRoomGraphPeer(handleRoomGraphPeer);
  const offGone = onRoomGraphPeerGone(handleRoomGraphPeerGone);
  const offInbox = onRoomInboxSignal(handleRoomInboxSignal);
  unsubRoomGraph = () => { offPeer(); offGone(); offInbox(); };
}

function heartbeatRooms(): void {
  if (!meshRef) return;
  const from = meshRef.getPeerId();
  for (const roomId of joinedRooms.keys()) {
    meshRef.broadcast(SIGNAL_CHANNEL, {
      msgType: 'room-heartbeat',
      from,
      roomId,
      // Who we reach directly, so a neighbour stops relaying for those pairs.
      data: { links: directWeb.provenPeerIds().filter((p) => joinedRooms.get(roomId)?.has(p)).slice(0, MAX_ADVERTISED_LINKS) },
      ts: Date.now(),
    } satisfies SignalEnvelope);
  }
}

function ensureSweep(): void {
  if (sweepTimer || typeof window === 'undefined') return;
  sweepTimer = setInterval(() => {
    heartbeatRooms();
    pruneDepartureMemory();
    sweepGoneRoomPeers();
  }, ROOM_HEARTBEAT_MS);
  // A refresh or tab close is a clean disconnect: tell every room now.
  window.addEventListener('pagehide', () => {
    for (const roomId of Array.from(joinedRooms.keys())) {
      try { announceLeaveRoom(roomId); } catch { /* ignore */ }
    }
  });
}

// ── Relay (multi-hop room signaling) ───────────────────────────────────
// Media signals and room announcements travel at most MAX_SIGNAL_HOPS
// relays so peers without a direct mesh edge can still form a full media
// mesh. Dedup keys stop the same envelope from acting twice.
const MAX_SIGNAL_HOPS = 2;
/**
 * Call setup (SDP, ICE, reconnect) is room-directed and must reach every
 * pair, whatever the mesh shape: in a line A-B-C-D, A and D are 3 hops
 * apart. These hop further and flood past nodes that cannot reach the
 * target; the per-message id stops duplicates from acting twice.
 */
const MAX_CALL_SIGNAL_HOPS = 4;
const CALL_SIGNAL_TYPES = new Set<SignalEnvelope['msgType']>([
  'offer', 'answer', 'candidate', 'reconnect-request', 'reconnect-ack',
  // A lost "show" would leave the camera off, so it goes as far as the call does.
  'camera-view',
]);
let midSeq = 0;
function newSignalId(from: string): string {
  midSeq = (midSeq + 1) % 1_000_000;
  return `${from}:${Date.now().toString(36)}:${midSeq.toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}
const seenSignals = new Set<string>();
const seenOrder: string[] = [];
const MAX_SEEN_SIGNALS = 2000;
const RELAYED_ANNOUNCEMENTS = new Set<SignalEnvelope['msgType']>([
  'join-room', 'leave-room', 'presence', 'media-state', 'screen-share-state', 'room-heartbeat', 'chat-message',
  'room-hello', 'chat-here', 'room-moderation', 'room-game',
]);

/** Test/internal: identity of an envelope for dedup. */
export function signalDedupKey(e: SignalEnvelope): string {
  // Two ICE candidates sent in the same millisecond used to share a key, so
  // the second one was dropped as a "duplicate". Directed call signals carry
  // their own id; anything older falls back to the field-based key.
  if (typeof e.mid === 'string' && e.mid) return `mid|${e.from}|${e.mid}`;
  const id = (e.data as { id?: unknown } | undefined)?.id;
  return `${e.from}|${e.to ?? ''}|${e.roomId}|${e.msgType}|${e.ts}|${typeof id === 'string' ? id : ''}`;
}

function rememberSignal(key: string): void {
  seenSignals.add(key);
  seenOrder.push(key);
  if (seenOrder.length > MAX_SEEN_SIGNALS) {
    const old = seenOrder.shift();
    if (old) seenSignals.delete(old);
  }
}

/**
 * Peers we can hand a signal to: open mesh links plus peers reached over the
 * relay because their direct dial stalled. The mesh itself refuses call and
 * media signals on relay edges, so this only widens chat, presence and room
 * membership, within the same hop budget.
 */
function reachablePeerIds(mesh: MeshLike): string[] {
  const relayed = mesh.getRelayedPeerIds?.() ?? [];
  if (relayed.length === 0) return mesh.getConnectedPeerIds();
  return [...new Set([...mesh.getConnectedPeerIds(), ...relayed])];
}

function relayDirected(fromPeerId: string, envelope: SignalEnvelope): void {
  const mesh = meshRef;
  if (!mesh || !envelope.to) return;
  const hops = envelope.hops ?? 0;
  const floods = CALL_SIGNAL_TYPES.has(envelope.msgType) || envelope.msgType === 'direct-knock';
  if (hops >= (floods ? MAX_CALL_SIGNAL_HOPS : MAX_SIGNAL_HOPS)) return;
  if (envelope.to === fromPeerId) return;
  const next = { ...envelope, hops: hops + 1 };
  // Call setup or a knock that we cannot hand to the target goes on to every
  // other neighbour, so it crosses any line of members; dedup ends the flood.
  const flood = () => {
    if (!floods || meshRef !== mesh) return;
    for (const peerId of reachablePeerIds(mesh)) {
      if (peerId === fromPeerId || peerId === envelope.from || peerId === envelope.to) continue;
      void Promise.resolve(mesh.send(SIGNAL_CHANNEL, peerId, next)).catch(() => undefined);
    }
  };
  if (!reachablePeerIds(mesh).includes(envelope.to)) { flood(); return; }
  void Promise.resolve(mesh.send(SIGNAL_CHANNEL, envelope.to, next))
    .then((ok) => { if (ok === false) flood(); })
    .catch(flood);
}

/**
 * Deliver a directed envelope to `to`, even without a direct mesh edge.
 * `mesh.send` resolves `false` (it does not throw) when we have no edge to
 * the target, so the old `.catch` fallback never ran and the signal was
 * silently dropped. In a sparse mesh (A linked to B and C, but B and C not
 * linked) that meant B and C never formed a call: A heard both of them, they
 * never heard each other. Broadcasting lets a neighbour that does reach the
 * target relay it (see relayDirected); dedup keys stop double delivery.
 */
function sendDirected(envelope: SignalEnvelope & { to: string }): void {
  const mesh = meshRef;
  if (!mesh) return;
  const isCall = CALL_SIGNAL_TYPES.has(envelope.msgType);
  if (isSharedRoomMember(envelope.roomId, envelope.to)) directWeb.track(envelope.to);
  // The direct channel is still opening: give it a moment before relaying.
  if (isCall && holdForDirect(mesh, envelope)) return;
  routeDirected(mesh, envelope, isCall);
}

function routeDirected(mesh: MeshLike, envelope: SignalEnvelope & { to: string }, isCall: boolean): void {
  // An open channel that stopped answering is no channel: use the fallback too.
  const lost = directWeb.needsFallback(envelope.to);
  // No open data channel to them yet: call setup also goes through their
  // Gun room inbox (setup strings only; media stays on WebRTC). The mesh
  // route below still runs, and the message id dedups the two copies.
  if (!roomGraphPaused && !isPrivateProjectRoom(envelope.roomId) && isCall && envelope.mid && (lost || !mesh.getConnectedPeerIds().includes(envelope.to))) {
    sendRoomInboxSignal(envelope.roomId, envelope.to, envelope as unknown as Record<string, unknown>);
  }
  const flood = () => {
    if (meshRef !== mesh) return;
    for (const peerId of reachablePeerIds(mesh)) {
      if (peerId === envelope.to) continue;
      void mesh.send(SIGNAL_CHANNEL, peerId, envelope).catch(() => undefined);
    }
  };
  // Members known to reach them carry it alone; otherwise every neighbour tries.
  const fallback = () => {
    if (meshRef !== mesh) return;
    const via = mutualPeers(mesh, envelope.roomId, envelope.to).slice(0, MAX_FALLBACK_CARRIERS);
    if (via.length === 0) { flood(); return; }
    void Promise.all(via.map((peerId) => mesh.send(SIGNAL_CHANNEL, peerId, envelope).catch(() => false)))
      .then((sent) => { if (!sent.some(Boolean)) flood(); });
  };
  if (!reachablePeerIds(mesh).includes(envelope.to)) {
    fallback();
    return;
  }
  if (lost) fallback();
  void Promise.resolve(mesh.send(SIGNAL_CHANNEL, envelope.to, envelope))
    .then((ok) => { if (ok === false && !lost) fallback(); })
    .catch(() => { if (!lost) fallback(); });
}

// ── Room direct web ────────────────────────────────────────────────────
// Every pair in a room should talk straight across. `roomDirectWeb.ts` keeps
// each pair's state; this part gives it hands: knocks that another member
// passes on, echoed probes, witness questions, and the choice of carrier while
// a pair has no working link. Data channel only: calls keep their own WebRTC
// connections, and media never travels through another member.

/** How often link states move forward. */
const DIRECT_WEB_TICK_MS = 500;
/** Links named in one heartbeat. */
const MAX_ADVERTISED_LINKS = 64;
/** An advertised link list older than this (three heartbeats) is not trusted. */
const ADVERTISED_LINKS_TTL_MS = 3 * ROOM_HEARTBEAT_MS + 2_000;
/** Members asked to carry one message for a pair without a direct link. */
const MAX_FALLBACK_CARRIERS = 2;
/** A knock makes us dial the same peer back at most this often. */
const KNOCK_ANSWER_GAP_MS = 10_000;
/** Heard from this recently counts as "still here" when another member asks. */
const WITNESS_FRESH_MS = 20_000;
/** Longest a dead channel can go unnoticed: own lines this young are sent again. */
const RESEND_WINDOW_MS = 25_000;
const MAX_RESEND_LINES = 30;
const MAX_HELD_SIGNALS = 200;

const directWeb = new RoomDirectWeb({
  now: () => Date.now(),
  clock: () => networkNow(),
  isOpen: (peerId) => meshRef?.getConnectedPeerIds().includes(peerId) ?? false,
  sendProbe: (peerId, probe) => sendOnDirectChannel(peerId, 'direct-probe', { ...probe, kind: 'ping' }),
  knock: knockThroughRoom,
  askWitnesses,
  onWitnessed: (peerId, witnessId) => {
    const roomId = sharedRoomWith(peerId);
    if (!roomId || departedAt.has(roomKey(roomId, peerId))) return;
    console.log(`[WebRTC-Bridge] 👀 ${witnessId} still sees ${peerId} — keeping them and knocking again`);
    lastHeardAt.set(roomKey(roomId, peerId), Date.now());
    meshRef?.punchRoomPeer?.(peerId);
  },
  meshPing: (peerId) => meshRef?.pingPeer?.(peerId),
  meshRttMs: (peerId, since) => meshRef?.getPeerRttMs?.(peerId, since) ?? null,
  onState: (peerId, state) => {
    if (state !== 'wait') console.log(`[WebRTC-Bridge] ${state === 'direct' ? '⚡ direct link to' : '↪️ no direct link to'} ${peerId}`);
    emitRoomLinks();
  },
  onProven: (peerId, proven) => {
    // Neighbours hear of a lost link before anything else we say, so they
    // relay for this pair again from the very next message.
    if (proven) { linksDirty = true; return; }
    heartbeatRooms();
    resendRecentLines(peerId);
  },
});
let directWebTimer: ReturnType<typeof setInterval> | null = null;
let linksDirty = false;

/** `${roomId}|${peerId}` -> the direct links that neighbour told us it has. */
const advertisedLinks = new Map<string, { links: Set<string>; at: number }>();
/** Call setup waiting for a direct channel to open, per peer, in order. */
const heldSignals = new Map<string, Array<{ at: number; envelope: SignalEnvelope & { to: string } }>>();
const knockAnsweredAt = new Map<string, number>();
/** Our own latest broadcasts that must not be lost with a dying channel. */
let recentLines: Array<{ at: number; envelope: SignalEnvelope }> = [];
const RESENT_TYPES = new Set<SignalEnvelope['msgType']>(['chat-message', 'media-state', 'screen-share-state']);

function isSharedRoomMember(roomId: string, peerId: string): boolean {
  const members = joinedRooms.get(roomId);
  const me = meshRef?.getPeerId();
  return !!members && !!me && members.has(me) && peerId !== me && members.has(peerId);
}

function sharedRoomWith(peerId: string): string | null {
  for (const roomId of joinedRooms.keys()) if (isSharedRoomMember(roomId, peerId)) return roomId;
  return null;
}

function isBlockedPeer(peerId: string): boolean {
  return loadBlocklistFromStorage().some((entry) => entry.peerId === peerId);
}

function sendOnDirectChannel(peerId: string, msgType: SignalEnvelope['msgType'], data: unknown): Promise<boolean> {
  const mesh = meshRef;
  const roomId = sharedRoomWith(peerId);
  if (!mesh || !roomId) return Promise.resolve(false);
  return mesh.send(SIGNAL_CHANNEL, peerId, { msgType, from: mesh.getPeerId(), to: peerId, roomId, data, ts: Date.now() } satisfies SignalEnvelope);
}

/** Connected members of `roomId` other than `exceptPeerId`. */
function roomNeighbours(mesh: MeshLike, roomId: string, exceptPeerId: string): string[] {
  return mesh.getConnectedPeerIds().filter((p) => p !== exceptPeerId && isSharedRoomMember(roomId, p));
}

/** Connected members known to have a direct link to `peerId`. */
function mutualPeers(mesh: MeshLike, roomId: string, peerId: string): string[] {
  const vouched = new Set(directWeb.witnessesOf(peerId));
  return mesh.getConnectedPeerIds().filter((p) => p !== peerId && !directWeb.needsFallback(p)
    && (vouched.has(p) || freshLinks(roomId, p)?.has(peerId)));
}

function freshLinks(roomId: string, peerId: string): Set<string> | null {
  const entry = advertisedLinks.get(roomKey(roomId, peerId));
  return entry && Date.now() - entry.at <= ADVERTISED_LINKS_TTL_MS ? entry.links : null;
}

/** Both ends say they reach each other directly, so nobody needs to relay. */
function isDirectPair(roomId: string, a: string, b: string): boolean {
  return !!freshLinks(roomId, a)?.has(b) && !!freshLinks(roomId, b)?.has(a);
}

/**
 * Only a neighbour's own word about its own links counts: a relayed or forged
 * list could otherwise silence the relay between two people who need it.
 */
function noteAdvertisedLinks(fromPeerId: string, envelope: SignalEnvelope): void {
  if (fromPeerId !== envelope.from) return;
  const key = roomKey(envelope.roomId, envelope.from);
  const links = (envelope.data as { links?: unknown } | undefined)?.links;
  if (!joinedRooms.has(envelope.roomId) || !Array.isArray(links)) { advertisedLinks.delete(key); return; }
  advertisedLinks.set(key, {
    links: new Set(links.filter((p): p is string => typeof p === 'string').slice(0, MAX_ADVERTISED_LINKS)),
    at: Date.now(),
  });
}

/**
 * Knock on a member we have no channel to, through the members who may see
 * both of us, and dial at the same moment. They dial back on hearing it, so
 * both sides punch at once without waiting for Gun. Our half must go out even
 * if earlier dials failed, or theirs arrives alone; the knock's own backoff
 * spaces these dials. With nobody to carry the knock it is an ordinary dial.
 */
function knockThroughRoom(peerId: string): void {
  const mesh = meshRef;
  const roomId = sharedRoomWith(peerId);
  if (!mesh || !roomId || isBlockedPeer(peerId)) return;
  const known = mutualPeers(mesh, roomId, peerId);
  const members = known.length ? known : roomNeighbours(mesh, roomId, peerId);
  // Right after joining, the only neighbour may be someone outside the room.
  const via = members.length ? members : mesh.getConnectedPeerIds().filter((p) => p !== peerId);
  const now = Date.now();
  const knock: SignalEnvelope = { msgType: 'direct-knock', from: mesh.getPeerId(), to: peerId, roomId, data: { id: newSignalId(mesh.getPeerId()) }, ts: now };
  for (const p of via) void mesh.send(SIGNAL_CHANNEL, p, knock).catch(() => undefined);
  if (via.length && mesh.punchRoomPeer) mesh.punchRoomPeer(peerId);
  else dialRoomPeer(peerId);
}

/** Someone in our room cannot reach us directly and is dialling right now. */
function handleDirectKnock(envelope: SignalEnvelope): void {
  const mesh = meshRef;
  const peerId = envelope.from;
  if (!mesh || !joinedRooms.get(envelope.roomId)?.has(mesh.getPeerId())) return;
  if (mesh.getConnectedPeerIds().includes(peerId) || isBlockedPeer(peerId)) return;
  const now = Date.now();
  if (now - (knockAnsweredAt.get(peerId) ?? 0) < KNOCK_ANSWER_GAP_MS) return;
  // A knock that started no dial (one is still pending) leaves the next one free to.
  if (mesh.punchRoomPeer) { if (mesh.punchRoomPeer(peerId)) knockAnsweredAt.set(peerId, now); return; }
  knockAnsweredAt.set(peerId, now);
  dialRoomPeer(peerId);
}

function handleDirectProbe(fromPeerId: string, envelope: SignalEnvelope): void {
  const mesh = meshRef;
  if (!mesh || fromPeerId !== envelope.from || envelope.to !== mesh.getPeerId()) return;
  if (!isSharedRoomMember(envelope.roomId, fromPeerId)) return;
  const data = envelope.data as { kind?: unknown; id?: unknown; t0?: unknown; t1?: unknown; t2?: unknown } | undefined;
  if (typeof data?.id !== 'string' || data.id.length > 64) return;
  lastHeardAt.set(roomKey(envelope.roomId, fromPeerId), Date.now());
  if (data.kind === 'ping') {
    const t1 = networkNow();
    void sendOnDirectChannel(fromPeerId, 'direct-probe', { kind: 'echo', id: data.id, t0: data.t0, t1, t2: networkNow() }).catch(() => undefined);
  } else if (data.kind === 'echo' && typeof data.t1 === 'number' && typeof data.t2 === 'number') {
    directWeb.handleEcho(fromPeerId, { id: data.id, t1: data.t1, t2: data.t2 });
  }
}

/** "Do you still see them?" to every member we reach. Returns how many were asked. */
function askWitnesses(peerId: string, id: string): number {
  const mesh = meshRef;
  const roomId = sharedRoomWith(peerId);
  if (!mesh || !roomId) return 0;
  const asked = roomNeighbours(mesh, roomId, peerId);
  for (const p of asked) void sendOnDirectChannel(p, 'peer-witness', { kind: 'ask', id, target: peerId }).catch(() => undefined);
  return asked.length;
}

function handlePeerWitness(fromPeerId: string, envelope: SignalEnvelope): void {
  // First-hand only, between two members of the same room.
  if (fromPeerId !== envelope.from || !isSharedRoomMember(envelope.roomId, fromPeerId)) return;
  const data = envelope.data as { kind?: unknown; id?: unknown; target?: unknown; seen?: unknown; direct?: unknown } | undefined;
  if (typeof data?.id !== 'string' || data.id.length > 64 || typeof data.target !== 'string') return;
  const target = data.target;
  if (data.kind === 'ask') {
    const heard = lastHeardAt.get(roomKey(envelope.roomId, target));
    const seen = isSharedRoomMember(envelope.roomId, target) && heard !== undefined && Date.now() - heard <= WITNESS_FRESH_MS;
    const direct = seen && directWeb.provenPeerIds().includes(target);
    void sendOnDirectChannel(fromPeerId, 'peer-witness', { kind: 'answer', id: data.id, target, seen, direct }).catch(() => undefined);
  } else if (data.kind === 'answer') {
    directWeb.handleWitness(target, fromPeerId, data.id, { seen: data.seen === true, direct: data.direct === true });
  }
}

/** Queue call setup while the direct channel opens. True when it was queued. */
function holdForDirect(mesh: MeshLike, envelope: SignalEnvelope & { to: string }): boolean {
  const peerId = envelope.to;
  // Worth waiting only when a member is known to reach both of us, so the
  // knock lands now. A newcomer nobody has linked to yet is never held up:
  // that would only delay the first sound of their voice.
  const hold = directWeb.shouldHold(peerId) && mutualPeers(mesh, envelope.roomId, peerId).length > 0;
  const queue = heldSignals.get(peerId) ?? [];
  if (!hold || queue.length >= MAX_HELD_SIGNALS) { releaseHeld(mesh, peerId); return false; }
  queue.push({ at: Date.now(), envelope });
  heldSignals.set(peerId, queue);
  return true;
}

function releaseHeld(mesh: MeshLike, peerId: string): void {
  const queue = heldSignals.get(peerId);
  if (!queue) return;
  heldSignals.delete(peerId);
  for (const { envelope } of queue) {
    if (departedAt.has(roomKey(envelope.roomId, peerId))) continue;
    routeDirected(mesh, envelope, true);
  }
}

/** Broadcast a line that is worth repeating if a channel turns out to be dead. */
function broadcastRoomLine(envelope: SignalEnvelope): void {
  if (!meshRef) return;
  if (RESENT_TYPES.has(envelope.msgType) && joinedRooms.has(envelope.roomId)) {
    const now = Date.now();
    recentLines = recentLines
      // Only the newest camera/mic or screen state is still true.
      .filter((l) => now - l.at <= RESEND_WINDOW_MS && (l.envelope.msgType === 'chat-message' || l.envelope.msgType !== envelope.msgType))
      .slice(-(MAX_RESEND_LINES - 1));
    recentLines.push({ at: now, envelope });
  }
  meshRef.broadcast(SIGNAL_CHANNEL, envelope);
}

/**
 * Nobody relays for a direct pair, so what we said just before the link died
 * may be lost. Send it once more; chat lines are deduplicated by their id.
 */
function resendRecentLines(peerId: string): void {
  const now = Date.now();
  for (const { at, envelope } of recentLines) {
    if (now - at > RESEND_WINDOW_MS || !isSharedRoomMember(envelope.roomId, peerId)) continue;
    sendDirected({ ...envelope, to: peerId });
  }
}

function forgetRoomLink(peerId: string): void {
  if (!directWeb.has(peerId)) return;
  directWeb.forget(peerId);
  knockAnsweredAt.delete(peerId);
  linksDirty = true;
  emitRoomLinks();
}

function tickDirectWeb(): void {
  const mesh = meshRef;
  if (!mesh || roomGraphPaused) return;
  const me = mesh.getPeerId();
  const members = new Set<string>();
  for (const room of joinedRooms.values()) {
    if (room.has(me)) for (const p of room) if (p !== me) members.add(p);
  }
  directWeb.sync(members);
  directWeb.tick();
  const now = Date.now();
  for (const [peerId, queue] of [...heldSignals]) {
    if (!directWeb.shouldHold(peerId) || now - queue[0]!.at >= OPEN_HORIZON_MS) releaseHeld(mesh, peerId);
  }
  if (linksDirty) {
    linksDirty = false;
    heartbeatRooms();
  }
}

function stopDirectWeb(): void {
  if (directWebTimer) clearInterval(directWebTimer);
  directWebTimer = null;
  directWeb.reset();
  heldSignals.clear();
  advertisedLinks.clear();
  knockAnsweredAt.clear();
  recentLines = [];
  linksDirty = false;
  emitRoomLinks();
}

export interface RoomLinkStatus extends RoomLinkInfo {
  /** False in fallback when no neighbour is left to carry anything. */
  hasCarrier: boolean;
}

const roomLinkHandlers = new Set<() => void>();
function emitRoomLinks(): void {
  for (const h of roomLinkHandlers) {
    try { h(); } catch { /* ignore */ }
  }
}

/** The data link to every member of the room we are in. */
export function getRoomLinks(): RoomLinkStatus[] {
  const connected = meshRef?.getConnectedPeerIds() ?? [];
  return directWeb.list().map((l) => ({ ...l, hasCarrier: connected.some((p) => p !== l.peerId) }));
}

/** Fires whenever a room member's link state changes. */
export function onRoomLinksChange(handler: () => void): () => void {
  roomLinkHandlers.add(handler);
  return () => { roomLinkHandlers.delete(handler); };
}

export type { RoomLinkState };

function relayRoomAnnouncement(fromPeerId: string, envelope: SignalEnvelope): void {
  if (!meshRef || !RELAYED_ANNOUNCEMENTS.has(envelope.msgType)) return;
  // Addressed to us alone: passing it on could only bring it back.
  if (envelope.to) return;
  const hops = envelope.hops ?? 0;
  if (hops >= MAX_SIGNAL_HOPS) return;
  // Members forward a room's announcements across the hop budget. A node
  // outside the room forwards only first-hop ones: a newcomer whose only
  // mesh link is a non-member (common right after joining, while direct
  // links are still being dialled) was otherwise unreachable, and the room
  // only heard them once a direct link formed, often minutes later.
  // The shared network chat is open to everyone connected, inside the Brain
  // or not, so every node carries its lines across the full hop budget.
  const openChat = (envelope.msgType === 'chat-message' || envelope.msgType === 'chat-here')
    && isNetworkChatRoom(envelope.roomId);
  if (!openChat && !joinedRooms.has(envelope.roomId) && hops > 0) return;
  const next = { ...envelope, hops: hops + 1 };
  for (const peerId of reachablePeerIds(meshRef)) {
    if (peerId === fromPeerId || peerId === envelope.from) continue;
    // They already have it straight from the sender.
    if (isDirectPair(envelope.roomId, envelope.from, peerId)) continue;
    void meshRef.send(SIGNAL_CHANNEL, peerId, next).catch(() => undefined);
  }
}

// ── Incoming Handler ───────────────────────────────────────────────────

function handleIncoming(fromPeerId: string, raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const envelope = raw as SignalEnvelope;
  if (typeof envelope.msgType !== 'string' || !envelope.roomId) return;

  const myPeerId = meshRef?.getPeerId();
  if (envelope.from === myPeerId) return;
  // Probes time one direct channel, so they are answered at once and never relayed.
  if (envelope.msgType === 'direct-probe') { handleDirectProbe(fromPeerId, envelope); return; }

  // Deduplicate: a relayed copy and the direct copy must not both act.
  const dedupKey = signalDedupKey(envelope);
  if (seenSignals.has(dedupKey)) return;
  rememberSignal(dedupKey);

  if (envelope.msgType !== 'room-moderation' && isRemovedFromRoom(envelope.roomId, envelope.from, envelope.userId)) {
    if (envelope.msgType === 'join-room' || envelope.msgType === 'room-hello') {
      roomGuard?.onRemovedKnock(envelope.roomId, envelope.from);
    }
    return;
  }

  // Newcomers trust a list that reaches them straight from the host, so the
  // host's device never passes on anyone else's.
  if (envelope.msgType === 'room-moderation' && myPeerId && meetingHostPeerId(envelope.roomId) === myPeerId) return;

  // Directed signal for someone else: relay one hop if we can reach them,
  // so A and C can negotiate media through B when they share no edge.
  if (envelope.to && envelope.to !== myPeerId) {
    relayDirected(fromPeerId, envelope);
    return;
  }
  relayRoomAnnouncement(fromPeerId, envelope);
  if (envelope.msgType === 'room-moderation') {
    if (isMeetingRoom(envelope.roomId)) {
      // A forwarded copy is not first-hand, whoever forwarded it.
      const original = !envelope.hops && envelope.from === fromPeerId;
      roomGuard?.onModeration(envelope.roomId, original ? fromPeerId : null, envelope.data);
    }
    return;
  }
  noteNetworkRoomTraffic(envelope);

  const fromKey = roomKey(envelope.roomId, envelope.from);
  if (envelope.msgType === 'join-room' || envelope.msgType === 'room-hello') {
    // A fresh join is the only thing that brings a departed peer back.
    departedAt.delete(fromKey);
  } else if (
    envelope.msgType !== 'leave-room'
    // History is about the chat log, not room membership: a peer that left
    // the call may still be reading the room's chat.
    && envelope.msgType !== 'chat-history-request'
    && envelope.msgType !== 'chat-history'
    // The shared network chat does not depend on being in the Brain: someone
    // who walked out of the Brain to Explore keeps chatting with it.
    && !((envelope.msgType === 'chat-message' || envelope.msgType === 'chat-here') && isNetworkChatRoom(envelope.roomId))
  ) {
    const left = departedAt.get(fromKey);
    if (left !== undefined && (envelope.ts ?? 0) <= left + 1_000) return;
    if (left !== undefined && envelope.msgType !== 'presence') return;
    if (left !== undefined) departedAt.delete(fromKey);
  }
  if (envelope.msgType !== 'leave-room' && joinedRooms.has(envelope.roomId)) {
    lastHeardAt.set(fromKey, Date.now());
  }

  // A peer we evicted for going quiet is talking again: they never left.
  // Restore membership and tell the call layer, so it reconnects (or keeps)
  // their audio right away instead of waiting for them to re-join.
  if (envelope.msgType !== 'leave-room' && silentAt.has(fromKey)) {
    silentAt.delete(fromKey);
    const room = joinedRooms.get(envelope.roomId);
    if (room && myPeerId && room.has(myPeerId)) {
      room.add(envelope.from);
      console.log(`[WebRTC-Bridge] 🔔 ${envelope.from} is back in ${envelope.roomId}`);
      if (envelope.msgType !== 'join-room') {
        for (const h of signalHandlers) {
          try {
            h({
              msgType: 'join-room',
              from: envelope.from,
              roomId: envelope.roomId,
              userId: envelope.userId,
              username: envelope.username,
              ts: envelope.ts,
            });
          } catch { /* ignore */ }
        }
      }
    }
  }

  switch (envelope.msgType) {
    case 'room-heartbeat':
      noteAdvertisedLinks(fromPeerId, envelope);
      break;

    case 'direct-knock':
      handleDirectKnock(envelope);
      break;

    case 'peer-witness':
      handlePeerWitness(fromPeerId, envelope);
      break;

    case 'join-room': {
      // A peer wants to join a room we're in
      const room = joinedRooms.get(envelope.roomId);
      if (room && myPeerId) {
        room.add(envelope.from);
        dialRoomPeer(envelope.from);
        console.log(`[WebRTC-Bridge] 👋 ${envelope.from} joined room ${envelope.roomId}`);
        
        // Send room-sync so joining peer knows who's here
        sendDirected({
          msgType: 'room-sync',
          from: myPeerId,
          to: envelope.from,
          roomId: envelope.roomId,
          participants: Array.from(room),
          userId: envelope.userId,
          ts: Date.now(),
        });
      }
      // Forward to handlers (WebRTCManager will create offer)
      for (const h of signalHandlers) {
        try { h(envelope); } catch { /* ignore */ }
      }
      break;
    }

    case 'room-sync': {
      // We're joining and received the participant list
      const room = joinedRooms.get(envelope.roomId);
      if (room) {
        const participants = envelope.participants ?? [];
        // A peer we dropped (left, or dead on every channel) comes back by
        // talking to us, not because someone else still lists them; a
        // relisted ghost otherwise bounced between peers for good.
        const dropped = (p: string) =>
          isRemovedFromRoom(envelope.roomId, p) || p !== envelope.from && (departedAt.has(roomKey(envelope.roomId, p)) || silentAt.has(roomKey(envelope.roomId, p)));
        for (const p of participants) {
          if (dropped(p)) continue;
          // A newly listed member gets a fresh clock: an old timestamp from an
          // earlier visit must not make them look long gone before the call forms.
          const key = roomKey(envelope.roomId, p);
          if (!room.has(p) || !lastHeardAt.has(key)) lastHeardAt.set(key, Date.now());
          room.add(p);
          dialRoomPeer(p);
        }
        envelope.participants = participants.filter((p) => !dropped(p));
      }
      for (const h of signalHandlers) {
        try { h(envelope); } catch { /* ignore */ }
      }
      break;
    }

    case 'leave-room': {
      const room = joinedRooms.get(envelope.roomId);
      if (room) {
        console.log(`[WebRTC-Bridge] 👋 ${envelope.from} left room ${envelope.roomId}`);
      }
      evictRoomPeer(envelope.roomId, envelope.from, 'left');
      for (const h of signalHandlers) {
        try { h(envelope); } catch { /* ignore */ }
      }
      break;
    }

    case 'offer':
    case 'answer':
    case 'candidate': {
      console.log(`[WebRTC-Bridge] 📥 Received ${envelope.msgType} from ${envelope.from}`);
      if ((envelope.hops ?? 0) > 0) directWeb.noteRelayedSetup(envelope.from);
      for (const h of signalHandlers) {
        try { h(envelope); } catch { /* ignore */ }
      }
      break;
    }

    case 'camera-view':
    case 'screen-view': {
      for (const h of signalHandlers) {
        try { h(envelope); } catch { /* ignore */ }
      }
      break;
    }

    case 'screen-share-state': {
      console.log(`[WebRTC-Bridge] 🖥️ Received screen share state from ${envelope.from}`);
      for (const h of signalHandlers) {
        try { h(envelope); } catch { /* ignore */ }
      }
      break;
    }

    case 'media-state': {
      for (const h of signalHandlers) {
        try { h(envelope); } catch { /* ignore */ }
      }
      break;
    }


    case 'reconnect-request':
    case 'reconnect-ack': {
      console.log(`[WebRTC-Bridge] 🔄 Received ${envelope.msgType} from ${envelope.from}`);
      for (const h of signalHandlers) {
        try { h(envelope); } catch { /* ignore */ }
      }
      break;
    }

    case 'chat-here': {
      if (!isNetworkChatRoom(envelope.roomId)) return;
      const open = (envelope.data as { open?: unknown } | undefined)?.open !== false;
      if (open) {
        chatHerePeers.set(envelope.from, {
          peerId: envelope.from,
          userId: typeof envelope.userId === 'string' ? envelope.userId.slice(0, 200) : undefined,
          username: typeof envelope.username === 'string' ? envelope.username.slice(0, 80) : undefined,
          seenAt: Date.now(),
        });
      } else {
        chatHerePeers.delete(envelope.from);
      }
      emitChatHere();
      break;
    }

    case 'room-game':
      for (const h of roomGameHandlers) {
        try { h(envelope.roomId, envelope.from, envelope.data); } catch { /* ignore */ }
      }
      break;

    case 'chat-message': {
      if (!envelope.data || typeof envelope.data !== 'object') return;
      const data = envelope.data as { id?: string; text?: string; ts?: number; avatarRef?: string; replyToId?: string; replyToUsername?: string; replyToPreview?: string; infinityReplyTo?: string; infinityLearn?: unknown };
      // Cap untrusted inbound text so a malformed or hostile peer cannot
      // push unbounded strings into every room member's chat log.
      const text = typeof data.text === 'string' ? data.text.trim().slice(0, CHAT_WIRE_MAX_LENGTH) : '';
      if (!text) return;
      const message: RoomChatMessage = {
        id: data.id ?? `${envelope.roomId}:${envelope.from}:${envelope.ts}`,
        roomId: envelope.roomId,
        senderPeerId: envelope.from,
        senderUserId: envelope.userId,
        senderUsername: envelope.username,
        senderAvatarRef: typeof data.avatarRef === "string" ? data.avatarRef : envelope.avatarRef,
        text,
        // A live line was sent moments ago; a stamp far from now means the
        // sender's device clock is wrong, so place it when it arrived.
        ts: reconcileLiveTimestamp(typeof data.ts === 'number' ? data.ts : envelope.ts),
        replyToId: typeof data.replyToId === 'string' ? data.replyToId : undefined,
        replyToUsername: typeof data.replyToUsername === 'string' ? data.replyToUsername : undefined,
        replyToPreview: typeof data.replyToPreview === 'string' ? data.replyToPreview : undefined,
        infinityReplyTo: typeof data.infinityReplyTo === 'string' ? data.infinityReplyTo.slice(0, 200) : undefined,
        infinityLearn: data.infinityLearn === true && isLearnableRoom(envelope.roomId) ? true : undefined,
      };
      appendRoomChatMessage(message);
      break;
    }

    case 'chat-history-request': {
      answerChatHistoryRequest(envelope);
      break;
    }

    case 'chat-history': {
      receiveChatHistory(envelope);
      break;
    }

    case 'presence': {
      if (!envelope.data || typeof envelope.data !== 'object') return;
      const data = envelope.data as {
        avatarId?: string;
        color?: string;
        position?: unknown;
        local?: unknown;
        pv?: unknown;
        boat?: unknown;
        ghost?: unknown;
        riding?: unknown;
        watching?: unknown;
      };
      const vec3 = (v: unknown): [number, number, number] | undefined =>
        Array.isArray(v) && v.length === 3
        && v.every((n) => typeof n === 'number' && Number.isFinite(n))
          ? ([v[0], v[1], v[2]] as [number, number, number])
          : undefined;
      const pos = vec3(data.position);
      const local = vec3(data.local);
      const pv = typeof data.pv === 'number' && Number.isFinite(data.pv) ? data.pv : undefined;
      const presence: RoomPresence = {
        roomId: envelope.roomId,
        peerId: envelope.from,
        userId: envelope.userId,
        username: envelope.username,
        avatarId: typeof data.avatarId === 'string' ? data.avatarId : undefined,
        color: typeof data.color === 'string' ? data.color : undefined,
        position: pos,
        local,
        pv,
        boat: data.boat && typeof data.boat === 'object' ? data.boat : undefined,
        ghost: data.ghost === true ? true : undefined,
        riding: data.riding === true ? true : undefined,
        watching: data.watching === true ? true : undefined,
        ts: envelope.ts,
      };
      let bucket = roomPresenceLog.get(envelope.roomId);
      if (!bucket) {
        bucket = new Map();
        roomPresenceLog.set(envelope.roomId, bucket);
      }
      // A relayed copy can arrive after a newer direct one. Never let an
      // older update move an avatar back to where it was.
      const known = bucket.get(envelope.from);
      if (known && (envelope.ts ?? 0) <= known.ts) return;
      bucket.set(envelope.from, presence);
      if (joinedRooms.has(envelope.roomId)) dialRoomPeer(envelope.from);
      for (const handler of roomPresenceHandlers) {
        try { handler(presence); } catch { /* ignore */ }
      }
      break;
    }

    case 'room-hello': {
      // A peer just joined the room (or is rediscovering us). Reply
      // directly with our room participant list and our last presence
      // so they don't have to wait for the next periodic broadcast.
      const room = joinedRooms.get(envelope.roomId);
      if (room && myPeerId && room.has(myPeerId)) {
        const alreadyKnown = room.has(envelope.from);
        room.add(envelope.from);
        dialRoomPeer(envelope.from);
        sendDirected({
          msgType: 'room-sync',
          from: myPeerId,
          to: envelope.from,
          roomId: envelope.roomId,
          participants: Array.from(room),
          ts: Date.now(),
        });
        // Replay our latest presence directly so their UI hydrates immediately.
        const mine = myLastPresence.get(envelope.roomId);
        if (mine) {
          sendDirected({
            msgType: 'presence',
            from: myPeerId,
            to: envelope.from,
            roomId: envelope.roomId,
            userId: mine.userId,
            username: mine.username,
            data: {
              avatarId: mine.avatarId,
              color: mine.color,
              position: mine.position,
              local: mine.local,
              pv: mine.pv,
              boat: mine.boat,
              ghost: mine.ghost,
              riding: mine.riding,
              watching: mine.watching,
            },
            ts: Date.now(),
          });
        }
        // Also surface to local handlers as a synthetic peer-joined hint.
        // Only do this when this is a genuinely new room member for this
        // tab. Repeated `room-hello` packets from the inline preview and
        // floating dock used to synthesize join-room repeatedly, causing
        // offer/glare storms that broke live A/V.
        if (!alreadyKnown) {
          for (const h of signalHandlers) {
            try {
              h({
                msgType: 'join-room',
                from: envelope.from,
                roomId: envelope.roomId,
                userId: envelope.userId,
                username: envelope.username,
                ts: envelope.ts,
              });
            } catch { /* ignore */ }
          }
        }
      }
      break;
    }
  }
}

/** Keep a reaction. False when the line is an ordinary message. */
function takeReaction(message: RoomChatMessage): boolean {
  const reaction = readReaction(message.text.slice(message.text.indexOf('\u0001') + 1));
  if (!reaction) return false;
  const held = roomReactions.get(message.roomId) ?? new Map<string, RoomChatMessage>();
  const key = JSON.stringify([reaction.target, reaction.emoji, message.senderUserId ?? message.senderPeerId]);
  if (!supersedes(message, held.get(key))) return true;
  held.delete(key);
  held.set(key, message);
  if (held.size > MAX_REACTIONS_PER_ROOM) held.delete(held.keys().next().value!);
  roomReactions.set(message.roomId, held);
  observeCausalTimestamp(message.ts);
  for (const handler of roomReactionHandlers) {
    try { handler(message.roomId); } catch { /* ignore */ }
  }
  return true;
}

function appendRoomChatMessage(message: RoomChatMessage): void {
  if (takeReaction(message)) return;
  const existing = roomChatLog.get(message.roomId) ?? [];
  if (existing.some((entry) => entry.id === message.id)) {
    return;
  }
  existing.push(message);
  observeCausalTimestamp(message.ts);
  if (existing.length > MAX_CHAT_MESSAGES_PER_ROOM) {
    existing.splice(0, existing.length - MAX_CHAT_MESSAGES_PER_ROOM);
  }
  roomChatLog.set(message.roomId, existing);
  for (const handler of roomChatHandlers) {
    try { handler(message); } catch { /* ignore */ }
  }
}

/** Peer ids the local user has blocked (any direction). */
function blockedPeerIds(): Set<string> {
  try {
    return new Set(loadBlocklistFromStorage().map((e) => e.peerId));
  } catch {
    return new Set();
  }
}

function isBlockedSender(message: RoomChatMessage, blocked: Set<string>): boolean {
  return blocked.has(message.senderPeerId)
    || (message.senderUserId !== undefined && blocked.has(message.senderUserId));
}

/** Test/internal: newest-first selection of messages to send, oldest-first packets. */
export function buildChatHistoryPackets(
  messages: RoomChatMessage[],
  have: Set<string> = new Set(),
  blocked: Set<string> = new Set(),
): RoomChatMessage[][] {
  const picked: RoomChatMessage[] = [];
  let total = 0;
  const sorted = causalOrder(messages);
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const m = sorted[i]!;
    if (have.has(m.id) || isBlockedSender(m, blocked)) continue;
    if (total + m.text.length > HISTORY_MAX_TOTAL_CHARS) break;
    total += m.text.length;
    picked.push(m);
  }
  picked.reverse();
  const packets: RoomChatMessage[][] = [];
  let current: RoomChatMessage[] = [];
  let size = 0;
  for (const m of picked) {
    const len = m.text.length + (m.replyToPreview?.length ?? 0) + 200;
    if (current.length > 0 && size + len > HISTORY_PACKET_CHARS) {
      packets.push(current);
      current = [];
      size = 0;
    }
    current.push(m);
    size += len;
  }
  if (current.length > 0) packets.push(current);
  return packets;
}

function answerChatHistoryRequest(envelope: SignalEnvelope): void {
  if (!meshRef) return;
  const log = roomChatLog.get(envelope.roomId) ?? [];
  const reactions = getRoomReactions(envelope.roomId);
  if (log.length === 0 && reactions.length === 0) return;
  const key = roomKey(envelope.roomId, envelope.from);
  const now = Date.now();
  const last = historyRepliedAt.get(key) ?? 0;
  if (now - last < HISTORY_REPLY_COOLDOWN_MS) return;
  historyRepliedAt.set(key, now);
  const blocked = blockedPeerIds();
  // Never serve history to a peer we blocked.
  if (blocked.has(envelope.from) || (envelope.userId && blocked.has(envelope.userId))) return;
  const haveRaw = (envelope.data as { have?: unknown } | undefined)?.have;
  const have = new Set(
    Array.isArray(haveRaw) ? haveRaw.filter((v): v is string => typeof v === 'string').slice(0, 500) : [],
  );
  const packets = buildChatHistoryPackets(log, have, blocked);
  const news = reactions.filter((m) => !have.has(m.id) && !isBlockedSender(m, blocked));
  let room = 0;
  for (const m of news) {
    const size = JSON.stringify(m).length + 1;
    if (size > room) { packets.push([]); room = REACTION_PACKET_CHARS; }
    packets[packets.length - 1]!.push(m);
    room -= size;
  }
  const myPeerId = meshRef.getPeerId();
  packets.forEach((messages, index) => {
    historySeq += 1;
    void meshRef?.send(SIGNAL_CHANNEL, envelope.from, {
      msgType: 'chat-history',
      from: myPeerId,
      to: envelope.from,
      roomId: envelope.roomId,
      data: { id: `hist:${now}:${historySeq}`, part: index, parts: packets.length, messages },
      ts: now + index,
    } satisfies SignalEnvelope).catch(() => undefined);
  });
}

function str(v: unknown, max = 500): string | undefined {
  return typeof v === 'string' && v ? v.slice(0, max) : undefined;
}

function receiveChatHistory(envelope: SignalEnvelope): void {
  const raw = (envelope.data as { messages?: unknown } | undefined)?.messages;
  if (!Array.isArray(raw)) return;
  const blocked = blockedPeerIds();
  const incoming: RoomChatMessage[] = [];
  for (const item of raw.slice(0, MAX_CHAT_MESSAGES_PER_ROOM)) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    const id = str(m.id);
    const senderPeerId = str(m.senderPeerId);
    const text = typeof m.text === 'string' ? m.text.trim().slice(0, HISTORY_MAX_TEXT_CHARS) : '';
    const ts = typeof m.ts === 'number' && Number.isFinite(m.ts) ? m.ts : NaN;
    if (!id || !senderPeerId || !text || Number.isNaN(ts)) continue;
    // A history packet can't move a message into another room.
    if (m.roomId !== undefined && m.roomId !== envelope.roomId) continue;
    const message: RoomChatMessage = {
      id,
      roomId: envelope.roomId,
      senderPeerId,
      senderUserId: str(m.senderUserId),
      senderUsername: str(m.senderUsername, 120),
      senderAvatarRef: str(m.senderAvatarRef),
      text,
      ts,
      replyToId: str(m.replyToId),
      replyToUsername: str(m.replyToUsername, 120),
      replyToPreview: str(m.replyToPreview),
      infinityReplyTo: str(m.infinityReplyTo, 200),
      infinityLearn: m.infinityLearn === true ? true : undefined,
    };
    if (isBlockedSender(message, blocked)) continue;
    incoming.push(message);
  }
  mergeRoomChatHistory(envelope.roomId, incoming);
}

/**
 * Test/internal: fold older messages into a room log. Unlike live
 * messages, history does not fire `onRoomChatMessage` handlers, so it never
 * re-triggers speech, learning or notifications; views re-read the log
 * when `onRoomChatHistory` fires.
 */
export function mergeRoomChatHistory(roomId: string, received: RoomChatMessage[]): number {
  const messages = received.filter((m) => !takeReaction(m));
  if (messages.length === 0) return 0;
  const existing = roomChatLog.get(roomId) ?? [];
  const ids = new Set(existing.map((m) => m.id));
  let added = 0;
  for (const m of messages) {
    if (ids.has(m.id)) continue;
    ids.add(m.id);
    existing.push(m);
    added += 1;
  }
  if (added === 0) return 0;
  for (const m of messages) observeCausalTimestamp(m.ts);
  const ordered = causalOrder(existing);
  existing.splice(0, existing.length, ...ordered);
  if (existing.length > MAX_CHAT_MESSAGES_PER_ROOM) {
    existing.splice(0, existing.length - MAX_CHAT_MESSAGES_PER_ROOM);
  }
  roomChatLog.set(roomId, existing);
  for (const handler of roomChatHistoryHandlers) {
    try { handler(roomId); } catch { /* ignore */ }
  }
  return added;
}

function sendChatHistoryRequest(roomId: string, peerIds: string[]): void {
  if (!meshRef || peerIds.length === 0) return;
  const myPeerId = meshRef.getPeerId();
  const have = [
    ...(roomChatLog.get(roomId) ?? []).slice(-MAX_CHAT_MESSAGES_PER_ROOM),
    ...getRoomReactions(roomId).slice(-MAX_REACTION_IDS_ASKED),
  ].map((m) => m.id);
  const now = Date.now();
  for (const peerId of peerIds) {
    historySeq += 1;
    void meshRef.send(SIGNAL_CHANNEL, peerId, {
      msgType: 'chat-history-request',
      from: myPeerId,
      to: peerId,
      roomId,
      data: { id: `histreq:${now}:${historySeq}`, have },
      ts: now,
    } satisfies SignalEnvelope).catch(() => undefined);
  }
}

// ── Public API ─────────────────────────────────────────────────────────

let unsubDepartures: (() => void) | null = null;

/** Mirrors the mesh's PEER_GONE_AFTER_SILENCE_MS: room traffic newer than this keeps a peer. */
const MESH_SILENT_DEPARTURE_MS = 5 * 60_000;

/** True if anything from `peerId` (direct or relayed) reached any room since `since`. */
function heardInRoomsSince(peerId: string, since: number): boolean {
  for (const [key, at] of lastHeardAt) {
    if (at >= since && key.endsWith(`|${peerId}`)) return true;
  }
  return (networkRoomHeardAt.get(peerId) ?? 0) >= since;
}

/**
 * Preserve the distinction between an explicit goodbye, local shutdown and
 * missing mesh traffic. Only the media layer knows whether a call is alive.
 */
export function handleMeshPeerDeparted(peerId: string, reason: 'left' | 'local' | 'silent' = 'left'): void {
  const rooms = new Set<string>([...joinedRooms.keys(), ...roomPresenceLog.keys()]);
  for (const roomId of rooms) {
    const key = roomKey(roomId, peerId);
    const known = joinedRooms.get(roomId)?.has(peerId) || roomPresenceLog.get(roomId)?.has(peerId) || lastHeardAt.has(key) || silentAt.has(key);
    if (!known) continue;
    if (joinedRooms.has(roomId)) {
      evictRoomPeer(roomId, peerId, reason);
    } else {
      roomPresenceLog.get(roomId)?.delete(peerId);
      for (const h of presenceRemovedHandlers) { try { h(roomId, peerId); } catch { /* ignore */ } }
    }
    // evictRoomPeer already forwards a silent notification for joined rooms.
    if (reason !== 'silent' || !joinedRooms.has(roomId)) {
      for (const h of signalHandlers) {
        try { h({ msgType: 'leave-room', from: peerId, roomId, ts: Date.now(), data: { reason } }); } catch { /* ignore */ }
      }
    }
  }
  networkRoomHeardAt.delete(peerId);
  if (chatHerePeers.delete(peerId)) emitChatHere();
}

/**
 * We are switching the mesh off: tell every room and the shared chat we are
 * leaving while the links are still open, then let go of everyone locally
 * (calls close, avatars go). Our own membership is kept so switching the mesh
 * back on rejoins the same room.
 */
export function announceMeshGoodbye(): void {
  if (!meshRef) return;
  pauseRoomGraph();
  const myPeerId = meshRef.getPeerId();
  for (const [roomId, members] of joinedRooms) {
    if (!members.has(myPeerId)) continue;
    meshRef.broadcast(SIGNAL_CHANNEL, { msgType: 'leave-room', from: myPeerId, roomId, ts: Date.now() } satisfies SignalEnvelope);
  }
  meshRef.broadcast(SIGNAL_CHANNEL, { msgType: 'chat-here', from: myPeerId, roomId: BRAIN_ROOM_ID, data: { open: false }, ts: Date.now() } satisfies SignalEnvelope);
  const others = new Set<string>();
  for (const members of joinedRooms.values()) for (const peerId of members) if (peerId !== myPeerId) others.add(peerId);
  for (const presences of roomPresenceLog.values()) for (const peerId of presences.keys()) if (peerId !== myPeerId) others.add(peerId);
  for (const peerId of chatHerePeers.keys()) others.add(peerId);
  for (const peerId of others) handleMeshPeerDeparted(peerId, 'local');
}

export function startSignalingBridge(mesh: MeshLike): () => void {
  // Measure the device clock once so outgoing chat lines carry true time.
  void syncNetworkClock();
  if (meshSource === mesh && unsubChannel) return () => stopSignalingBridge();

  stopSignalingBridge();
  meshSource = mesh;
  meshRef = gateMesh(mesh);
  // Private-room signals only count when they came through the member-only
  // path (verified by the mesh); a copy on the public channel is dropped.
  unsubChannel = mesh.onMessage(SIGNAL_CHANNEL, (peerId, raw) => {
    if (privateRoomOf(raw)) return;
    handleIncoming(peerId, raw);
  });
  setPrivateRoomIncomingHandler((peerId, raw) => {
    if (privateRoomOf(raw)) handleIncoming(peerId, raw);
  });
  subscribeRoomGraph();
  const offBeforeStop = mesh.onBeforeStop?.(() => announceMeshGoodbye());
  const offDeparted = mesh.onPeerDeparted?.((peerId, reason) => {
    // Silence on our direct link is not silence in the room: room members
    // need not share an edge, and their relayed traffic proves they are here.
    if (reason === 'silent' && heardInRoomsSince(peerId, Date.now() - MESH_SILENT_DEPARTURE_MS)) return;
    handleMeshPeerDeparted(peerId, reason === 'silent' ? 'silent' : 'left');
  });
  unsubDepartures = () => { offBeforeStop?.(); offDeparted?.(); };
  // Seed snapshot so the first poll diff doesn't fire for already-known peers.
  knownPeerSnapshot = new Set(mesh.getConnectedPeerIds());
  // Poll every 2s for newly opened mesh edges; replay our active rooms +
  // own presence to each new peer so room membership survives the cold-
  // start race where joinedRooms was populated before the edge existed.
  meshExpansionTimer = setInterval(() => {
    if (!meshRef) return;
    // Relayed peers (stalled direct dial) get the same room replay, so chat
    // and presence reach them over the relay.
    const current = [...meshRef.getConnectedPeerIds(), ...(meshRef.getRelayedPeerIds?.() ?? [])];
    const currentSet = new Set(current);
    const newPeers: string[] = [];
    for (const pid of current) {
      if (!knownPeerSnapshot.has(pid)) newPeers.push(pid);
    }
    knownPeerSnapshot = currentSet;
    maybeResumeRoomGraph(meshRef, newPeers.length);
    for (const members of joinedRooms.values()) for (const peer of members) dialRoomPeer(peer);
    if (newPeers.length === 0) return;
    for (const roomId of historyInterest.keys()) {
      sendChatHistoryRequest(roomId, newPeers.slice(0, HISTORY_FANOUT));
    }
    const myPeerId = meshRef.getPeerId();
    // A new link can put us in reach of room members we never heard from:
    // a direct Brain entry announces before any link exists, and the
    // directed join-room below only reaches the new neighbour itself. Ask
    // the room (relayed) who is there, the way re-entering the Brain does.
    for (const [roomId, members] of joinedRooms) {
      if (members.has(myPeerId)) helloRoom(roomId);
    }
    for (const newPeerId of newPeers) {
      for (const [roomId, members] of joinedRooms) {
        if (!members.has(myPeerId)) continue;
        // Re-announce our membership directly to the new peer.
        meshRef.send(SIGNAL_CHANNEL, newPeerId, {
          msgType: 'join-room',
          from: myPeerId,
          to: newPeerId,
          roomId,
          ts: Date.now(),
        } satisfies SignalEnvelope).catch(() => undefined);
        // Replay our latest presence so their avatar list hydrates fast.
        const mine = myLastPresence.get(roomId);
        if (mine) {
          meshRef.send(SIGNAL_CHANNEL, newPeerId, {
            msgType: 'presence',
            from: myPeerId,
            to: newPeerId,
            roomId,
            userId: mine.userId,
            username: mine.username,
            data: {
              avatarId: mine.avatarId,
              color: mine.color,
              position: mine.position,
              local: mine.local,
              pv: mine.pv,
              boat: mine.boat,
              ghost: mine.ghost,
              riding: mine.riding,
              watching: mine.watching,
            },
            ts: Date.now(),
          } satisfies SignalEnvelope).catch(() => undefined);
        }
      }
    }
  }, 2000);
  directWebTimer = setInterval(tickDirectWeb, DIRECT_WEB_TICK_MS);
  // Chat views opened before the mesh was up: ask now.
  for (const roomId of historyInterest.keys()) {
    sendChatHistoryRequest(roomId, knownPeerSnapshot.size ? Array.from(knownPeerSnapshot).slice(0, HISTORY_FANOUT) : []);
  }
  // Announce a room joined before the bridge (re)started, then ask who is
  // already there, so the call forms now rather than on the next edge churn.
  if (activeJoin) {
    const { roomId, userId, username } = activeJoin;
    announceJoinRoom(roomId, userId, username);
    helloRoom(roomId);
  }
  console.log('[WebRTC-Bridge] ✅ Signaling bridge started');
  return () => stopSignalingBridge();
}

export function stopSignalingBridge(): void {
  roomDialAt.clear();
  for (const timer of graphLeaveChecks.values()) clearTimeout(timer);
  graphLeaveChecks.clear();
  leaveRoomGraph();
  unsubRoomGraph?.();
  unsubRoomGraph = null;
  pendingInbox.clear();
  roomGraphPaused = false;
  roomGraphSawOff = false;
  unsubDepartures?.();
  unsubDepartures = null;
  if (unsubChannel) {
    unsubChannel();
    unsubChannel = null;
  }
  if (meshExpansionTimer) {
    clearInterval(meshExpansionTimer);
    meshExpansionTimer = null;
  }
  knownPeerSnapshot.clear();
  stopDirectWeb();
  myLastPresence.clear();
  meshRef = null;
  meshSource = null;
  setPrivateRoomIncomingHandler(null);
  joinedRooms.clear();
  roomChatLog.clear();
  roomReactions.clear();
  roomPresenceLog.clear();
  chatHerePeers.clear();
  networkRoomHeardAt.clear();
  lastHelloAt.clear();
  historyRepliedAt.clear();
  console.log('[WebRTC-Bridge] ⏹ Signaling bridge stopped');
}

/**
 * Send a WebRTC signal (offer/answer/ICE) to a specific peer via mesh.
 */
export function sendSignalViaMesh(
  toPeerId: string,
  roomId: string,
  type: 'offer' | 'answer' | 'candidate',
  data: unknown,
): void {
  if (!meshRef) {
    console.warn('[WebRTC-Bridge] No mesh — signal dropped');
    return;
  }
  const from = meshRef.getPeerId();
  const envelope: SignalEnvelope = {
    msgType: type,
    from,
    to: toPeerId,
    roomId,
    data,
    mid: newSignalId(from),
    ts: Date.now(),
  };
  // Direct when we have an edge to them, otherwise through a neighbour.
  sendDirected(envelope as SignalEnvelope & { to: string });
}

/**
 * Send a reconnect-request or reconnect-ack to a specific peer.
 */
export function sendReconnectRequest(
  toPeerId: string,
  roomId: string,
  type: 'reconnect-request' | 'reconnect-ack',
): void {
  if (!meshRef) {
    console.warn('[WebRTC-Bridge] No mesh — reconnect signal dropped');
    return;
  }
  const from = meshRef.getPeerId();
  const envelope: SignalEnvelope = {
    msgType: type,
    from,
    to: toPeerId,
    roomId,
    mid: newSignalId(from),
    ts: Date.now(),
  };
  sendDirected(envelope as SignalEnvelope & { to: string });
}

/**
 * Announce screen-share lifecycle. The media itself travels as a normal
 * second MediaStream on the peer connection; this message only carries the
 * stream id so viewers can label the tile and clear it on a real stop.
 */
export function sendScreenShareState(roomId: string, active: boolean, streamId?: string): void {
  if (!meshRef) return;
  broadcastRoomLine({
    msgType: 'screen-share-state',
    from: meshRef.getPeerId(),
    roomId,
    data: { active, streamId },
    ts: Date.now(),
  } satisfies SignalEnvelope);
}

/**
 * Tell a sharer how this viewer is showing their screen, so they send only
 * what is needed: full quality when watched full size, a small, slow picture
 * for a thumbnail, and nothing at all when the share is closed or minimized.
 */
export function sendScreenView(toPeerId: string, roomId: string, view: 'full' | 'preview' | 'off'): void {
  if (!meshRef) return;
  sendDirected({
    msgType: 'screen-view',
    from: meshRef.getPeerId(),
    to: toPeerId,
    roomId,
    data: { view },
    ts: Date.now(),
  });
}

/**
 * Ask a peer to stop sending their camera to this device, or to send it
 * again. Older versions ignore it and keep sending.
 */
export function sendCameraView(toPeerId: string, roomId: string, hidden: boolean): void {
  if (!meshRef) return;
  sendDirected({
    msgType: 'camera-view',
    from: meshRef.getPeerId(),
    to: toPeerId,
    roomId,
    data: { hidden },
    mid: newSignalId(meshRef.getPeerId()),
    ts: Date.now(),
  });
}

/**
 * Announce this peer's camera / microphone state (and username) to the room.
 * Viewers use it to show a video tile only when a camera is really on, to
 * render the correct mic icon, and to label tiles with a real name.
 */
export function sendMediaState(
  roomId: string,
  state: { camera: boolean; mic: boolean },
  username?: string,
  userId?: string,
): void {
  if (!meshRef) return;
  broadcastRoomLine({
    msgType: 'media-state',
    from: meshRef.getPeerId(),
    roomId,
    username,
    userId,
    data: { camera: state.camera, mic: state.mic },
    ts: Date.now(),
  } satisfies SignalEnvelope);
}


/** Send a meeting host's signed mute and removal list to the room, or to one peer. */
export function sendRoomModeration(roomId: string, data: unknown, toPeerId?: string): void {
  if (!meshRef) return;
  const envelope: SignalEnvelope = {
    msgType: 'room-moderation', from: meshRef.getPeerId(), roomId, data, ts: Date.now(), mid: newSignalId(meshRef.getPeerId()),
  };
  if (toPeerId) sendDirected({ ...envelope, to: toPeerId });
  else meshRef.broadcast(SIGNAL_CHANNEL, envelope);
}

type RoomGameHandler = (roomId: string, fromPeerId: string, data: unknown) => void;
const roomGameHandlers = new Set<RoomGameHandler>();

/** Send a game's own message to everyone in the room, or to one member. Its content is the game's to check. */
export function sendRoomGame(roomId: string, data: unknown, toPeerId?: string): void {
  if (!meshRef) return;
  const from = meshRef.getPeerId();
  const envelope: SignalEnvelope = { msgType: 'room-game', from, roomId, data, ts: Date.now(), mid: newSignalId(from) };
  if (toPeerId) sendDirected({ ...envelope, to: toPeerId });
  else meshRef.broadcast(SIGNAL_CHANNEL, envelope);
}

export function onRoomGame(handler: RoomGameHandler): () => void {
  roomGameHandlers.add(handler);
  return () => { roomGameHandlers.delete(handler); };
}

/**
 * Announce joining a room — existing participants will respond with offers.
 */
export function announceJoinRoom(roomId: string, userId: string, username: string): void {
  // Remember the room even before the mesh is up: the call layer only joins
  // once, so a join made during the cold start used to be lost and the
  // other users only found us minutes later, when some mesh edge churned.
  activeJoin = { roomId, userId, username };
  if (!meshRef) return;
  ensureSweep();

  // Enforce single-room membership — leave stale rooms first
  for (const existingRoomId of Array.from(joinedRooms.keys())) {
    if (existingRoomId !== roomId) {
      announceLeaveRoom(existingRoomId);
    }
  }
  
  if (!joinedRooms.has(roomId)) joinedRooms.set(roomId, new Set());
  joinedRooms.get(roomId)!.add(meshRef.getPeerId());
  // Everyone in the room also meets in the Gun room graph.
  // A private project's room stays off the public Gun room graph.
  if (!roomGraphPaused && !isPrivateProjectRoom(roomId)) joinRoomGraph(roomId, meshRef.getPeerId());

  meshRef.broadcast(SIGNAL_CHANNEL, {
    msgType: 'join-room',
    from: meshRef.getPeerId(),
    roomId,
    userId,
    username,
    ts: Date.now(),
  } satisfies SignalEnvelope);
  console.log(`[WebRTC-Bridge] 📤 Announced join for room ${roomId}`);
}

/**
 * Announce leaving a room.
 */
export function announceLeaveRoom(roomId: string): void {
  if (activeJoin?.roomId === roomId) activeJoin = null;
  leaveRoomGraph(roomId);
  if (!meshRef) return;
  
  meshRef.broadcast(SIGNAL_CHANNEL, {
    msgType: 'leave-room',
    from: meshRef.getPeerId(),
    roomId,
    ts: Date.now(),
  } satisfies SignalEnvelope);
  joinedRooms.delete(roomId);
  for (const key of Array.from(lastHeardAt.keys())) {
    if (key.startsWith(`${roomId}|`)) lastHeardAt.delete(key);
  }
}

export function sendRoomChatMessage(
  roomId: string,
  text: string,
  userId?: string,
  username?: string,
  avatarRef?: string,
  replyTo?: { id: string; username: string; preview: string },
  infinityReplyTo?: string,
  options: { infinityLearn?: boolean } = {},
): void {
  if (!meshRef) return;
  const trimmed = text.trim().slice(0, CHAT_WIRE_MAX_LENGTH);
  if (!trimmed) return;
  assertMayActSync();

  const message: RoomChatMessage = {
    id: `${roomId}:${meshRef.getPeerId()}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    roomId,
    senderPeerId: meshRef.getPeerId(),
    senderUserId: userId,
    senderUsername: username,
    senderAvatarRef: avatarRef,
    text: trimmed,
    // Later than every line we've seen, so a reply sorts after its parent.
    ts: causalNow(),
    replyToId: replyTo?.id,
    replyToUsername: replyTo?.username,
    replyToPreview: replyTo?.preview,
    infinityReplyTo,
    // Infinity never learns from a private project's chat, a meeting's or a game's.
    infinityLearn: options.infinityLearn === true && isLearnableRoom(roomId) ? true : undefined,
  };
  appendRoomChatMessage(message);
  broadcastRoomLine({
    msgType: 'chat-message',
    from: message.senderPeerId,
    roomId,
    userId,
    username,
    avatarRef,
    data: {
      id: message.id,
      text: message.text,
      ts: message.ts,
      avatarRef,
      replyToId: replyTo?.id,
      replyToUsername: replyTo?.username,
      replyToPreview: replyTo?.preview,
      infinityReplyTo,
      ...(message.infinityLearn ? { infinityLearn: true } : {}),
    },
    ts: message.ts,
  } satisfies SignalEnvelope);
}

export function onRoomChatMessage(handler: RoomChatHandler): () => void {
  roomChatHandlers.add(handler);
  return () => {
    roomChatHandlers.delete(handler);
  };
}

export function getRoomChatMessages(roomId: string): RoomChatMessage[] {
  return causalOrder(roomChatLog.get(roomId) ?? []);
}

/** The reaction lines of a room; `readReaction` reads each. */
export function getRoomReactions(roomId: string): RoomChatMessage[] {
  return [...roomReactions.get(roomId)?.values() ?? []];
}

/** Fires with the roomId whenever its reactions change, live or from history. */
export function onRoomReactions(handler: (roomId: string) => void): () => void {
  roomReactionHandlers.add(handler);
  return () => { roomReactionHandlers.delete(handler); };
}

/**
 * Inherit a room's existing conversation: ask a few connected peers for
 * the chat log they hold, and keep asking each newly connected peer while
 * the returned cleanup has not run. Arrivals land in the log (see
 * `getRoomChatMessages`) and fire `onRoomChatHistory`.
 */
export function requestRoomChatHistory(roomId: string): () => void {
  if (!roomId) return () => {};
  historyInterest.set(roomId, (historyInterest.get(roomId) ?? 0) + 1);
  if (meshRef) {
    sendChatHistoryRequest(roomId, meshRef.getConnectedPeerIds().slice(0, HISTORY_FANOUT));
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const n = (historyInterest.get(roomId) ?? 1) - 1;
    if (n <= 0) historyInterest.delete(roomId);
    else historyInterest.set(roomId, n);
  };
}

/** Fires with the roomId whenever synced history adds messages to a room's log. */
export function onRoomChatHistory(handler: (roomId: string) => void): () => void {
  roomChatHistoryHandlers.add(handler);
  return () => { roomChatHistoryHandlers.delete(handler); };
}

/**
 * Broadcast our presence (avatar + identity) into a room. Called on join
 * and re-broadcast whenever a new peer announces a join, so late joiners
 * always learn existing avatars.
 */
export function sendRoomPresence(
  roomId: string,
  presence: {
    peerId?: string;
    userId?: string;
    username?: string;
    avatarId?: string;
    color?: string;
    position?: [number, number, number];
    local?: [number, number, number];
    pv?: number;
    boat?: unknown;
    ghost?: boolean;
    riding?: boolean;
    watching?: boolean;
  },
): void {
  if (!meshRef) return;
  const ts = Date.now();
  const envelope: SignalEnvelope = {
    msgType: 'presence',
    from: meshRef.getPeerId(),
    roomId,
    userId: presence.userId,
    username: presence.username,
    data: {
      avatarId: presence.avatarId,
      color: presence.color,
      position: presence.position,
      local: presence.local,
      pv: presence.pv,
      boat: presence.boat,
      ghost: presence.ghost,
      riding: presence.riding,
      watching: presence.watching,
    },
    ts,
  };
  // Cache locally so getRoomPresence(roomId) is consistent on the sender side too.
  let bucket = roomPresenceLog.get(roomId);
  if (!bucket) {
    bucket = new Map();
    roomPresenceLog.set(roomId, bucket);
  }
  const mineEntry: RoomPresence = {
    roomId,
    peerId: meshRef.getPeerId(),
    userId: presence.userId,
    username: presence.username,
    avatarId: presence.avatarId,
    color: presence.color,
    position: presence.position,
    local: presence.local,
    pv: presence.pv,
    boat: presence.boat,
    ghost: presence.ghost,
    riding: presence.riding,
    watching: presence.watching,
    ts,
  };
  bucket.set(meshRef.getPeerId(), mineEntry);
  myLastPresence.set(roomId, mineEntry);
  meshRef.broadcast(SIGNAL_CHANNEL, envelope);
}

export function onRoomPresence(handler: RoomPresenceHandler): () => void {
  roomPresenceHandlers.add(handler);
  return () => { roomPresenceHandlers.delete(handler); };
}

export function getRoomPresences(roomId: string): RoomPresence[] {
  const bucket = roomPresenceLog.get(roomId);
  if (!bucket) return [];
  return Array.from(bucket.values());
}

/**
 * Pull-on-join: ask peers already in `roomId` to reply with their
 * room-sync + cached presence. Use after `announceJoinRoom` to cover
 * the symmetric race where the other peer's original join packet
 * predates our mesh edge.
 */
export function helloRoom(roomId: string): void {
  if (!meshRef) return;
  const now = Date.now();
  const last = lastHelloAt.get(roomId) ?? 0;
  if (now - last < 900) return;
  lastHelloAt.set(roomId, now);
  meshRef.broadcast(SIGNAL_CHANNEL, {
    msgType: 'room-hello',
    from: meshRef.getPeerId(),
    roomId,
    ts: now,
  } satisfies SignalEnvelope);
}

/**
 * Subscribe to incoming signals (WebRTCManager listens here).
 */
export function onSignal(handler: SignalHandler): () => void {
  signalHandlers.add(handler);
  return () => { signalHandlers.delete(handler); };
}

/**
 * Get our mesh peer ID.
 */
export function getLocalMeshPeerId(): string | null {
  return meshRef?.getPeerId() ?? null;
}

/**
 * How many mesh peers this device is connected to right now.
 */
export function getMeshConnectedPeerCount(): number {
  try {
    return meshRef?.getConnectedPeerIds().length ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Check if bridge is active.
 */
export function isBridgeActive(): boolean {
  return meshRef !== null;
}


// ── Network chat presence ──────────────────────────────────────────────
// Who has the shared network chat open, wherever they are in the app. People
// inside the Brain also show up through room presence; this covers everyone
// chatting from the main menu, so both sides can list who is in the chat.

export interface NetworkChatPeer {
  peerId: string;
  userId?: string;
  username?: string;
  seenAt: number;
}

/** A chatter we have not heard from in this long has left the chat. */
export const CHAT_HERE_TTL_MS = 35_000;
const chatHerePeers = new Map<string, NetworkChatPeer>();
const chatHereHandlers = new Set<() => void>();

function emitChatHere(): void {
  for (const h of chatHereHandlers) {
    try { h(); } catch { /* ignore */ }
  }
}

/** Tell connected peers we have the network chat open (`open: false` when it closes). */
export function announceNetworkChatHere(roomId: string, userId: string | undefined, username: string | undefined, open = true): void {
  if (!meshRef) return;
  meshRef.broadcast(SIGNAL_CHANNEL, {
    msgType: 'chat-here',
    from: meshRef.getPeerId(),
    roomId,
    userId,
    username,
    data: { open },
    ts: Date.now(),
  } satisfies SignalEnvelope);
}

/** peerId -> last time anything reached us from them on the shared chat room. */
const networkRoomHeardAt = new Map<string, number>();

/**
 * Liveness for the shared room that does not need membership: someone
 * chatting from the menu never joins it, so the room sweep never evicts a
 * Brain peer who vanished without saying goodbye. Heartbeats, presence and
 * chat all count as signs of life.
 */
function noteNetworkRoomTraffic(envelope: SignalEnvelope): void {
  if (!isNetworkChatRoom(envelope.roomId)) return;
  if (envelope.msgType === 'leave-room') networkRoomHeardAt.delete(envelope.from);
  else networkRoomHeardAt.set(envelope.from, Date.now());
}

/** Room presences in the shared chat room from peers heard from recently. */
export function getLiveNetworkRoomPresences(roomId: string, now: number = Date.now()): RoomPresence[] {
  return getRoomPresences(roomId).filter((p) => {
    const heard = networkRoomHeardAt.get(p.peerId);
    return heard !== undefined && now - heard <= CHAT_HERE_TTL_MS;
  });
}

/** Peers that announced the network chat recently (never ourselves). */
export function getNetworkChatPeers(now: number = Date.now()): NetworkChatPeer[] {
  for (const [peerId, p] of chatHerePeers) {
    if (now - p.seenAt > CHAT_HERE_TTL_MS) chatHerePeers.delete(peerId);
  }
  return Array.from(chatHerePeers.values());
}

export function onNetworkChatPeers(handler: () => void): () => void {
  chatHereHandlers.add(handler);
  return () => { chatHereHandlers.delete(handler); };
}
