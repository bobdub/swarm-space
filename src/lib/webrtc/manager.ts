import type { VideoRoom, VideoParticipant, WebRTCSignal, VideoRoomMessage } from './types';
import { applyHighMediaPriority, registerCallActivityProbe } from '@/lib/p2p/callActivity';
import { wasMutedBeforeUpdate } from '@/lib/session/callAfterUpdate';
import { hiddenPeers, isQuietOnRequest } from './hiddenCameras';
import { startCallQualityMonitor } from './callQuality';
import { voiceReachOf, type VoiceReach } from './voiceReach';
import {
  sendSignalViaMesh,
  sendReconnectRequest,
  sendScreenShareState,
  sendScreenView,
  sendCameraView,
  sendMediaState,
  announceJoinRoom,
  announceLeaveRoom,
  onSignal,
  onRoomWebPeer,
  getLocalMeshPeerId,
  isBridgeActive,
  isRoomPeerPresent,
  registerCallLivenessProbe,
  registerMediaPeerConnection,
} from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { DEFAULT_ICE_SERVERS } from '@/lib/p2p/iceServers';
import { spikeHealth } from '@/lib/uqrc/withHealth';

const MAX_RECONNECT_ATTEMPTS = 3;
const DISCONNECT_GRACE_MS = 20_000;
/** Bounded recovery permission after mesh silence, not proof of room presence. */
const SILENT_RECOVERY_GRACE_MS = 120_000;
const RECONNECT_TIMEOUT_MS = 15_000;
const NEGOTIATION_WAIT_MS = 30_000;
/**
 * An offer with no answer is sent again after these waits, well before the
 * connection counts as stalled: either message may have been lost on its way
 * through another member.
 */
const OFFER_RESEND_MS = [6_000, 10_000];
/** Offers remembered per peer, to recognise a repeat that arrives late. */
const MAX_OFFER_HISTORY = 20;
/** How often to verify each connection is really carrying media both ways. */
const MEDIA_HEALTH_INTERVAL_MS = 8_000;
/** Minimum gap between repairs of the same peer. */
const MEDIA_REPAIR_COOLDOWN_MS = 12_000;
/** After every recovery attempt failed, wait this long and start over while
 *  the peer is still in the room, instead of dropping their audio for good. */
const RECOVERY_BACKOFF_MS = 20_000;
/** Health samples in a row with no inbound audio packets before the per-pair
 *  audio watchdog acts (about 16 s at the health interval). */
const AUDIO_WATCHDOG_STALLS = 2;
/** Minimum gap between quiet renegotiations of one silent pair. */
const AUDIO_WATCHDOG_COOLDOWN_MS = 30_000;
/** Decoded camera frames that must have reached nobody before a connection
 *  that withdrew an offer is rebuilt (about a second of picture). */
const STUCK_CAMERA_MIN_FRAMES = 15;
/** How long after a camera starts sending before the stuck-camera check looks. */
const STUCK_CAMERA_CHECK_MS = 2_500;
/** Quiet renegotiations per connection before the watchdog leaves a silent
 *  pair alone (a listen-only peer has no microphone to repair). */
const AUDIO_WATCHDOG_MAX_REPAIRS = 2;
/** Re-offers per connection to fix a stale transceiver direction. */
const DIRECTION_REPAIR_MAX = 2;
/** Audio flowing this long without a stall gives a connection its quiet
 *  renegotiation budget back. A pair that stalls and briefly recovers over
 *  and over still runs out; a call that went quiet once at minute 3 and
 *  again at minute 9 is not written off for the rest of the call. */
const AUDIO_WATCHDOG_REFILL_MS = 120_000;
/** When quiet renegotiation is spent and the pair is still silent, escalate
 *  to the normal recovery ladder (ICE restart, then a fresh connection), at
 *  most this often per peer. Before, a pair that ran out simply stayed
 *  silent while its connection still read 'connected'. */
const AUDIO_WATCHDOG_ESCALATE_MS = 120_000;
/** Minimum gap between attempts to replace a microphone track that ended. */
const MIC_RECOVERY_COOLDOWN_MS = 30_000;

/**
 * Glare tie-break. Both ends compare the same pair of mesh peer IDs, so one
 * side is always polite (yields) and the other always pushes: the lower mesh
 * ID is polite. Never mix in account user IDs, or each side can judge a
 * different pair and both yield (deadlock) or both push (glare loop).
 */
export function isPoliteMeshPair(localMeshPeerId: string, remoteMeshPeerId: string): boolean {
  return localMeshPeerId < remoteMeshPeerId;
}

/** Sum of inbound audio packets in a getStats() report, or null if none. */
export function inboundAudioPackets(
  report: { forEach: (cb: (entry: Record<string, unknown>) => void) => void },
): number | null {
  let packets: number | null = null;
  report.forEach((e) => {
    if (e.type !== 'inbound-rtp' || (e.kind !== 'audio' && e.mediaType !== 'audio')) return;
    const n = typeof e.packetsReceived === 'number' && Number.isFinite(e.packetsReceived) ? e.packetsReceived : 0;
    packets = (packets ?? 0) + n;
  });
  return packets;
}

/** Frames decoded on the camera slot (`mid`), or on any inbound video when the browser names no mid. */
export function inboundVideoFrames(
  report: { forEach: (cb: (entry: Record<string, unknown>) => void) => void },
  mid: string | null,
): number {
  let frames = 0;
  report.forEach((e) => {
    if (e.type !== 'inbound-rtp' || (e.kind !== 'video' && e.mediaType !== 'video')) return;
    if (mid !== null && typeof e.mid === 'string' && e.mid !== mid) return;
    if (typeof e.framesDecoded === 'number' && Number.isFinite(e.framesDecoded)) frames += e.framesDecoded;
  });
  return frames;
}

/** Dispatched on the local MediaStream after a camera or mic switch. */
export const LOCAL_INPUT_SWITCHED_EVENT = 'swarm-input-switched';

/**
 * Screen capture request. Without limits a 4K/Retina display is captured at
 * native resolution, so every frame costs capture, encode and (on viewers)
 * decode memory and CPU, on top of the Brain's WebGL scene. 1080p at up to
 * 30 fps keeps text sharp. Only `ideal`/`max` are used: getDisplayMedia
 * rejects `min` and `exact`.
 */
export const SCREEN_CAPTURE_CONSTRAINTS: DisplayMediaStreamOptions = {
  video: {
    width: { max: 1920 },
    height: { max: 1080 },
    frameRate: { ideal: 24, max: 30 },
  },
  audio: false,
};

/** Upper bounds for the screen sender's encoder, per peer connection. */
export const SCREEN_SENDER_MAX_BITRATE = 2_500_000;
export const SCREEN_SENDER_MAX_FRAMERATE = 30;

/**
 * How a viewer is showing someone's screen. A viewer tells the sharer, and
 * the sharer encodes for that viewer accordingly, so a 128 px thumbnail or a
 * minimized share no longer costs the viewer a full 1080p decode.
 */
export type ScreenView = 'full' | 'preview' | 'off';

const SCREEN_VIEW_RANK: Record<ScreenView, number> = { off: 0, preview: 1, full: 2 };

/** Encoder settings for one viewer of a screen share. */
export function screenEncodingFor(view: ScreenView): {
  active: boolean;
  maxBitrate: number;
  maxFramerate: number;
  scaleResolutionDownBy: number;
} {
  if (view === 'preview') {
    // 1080p becomes 640x360 at 8 fps: plenty for a thumbnail or the small
    // floating viewer, at a fraction of the decode work.
    return { active: true, maxBitrate: 400_000, maxFramerate: 8, scaleResolutionDownBy: 3 };
  }
  return {
    // `off`: nobody is looking, so nothing is encoded, sent or decoded.
    active: view === 'full',
    maxBitrate: SCREEN_SENDER_MAX_BITRATE,
    maxFramerate: SCREEN_SENDER_MAX_FRAMERATE,
    scaleResolutionDownBy: 1,
  };
}

/** The most any of a viewer's open screen elements needs. */
export function strongestScreenView(views: Iterable<ScreenView>): ScreenView {
  let best: ScreenView = 'off';
  for (const v of views) if (SCREEN_VIEW_RANK[v] > SCREEN_VIEW_RANK[best]) best = v;
  return best;
}

/**
 * A viewer asks for more right away, and for less only after a pause: a tile
 * that remounts, or a stream that arrives before its tile, must not flip the
 * sharer's encoder off and on again.
 */
const SCREEN_VIEW_UPGRADE_DELAY_MS = 100;
const SCREEN_VIEW_DOWNGRADE_DELAY_MS = 2500;

/** A camera shown again but still silent: ask again this often, this many times. */
const CAMERA_RESUME_RETRY_MS = 2500;
const CAMERA_RESUME_RETRIES = 3;

/**
 * Tell the encoder this is screen content: keep resolution (text stays
 * legible) and drop frames when bandwidth is short.
 */
export function prepareScreenTrack(track: MediaStreamTrack): void {
  try { track.contentHint = 'detail'; } catch { /* unsupported */ }
}

/** Shared with the pre-join modal, which writes the same key. */
const PREFERRED_DEVICES_KEY = 'swarm-preferred-devices';

/** DTLS fingerprint of an SDP. It changes only when the remote side built a
 *  brand-new RTCPeerConnection, so it tells a restart apart from a rejoin. */
export function sdpFingerprint(sdp: string | undefined | null): string | null {
  const match = sdp?.match(/a=fingerprint:(\S+ \S+)/i);
  return match ? match[1].toLowerCase() : null;
}

function loadPreferredInput(kind: 'audio' | 'video'): string | undefined {
  try {
    const raw = localStorage.getItem(PREFERRED_DEVICES_KEY);
    const prefs = raw ? (JSON.parse(raw) as { audioInputId?: string; videoInputId?: string }) : {};
    return (kind === 'audio' ? prefs.audioInputId : prefs.videoInputId) || undefined;
  } catch {
    return undefined;
  }
}

function savePreferredInput(kind: 'audio' | 'video', deviceId: string): void {
  try {
    const raw = localStorage.getItem(PREFERRED_DEVICES_KEY);
    const prefs = raw ? JSON.parse(raw) : {};
    prefs[kind === 'audio' ? 'audioInputId' : 'videoInputId'] = deviceId;
    localStorage.setItem(PREFERRED_DEVICES_KEY, JSON.stringify(prefs));
  } catch { /* storage unavailable */ }
}

/** An offer names itself and its answer names it back; versions before December 2026 send neither. */
type TaggedOffer = RTCSessionDescriptionInit & { offerId?: string };
type TaggedAnswer = RTCSessionDescriptionInit & { answerTo?: string };
interface OpenOffer {
  pc: RTCPeerConnection;
  id: string;
  resends: number;
  timer?: ReturnType<typeof setTimeout>;
}

/** A camera or microphone that came on after its call had ended. It was turned off again. */
export class MediaReleasedError extends Error {
  constructor() { super('The call ended before the device was ready'); }
}

export class WebRTCManager {
  private rooms = new Map<string, VideoRoom>();
  private connections = new Map<string, RTCPeerConnection>();
  /** Stops the call-quality sampler; set while any connection exists. */
  private stopCallQuality: (() => void) | null = null;
  private participants = new Map<string, VideoParticipant>();
  private pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  /** Sender carrying the screen track, per connection. */
  private screenSenders = new Map<string, RTCRtpSender>();
  /** Screen stream id announced by each remote peer, when sharing. */
  private remoteScreenStreamIds = new Map<string, string>();
  /** Sharing: how each viewer shows our screen (absent = full, for older viewers). */
  private screenViewByPeer = new Map<string, ScreenView>();
  /** One encoder update at a time per video sender. */
  private screenParamQueue = new WeakMap<RTCRtpSender, Promise<void>>();
  /** Viewing: the open screen elements per sharing peer, and what each needs. */
  private screenWatchers = new Map<string, Map<symbol, ScreenView>>();
  /** Viewing: the view last sent to each sharing peer. */
  private sentScreenView = new Map<string, ScreenView>();
  private screenViewTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Viewing: a pending check that a camera shown again really came back. */
  private cameraResumeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private currentRoomId: string | null = null;
  /** Goes up whenever the local media is let go of, so a device still opening then is not kept. */
  private mediaRelease = 0;
  private messageHandlers = new Set<(message: VideoRoomMessage) => void>();
  private userId: string;
  private username: string;
  private signalUnsub: (() => void) | null = null;
  private roomWebUnsub: (() => void) | null = null;

  // ── Negotiation glare prevention ────────────────────────────────
  private negotiationLock = new Map<string, boolean>();
  /** Set when an offer was requested while another was in-flight or state was non-stable. */
  private negotiationNeeded = new Map<string, boolean>();
  /** true = we are "polite" toward this peer (will rollback on glare) */
  private makingOffer = new Map<string, boolean>();
  /** One deadline per connection, not a retry loop competing with signaling. */
  private negotiationTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Our offer waiting for its answer, per peer. */
  private openOffers = new Map<string, OpenOffer>();
  /** The offer each connection answers or answered last, so a repeat of it is not applied again. */
  private takenOffers = new WeakMap<RTCPeerConnection, string>();
  /** Offers taken from each peer, newest last, across rebuilt connections: a late repeat of an older one is void. */
  private offerHistory = new Map<string, string[]>();
  private queuedIceRestarts = new Set<string>();
  private ignoredOffers = new Set<string>();
  private applyingRemoteOffer = new Set<string>();

  // ── Local media state (remembered across stream re-acquisition) ──
  /** Desired microphone state. Applied to every acquired/replaced audio track. */
  private selfMuted = false;
  /** A meeting host is keeping our microphone closed. */
  private hostMuteLocked = false;
  /** Desired camera state. Announced to the room so peers only draw a tile when it is on. */
  private cameraEnabled = false;
  /** Bumped per input switch so a stale in-flight switch can tell it lost. */
  private inputSwitchSeq = { audio: 0, video: 0 };

  // ── Reconnection state ──────────────────────────────────────────
  private reconnectAttempts = new Map<string, number>();
  private disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Periodic check that every participant connection is really carrying media. */
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  /** Last repair time per peer, so the sweep cannot fight itself. */
  private lastRepairAt = new Map<string, number>();
  private meshSilentAt = new Map<string, number>();
  /** Unknown microphone state must not be mistaken for missing audio. */
  private remoteMicExpected = new Map<string, boolean>();
  /** Peers whose own media-state told us their mic state (not a placeholder). */
  private micStateHeard = new Set<string>();
  /** Last inbound audio packet count per peer, for the per-pair watchdog. */
  private inboundAudio = new Map<string, { pc: RTCPeerConnection; packets: number; stalls: number }>();
  private audioWatchdogAt = new Map<string, number>();
  /** Connections that withdrew an offer of their own (renegotiation glare). */
  private withdrewOffer = new WeakSet<RTCPeerConnection>();
  private audioWatchdogRepairs = new WeakMap<RTCPeerConnection, number>();
  /** Since when inbound audio has kept flowing on a peer's current connection. */
  private audioFlowingSince = new Map<string, { pc: RTCPeerConnection; since: number }>();
  /** Last time a spent watchdog handed a silent pair to recovery. */
  private audioEscalatedAt = new Map<string, number>();
  /** Recovery steps a silent pair has had since its audio last ran steady. */
  private audioEscalations = new Map<string, number>();
  private micRecoveryAt = 0;
  private micRecovering = false;
  private directionRepairs = new WeakMap<RTCPeerConnection, number>();
  /** Our mesh peer ID as last seen, for glare checks during a mesh restart. */
  private lastLocalMeshPeerId: string | null = null;

  constructor(userId: string, username: string) {
    this.userId = userId;
    this.username = username;
    this.selfMuted = wasMutedBeforeUpdate(userId);
    this.setupSignalListener();
    this.roomWebUnsub = onRoomWebPeer((roomId, peerId) => this.handleRoomWebPeer(roomId, peerId));
    // Torrents throttle themselves while any call connection is live.
    registerCallActivityProbe(() => {
      for (const pc of this.connections.values()) {
        if (pc.connectionState !== 'closed' && pc.connectionState !== 'failed') return true;
      }
      return false;
    });
    // The room drops a member only when they are silent AND we have no
    // working call with them, so a quiet peer on a live call always stays.
    // 'disconnected' counts as live: it is usually a blip under grace.
    registerCallLivenessProbe((peerId) => {
      const state = this.connections.get(peerId)?.connectionState;
      return state === 'connected' || state === 'disconnected';
    });
    // A refresh or tab close is a disconnect (after Update Now the new page
    // joins afresh, see `CallAfterUpdateHost`): drop every
    // call connection so peers see us leave instead of a frozen avatar.
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => {
        try { void this.leaveRoom(); } catch { /* ignore */ }
      });
    }
  }

  private localMeshId(): string | null {
    const id = getLocalMeshPeerId();
    if (id) this.lastLocalMeshPeerId = id;
    return id ?? this.lastLocalMeshPeerId;
  }

  /**
   * Polite peer = lower mesh peer ID. Remote IDs are always mesh IDs (the
   * envelope sender), so the local side must be one too: falling back to
   * our account user ID compared two different kinds of ID.
   */
  private isPolite(remotePeerId: string): boolean {
    const localId = this.localMeshId();
    // Without a mesh ID no signal could have reached us: yield, never push.
    return localId ? isPoliteMeshPair(localId, remotePeerId) : true;
  }

  private setupSignalListener(): void {
    this.signalUnsub = onSignal((envelope) => {
      if (!this.currentRoomId || envelope.roomId !== this.currentRoomId) return;

      const meshPeerId = envelope.from;
      if (envelope.msgType !== 'leave-room') this.meshSilentAt.delete(meshPeerId);

      switch (envelope.msgType) {
        case 'join-room': {
          if (meshPeerId === getLocalMeshPeerId()) {
            break;
          }

          this.ensureParticipant(meshPeerId, envelope.username);
          this.broadcastMessage({
            type: 'peer-joined',
            roomId: this.currentRoomId,
            peerId: meshPeerId,
            username: envelope.username,
          });

          // A join from someone we are already talking to is a re-announce
          // (a mesh link to them opened again, or they were heard again
          // after going quiet), not a new call. Offering again made both
          // sides renegotiate at once whenever a newcomer reshuffled the
          // mesh, and existing users briefly lost each other. A peer that
          // really rebuilt their side asks for a reconnect instead.
          const live = this.connections.get(meshPeerId);
          if (live && live.connectionState === 'connected') {
            console.log(`[WebRTC] Peer ${meshPeerId} re-announced; call already live`);
          } else {
            // A new peer joined our room — send them an offer
            console.log(`[WebRTC] Peer ${meshPeerId} joining, creating offer`);
            this.createOfferForPeer(meshPeerId).catch(e =>
              console.error('[WebRTC] Failed to create offer:', e)
            );
          }

          // Tell the newcomer our name plus camera/mic state right away so
          // they never draw a placeholder tile or a wrong mic icon.
          this.announceMediaState();

          // If we are already sharing, re-announce so the newcomer can label
          // the incoming screen stream as soon as it arrives.
          if (this.screenStream && this.currentRoomId) {
            sendScreenShareState(this.currentRoomId, true, this.screenStream.id);
          }
          break;
        }

        case 'room-sync': {
          const participants = envelope.participants ?? [];
          console.log(`[WebRTC] Room sync: ${participants.length} participants`);
          const myPeerId = getLocalMeshPeerId();
          for (const p of participants) {
            if (p !== myPeerId) {
              this.ensureParticipant(p);
            }
          }
          // Do not create offers from room-sync. Existing peers already
          // answer a join-room/room-hello by offering to the newcomer; making
          // the joining peer offer at the same time causes glare loops and is
          // the regression that made live rooms show only local media.
          this.broadcastMessage({
            type: 'peer-joined',
            roomId: this.currentRoomId!,
            peerId: meshPeerId,
          });
          break;
        }

        case 'leave-room': {
          // The mesh reports a peer it has heard nothing from for minutes
          // (a dead edge, a long-throttled background tab). If our
          // call with them is still carrying media, they did not leave:
          // keep talking. A real departure still closes the call, and a
          // connection that later fails goes through normal recovery.
          // reason 'gone' (silent with no live call) closes it like a leave.
          const reason = (envelope.data as { reason?: unknown } | undefined)?.reason;
          const livePc = this.connections.get(meshPeerId);
          if (reason === 'silent') {
            if (!this.meshSilentAt.has(meshPeerId)) this.meshSilentAt.set(meshPeerId, Date.now());
            if ((livePc && livePc.connectionState !== 'closed') ||
                this.disconnectTimers.has(meshPeerId) || this.reconnectTimers.has(meshPeerId)) {
              console.log(`[WebRTC] Peer ${meshPeerId} quiet on mesh — leaving call recovery in control`);
              break;
            }
          }
          console.log(`[WebRTC] Peer ${meshPeerId} left`);
          this.cleanupPeer(meshPeerId);
          this.broadcastMessage({
            type: 'peer-left',
            roomId: this.currentRoomId!,
            peerId: meshPeerId,
          });
          break;
        }

        case 'offer': {
          this.ensureParticipant(meshPeerId, envelope.username);
          this.handleRemoteOffer(meshPeerId, envelope.data as RTCSessionDescriptionInit);
          break;
        }

        case 'answer': {
          this.ensureParticipant(meshPeerId, envelope.username);
          this.handleRemoteAnswer(meshPeerId, envelope.data as RTCSessionDescriptionInit);
          break;
        }

        case 'candidate': {
          this.ensureParticipant(meshPeerId, envelope.username);
          this.handleRemoteCandidate(meshPeerId, envelope.data as RTCIceCandidateInit);
          break;
        }

        case 'media-state': {
          const participant = this.ensureParticipant(meshPeerId, envelope.username);
          const data = envelope.data as { camera?: unknown; mic?: unknown } | undefined;
          participant.isVideoEnabled = data?.camera === true;
          if (typeof data?.mic === 'boolean') {
            this.remoteMicExpected.set(meshPeerId, data.mic);
            this.micStateHeard.add(meshPeerId);
            participant.isMuted = !data.mic;
          }
          this.broadcastMessage({
            type: 'peer-media-state',
            roomId: this.currentRoomId,
            peerId: meshPeerId,
            username: participant.username || undefined,
            camera: participant.isVideoEnabled,
            mic: !participant.isMuted,
          });
          break;
        }

        case 'screen-view': {
          const view = (envelope.data as { view?: unknown } | undefined)?.view;
          if (view !== 'full' && view !== 'preview' && view !== 'off') break;
          if (this.screenViewByPeer.get(meshPeerId) === view) break;
          this.screenViewByPeer.set(meshPeerId, view);
          const sender = this.screenSenders.get(meshPeerId);
          const pc = this.connections.get(meshPeerId);
          if (sender && pc) this.applyScreenSenderLimits(meshPeerId, pc, sender);
          break;
        }

        case 'camera-view': {
          const hidden = (envelope.data as { hidden?: unknown } | undefined)?.hidden;
          const pc = this.connections.get(meshPeerId);
          if (typeof hidden === 'boolean' && pc) this.pauseCameraFor(pc, hidden);
          break;
        }

        case 'screen-share-state': {
          const participant = this.ensureParticipant(meshPeerId, envelope.username);
          const data = envelope.data as { active?: unknown; streamId?: unknown } | undefined;
          const active = data?.active === true;
          const streamId = typeof data?.streamId === 'string' ? data.streamId : undefined;
          if (active) {
            if (streamId) this.remoteScreenStreamIds.set(meshPeerId, streamId);
            // The sharer may have restarted: tell them again how we watch.
            this.resendScreenView(meshPeerId);
          } else {
            this.remoteScreenStreamIds.delete(meshPeerId);
            participant.screenStream = null;
          }
          this.broadcastMessage({
            type: active ? 'screen-share-started' : 'screen-share-stopped',
            roomId: this.currentRoomId,
            peerId: meshPeerId,
          });
          console.log(`[WebRTC] 🖥️ Screen share ${active ? 'started' : 'stopped'} announced by ${meshPeerId}`);
          break;
        }

        case 'reconnect-request': {
          console.log(`[WebRTC] 🔄 Reconnect request from ${meshPeerId}`);
          // Tear down stale connection and let them re-offer. Their offer is
          // on its way, so the health sweep must not "repair" the gap.
          this.lastRepairAt.set(meshPeerId, Date.now());
          this.removePeer(meshPeerId);
          this.ensureParticipant(meshPeerId, envelope.username);
          // Send ack via mesh
          sendReconnectRequest(meshPeerId, this.currentRoomId!, 'reconnect-ack');
          break;
        }

        case 'reconnect-ack': {
          console.log(`[WebRTC] 🔄 Reconnect ack from ${meshPeerId} — creating fresh offer`);
          this.clearReconnectTimer(meshPeerId);
          this.ensureParticipant(meshPeerId, envelope.username);
          this.createOfferForPeer(meshPeerId).catch(e =>
            console.error('[WebRTC] Failed reconnect offer:', e)
          );
          break;
        }
      }
    });
  }

  /**
   * A room member seen in the Gun room graph. Closes the web: every pair
   * gets a call even when gossip down a line of members never introduced
   * them. The lower mesh ID dials, so the two sides never offer at once.
   * A pair that is connected, negotiating or under recovery is left alone.
   */
  private handleRoomWebPeer(roomId: string, peerId: string): void {
    if (!this.currentRoomId || roomId !== this.currentRoomId) return;
    const localId = this.localMeshId();
    if (!localId || peerId === localId) return;
    const isNew = !this.participants.has(peerId);
    this.ensureParticipant(peerId);
    if (isNew) {
      this.broadcastMessage({ type: 'peer-joined', roomId, peerId });
      this.announceMediaState();
    }
    const pc = this.connections.get(peerId);
    if (pc && pc.connectionState !== 'closed') return;
    if (this.negotiationLock.get(peerId) || this.applyingRemoteOffer.has(peerId) ||
        this.disconnectTimers.has(peerId) || this.reconnectTimers.has(peerId)) return;
    if (!isPoliteMeshPair(localId, peerId)) return;
    console.log(`[WebRTC] 🕸️ ${peerId} is in the room graph with no call — dialing`);
    void this.createOfferForPeer(peerId).catch(e =>
      console.error('[WebRTC] Room graph offer failed:', e));
  }

  // ── WebRTC Negotiation ─────────────────────────────────────────────

  private clearNegotiationTimer(peerId: string): void {
    const timer = this.negotiationTimers.get(peerId);
    if (timer) clearTimeout(timer);
    this.negotiationTimers.delete(peerId);
    clearTimeout(this.openOffers.get(peerId)?.timer);
    this.openOffers.delete(peerId);
  }

  /** Send an offer under an id its answer names, and repeat it while no answer comes. */
  private sendOffer(peerId: string, pc: RTCPeerConnection): void {
    clearTimeout(this.openOffers.get(peerId)?.timer);
    const id = Math.random().toString(36).slice(2, 12);
    this.openOffers.set(peerId, { pc, id, resends: 0 });
    this.transmitOffer(peerId);
  }

  private transmitOffer(peerId: string): void {
    const open = this.openOffers.get(peerId);
    const offer = open?.pc.localDescription;
    if (!open || !offer || !this.currentRoomId) return;
    sendSignalViaMesh(peerId, this.currentRoomId, 'offer', { type: offer.type, sdp: offer.sdp, offerId: open.id } satisfies TaggedOffer);
    clearTimeout(open.timer);
    const wait = OFFER_RESEND_MS[open.resends];
    if (wait === undefined) return;
    open.timer = setTimeout(() => {
      open.resends += 1;
      this.resendOffer(peerId);
    }, wait);
  }

  /** The same offer again, never a new one, so it cannot start a competing negotiation. */
  private resendOffer(peerId: string): void {
    const open = this.openOffers.get(peerId);
    if (!open || this.connections.get(peerId) !== open.pc || open.pc.signalingState !== 'have-local-offer') return;
    console.log(`[WebRTC] 📤 No answer from ${peerId} yet — sending the offer again`);
    this.transmitOffer(peerId);
  }

  private waitForNegotiation(peerId: string, pc: RTCPeerConnection): void {
    if (this.negotiationTimers.has(peerId)) return;
    const timer = setTimeout(() => {
      this.negotiationTimers.delete(peerId);
      if (!this.currentRoomId || this.connections.get(peerId) !== pc) return;
      // Slow mesh delivery is not a failed call. Only a genuinely stalled
      // initial connection is recovered; an established call stays intact.
      if (pc.connectionState !== 'connected' &&
          !this.disconnectTimers.has(peerId) && !this.reconnectTimers.has(peerId)) {
        this.attemptRecovery(peerId);
      }
    }, NEGOTIATION_WAIT_MS);
    this.negotiationTimers.set(peerId, timer);
  }

  private drainNegotiation(peerId: string, pc: RTCPeerConnection): void {
    if (this.connections.get(peerId) !== pc || pc.signalingState !== 'stable') return;
    this.clearNegotiationTimer(peerId);
    if (this.negotiationLock.get(peerId) || this.applyingRemoteOffer.has(peerId) ||
        !this.negotiationNeeded.get(peerId)) return;
    this.negotiationNeeded.delete(peerId);
    void this.createOfferForPeer(peerId, { iceRestart: this.queuedIceRestarts.has(peerId) })
      .catch(error => console.warn('[WebRTC] Deferred offer failed:', error));
  }

  private async createOfferForPeer(meshPeerId: string, options: { iceRestart?: boolean } = {}): Promise<void> {
    const roomId = this.currentRoomId;
    if (!roomId) return;
    if (options.iceRestart) this.queuedIceRestarts.add(meshPeerId);
    if (this.negotiationLock.get(meshPeerId) || this.applyingRemoteOffer.has(meshPeerId)) {
      this.negotiationNeeded.set(meshPeerId, true);
      return;
    }

    this.negotiationLock.set(meshPeerId, true);
    this.makingOffer.set(meshPeerId, true);
    let pc: RTCPeerConnection | undefined;
    try {
      pc = await this.createPeerConnection(meshPeerId, { reuseFailed: this.queuedIceRestarts.has(meshPeerId) });
      const isCurrent = () => this.currentRoomId === roomId && this.connections.get(meshPeerId) === pc;
      if (!isCurrent()) return;
      if (pc.signalingState !== 'stable') {
        this.negotiationNeeded.set(meshPeerId, true);
        this.waitForNegotiation(meshPeerId, pc);
        return;
      }
      const restart = this.queuedIceRestarts.has(meshPeerId);
      const offer = await pc.createOffer(restart ? { iceRestart: true } : undefined);
      if (!isCurrent() || pc.signalingState !== 'stable') return;
      await pc.setLocalDescription(offer);
      if (!isCurrent()) return;
      this.queuedIceRestarts.delete(meshPeerId);
      this.sendOffer(meshPeerId, pc);
      this.waitForNegotiation(meshPeerId, pc);
    } finally {
      // An obsolete async offer must never release a replacement PC's lock.
      if (!pc || this.connections.get(meshPeerId) === pc) {
        this.makingOffer.set(meshPeerId, false);
        this.negotiationLock.set(meshPeerId, false);
        if (pc) this.drainNegotiation(meshPeerId, pc);
      }
    }
  }

  private sendAnswer(peerId: string, roomId: string, answer: RTCSessionDescriptionInit, offerId: string | undefined): void {
    sendSignalViaMesh(peerId, roomId, 'answer', { type: answer.type, sdp: answer.sdp, ...(offerId && { answerTo: offerId }) } satisfies TaggedAnswer);
  }

  /**
   * An offer we already took came again: our answer was lost, or is still being
   * made. One that a newer offer has replaced since is dropped.
   */
  private repeatAnswer(peerId: string, roomId: string, offerId: string): boolean {
    const history = this.offerHistory.get(peerId);
    if (history?.includes(offerId) && history.at(-1) !== offerId) return true;
    const pc = this.connections.get(peerId);
    if (!pc || pc.connectionState === 'closed' || this.takenOffers.get(pc) !== offerId) return false;
    // The answer in force, even while a newer offer of our own is open: the
    // repeat must not roll that one back, and the peer drops an answer it has.
    const answer = pc.currentLocalDescription;
    if (!this.applyingRemoteOffer.has(peerId) && answer?.type === 'answer') {
      this.sendAnswer(peerId, roomId, answer, offerId);
    }
    return true;
  }

  private async handleRemoteOffer(meshPeerId: string, offer: TaggedOffer): Promise<void> {
    const roomId = this.currentRoomId;
    if (!roomId) return;
    const offerId = typeof offer.offerId === 'string' ? offer.offerId : undefined;
    if (offerId && this.repeatAnswer(meshPeerId, roomId, offerId)) return;
    console.log(`[WebRTC] 📥 Received offer from ${meshPeerId}`);
    // Same DTLS fingerprint = same remote connection (a renegotiation or an
    // ICE restart, which may revive a failed one). A new fingerprint means
    // they rebuilt their side (rejoin, refresh, recovery): applying that to
    // our old connection fails, which left the pair silent until the next
    // timeout. Start a fresh connection for it instead.
    const existing = this.connections.get(meshPeerId);
    const incoming = sdpFingerprint(offer.sdp);
    const known = sdpFingerprint(existing?.remoteDescription?.sdp);
    const sameRemote = !!existing && !!incoming && !!known && incoming === known;
    if (existing && known && incoming && !sameRemote) {
      console.log(`[WebRTC] ${meshPeerId} rebuilt their connection — starting a fresh one`);
      this.removePeer(meshPeerId);
      this.makingOffer.set(meshPeerId, false);
      this.negotiationLock.set(meshPeerId, false);
    }
    // Glare on the very first negotiation, and we are the polite side: our
    // connection exists only to carry the offer we are about to roll back.
    // Its upfront audio/video transceivers survive a rollback without a mid,
    // and stopping them leaves them pending forever, so the browser raised
    // negotiationneeded after every answer: an offer/answer loop for the
    // life of the call. Answer from a fresh connection instead. The same goes
    // while our offer is still being made and signaling reads 'stable'.
    const firstGlare = this.connections.get(meshPeerId);
    const offeringFirst = firstGlare?.signalingState === 'have-local-offer'
      || (firstGlare?.signalingState === 'stable' && !!this.makingOffer.get(meshPeerId) && !this.applyingRemoteOffer.has(meshPeerId));
    if (firstGlare && !firstGlare.currentRemoteDescription && !firstGlare.currentLocalDescription
        && offeringFirst && this.isPolite(meshPeerId)) {
      const queued = this.pendingCandidates.get(meshPeerId);
      this.removePeer(meshPeerId);
      if (queued) this.pendingCandidates.set(meshPeerId, queued);
      this.makingOffer.set(meshPeerId, false);
      this.negotiationLock.set(meshPeerId, false);
    }
    const pc = await this.createPeerConnection(meshPeerId, { reuseFailed: sameRemote, forAnswer: true });
    if (this.currentRoomId !== roomId || this.connections.get(meshPeerId) !== pc) return;

    // The same offer may have come twice while the connection was being made.
    if (offerId && this.repeatAnswer(meshPeerId, roomId, offerId)) return;

    const isCurrentlyMakingOffer = this.makingOffer.get(meshPeerId) ?? false;
    const offerCollision = isCurrentlyMakingOffer || pc.signalingState !== 'stable';

    if (offerCollision) {
      const polite = this.isPolite(meshPeerId);
      if (!polite) {
        // Our outstanding offer wins. Wait for its answer instead of
        // hammering a second offer into the polite peer's rollback.
        this.ignoredOffers.add(meshPeerId);
        return;
      }
    }

    // Chromium never shows a camera that starts after its connection withdrew
    // an offer: the picture is decoded but reaches no element. Remember the
    // connection so the stuck-camera check can rebuild it if that happens.
    if (offerCollision) this.withdrewOffer.add(pc);
    this.applyingRemoteOffer.add(meshPeerId);
    if (offerId) {
      this.takenOffers.set(pc, offerId);
      const earlier = (this.offerHistory.get(meshPeerId) ?? []).filter((id) => id !== offerId);
      this.offerHistory.set(meshPeerId, [...earlier, offerId].slice(-MAX_OFFER_HISTORY));
    } else this.takenOffers.delete(pc);
    try {
      // Keep queued offers out of the brief stable state during rollback.
      if (offerCollision && pc.signalingState !== 'stable') {
        await pc.setLocalDescription({ type: 'rollback' });
      }
      this.ignoredOffers.delete(meshPeerId);
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      await this.flushPendingCandidates(meshPeerId, pc);
      // Preserve the incoming fix: the answer sends on the offered slots.
      await this.adoptOfferedTransceivers(meshPeerId, pc);
      const answer = await pc.createAnswer();
      if (this.currentRoomId !== roomId || this.connections.get(meshPeerId) !== pc) return;
      await pc.setLocalDescription(answer);
      if (this.currentRoomId !== roomId || this.connections.get(meshPeerId) !== pc) return;
      this.sendAnswer(meshPeerId, roomId, pc.localDescription ?? answer, offerId);
    } catch (error) {
      // Not taken after all: a repeat of it deserves another try.
      this.takenOffers.delete(pc);
      throw error;
    } finally {
      if (this.connections.get(meshPeerId) === pc) {
        this.applyingRemoteOffer.delete(meshPeerId);
        this.drainNegotiation(meshPeerId, pc);
      }
    }
  }

  private async handleRemoteAnswer(meshPeerId: string, answer: TaggedAnswer): Promise<void> {
    console.log(`[WebRTC] 📥 Received answer from ${meshPeerId}`);
    const pc = this.connections.get(meshPeerId);
    if (!pc) return;
    // Ignore stray answers that arrive when we're not awaiting one
    // (e.g. after a glare rollback). setRemoteDescription would
    // throw InvalidStateError and silently break this peer-pair —
    // exactly the "I see myself but no one else" symptom.
    if (pc.signalingState !== 'have-local-offer') {
      console.warn(
        `[WebRTC] Dropping stray answer from ${meshPeerId} (state=${pc.signalingState})`,
      );
      return;
    }
    // A repeated answer to an earlier offer must not settle the one open now.
    // Versions before December 2026 do not say which offer they answer.
    const open = this.openOffers.get(meshPeerId);
    if (open && typeof answer.answerTo === 'string' && answer.answerTo !== open.id) return;
    // Our renegotiation reached a peer that had rebuilt their side, so they
    // answered from a brand-new connection. Ours cannot take it: rebuild and
    // offer again instead of sitting on a broken pair.
    const known = sdpFingerprint(pc.remoteDescription?.sdp);
    const incoming = sdpFingerprint(answer.sdp);
    if (known && incoming && known !== incoming) {
      console.log(`[WebRTC] ${meshPeerId} answered from a new connection — rebuilding`);
      this.removePeer(meshPeerId);
      void this.createOfferForPeer(meshPeerId).catch(() => undefined);
      return;
    }
    try {
      this.ignoredOffers.delete(meshPeerId);
      await pc.setRemoteDescription(new RTCSessionDescription(answer));
      await this.flushPendingCandidates(meshPeerId, pc);
      this.drainNegotiation(meshPeerId, pc);
    } catch (err) {
      console.warn('[WebRTC] setRemoteDescription(answer) failed:', err);
    }
  }

  private async handleRemoteCandidate(meshPeerId: string, candidate: RTCIceCandidateInit): Promise<void> {
    if (this.ignoredOffers.has(meshPeerId)) return;
    const pc = this.connections.get(meshPeerId);
    if (pc?.remoteDescription) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch((error) => {
        console.warn(`[WebRTC] Failed to apply ICE candidate for ${meshPeerId}:`, error);
      });
      return;
    }

    const queued = this.pendingCandidates.get(meshPeerId) ?? [];
    queued.push(candidate);
    this.pendingCandidates.set(meshPeerId, queued);
  }

  // ── Room Management ────────────────────────────────────────────────

  async createRoom(options: {
    name: string;
    projectId?: string;
    isPrivate?: boolean;
    allowedPeers?: string[];
  }): Promise<VideoRoom> {
    const room: VideoRoom = {
      id: `room-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: options.name,
      hostId: this.userId,
      hostName: this.username,
      projectId: options.projectId,
      isPrivate: options.isPrivate ?? false,
      allowedPeers: options.allowedPeers,
      mutedPeers: [],
      bannedPeers: [],
      isStreaming: false,
      createdAt: new Date().toISOString(),
      participants: [this.userId],
    };

    this.rooms.set(room.id, room);
    this.currentRoomId = room.id;

    announceJoinRoom(room.id, this.userId, this.username);

    this.broadcastMessage({
      type: 'room-created',
      roomId: room.id,
      room,
    });
    

    console.log('[WebRTC] Room created:', room.id);
    return room;
  }

  async joinRoom(roomId: string): Promise<boolean> {
    spikeHealth('stream', 'webrtc.joinRoom', 0.5);
    // Idempotent join: the live post preview and floating dock can be mounted
    // at the same time for the same room. Re-announcing every mount creates
    // duplicate offer storms/glare and breaks remote A/V, so keep the existing
    // WebRTC membership alive and only refresh local UI state.
    if (this.currentRoomId === roomId) {
      let current = this.rooms.get(roomId);
      if (!current) {
        current = {
          id: roomId,
          name: 'Live Room',
          hostId: '',
          hostName: '',
          isPrivate: false,
          mutedPeers: [],
          bannedPeers: [],
          isStreaming: false,
          createdAt: new Date().toISOString(),
          participants: [],
        };
        this.rooms.set(roomId, current);
      }
      if (!current.participants.includes(this.userId)) {
        current.participants.push(this.userId);
      }
      this.broadcastMessage({
        type: 'room-updated',
        roomId,
        room: current,
      });
      return true;
    }

    // Auto-leave previous room to prevent stream crossing
    if (this.currentRoomId && this.currentRoomId !== roomId) {
      console.log(`[WebRTC] Auto-leaving previous room ${this.currentRoomId} before joining ${roomId}`);
      await this.leaveRoom();
    }

    let room = this.rooms.get(roomId);
    if (!room) {
      room = {
        id: roomId,
        name: 'Live Room',
        hostId: '',
        hostName: '',
        isPrivate: false,
        mutedPeers: [],
        bannedPeers: [],
        isStreaming: false,
        createdAt: new Date().toISOString(),
        participants: [],
      };
      this.rooms.set(roomId, room);
    }

    if (room.bannedPeers.includes(this.userId)) {
      console.error('[WebRTC] User is banned from room');
      return false;
    }

    if (room.isPrivate && !room.allowedPeers?.includes(this.userId) && room.hostId !== this.userId) {
      console.error('[WebRTC] User not allowed in private room');
      return false;
    }

    if (!room.participants.includes(this.userId)) {
      room.participants.push(this.userId);
    }
    
    this.currentRoomId = roomId;

    announceJoinRoom(roomId, this.userId, this.username);

    this.broadcastMessage({
      type: 'peer-joined',
      roomId,
      peerId: this.userId,
      username: this.username,
    });

    this.announceMediaState();
    this.startMediaHealthCheck();

    console.log('[WebRTC] Joined room:', roomId);
    return true;
  }

  async leaveRoom(): Promise<void> {
    spikeHealth('stream', 'webrtc.leaveRoom', 0.4);
    if (!this.currentRoomId) return;

    // A screen share belongs to the room it was shared in. Leaving the room
    // (Disconnect, switching rooms, closing the tab) ends it for everyone,
    // announced while we still know the room so viewers drop the tile.
    this.stopScreenShare();

    const room = this.rooms.get(this.currentRoomId);
    if (room) {
      room.participants = room.participants.filter(p => p !== this.userId);
      
      if (room.participants.length === 0) {
        this.rooms.delete(this.currentRoomId);
      }

      this.broadcastMessage({
        type: 'peer-left',
        roomId: this.currentRoomId,
        peerId: this.userId,
      });
    }

    announceLeaveRoom(this.currentRoomId);
    this.hostMuteLocked = false;

    // Preserve local media stream across room transitions — only close peer connections
    this.stopMediaHealthCheck();
    this.closeAllConnections();
    this.currentRoomId = null;
  }

  // ── Media ──────────────────────────────────────────────────────────

  async startLocalStream(
    audio: boolean = true,
    video: boolean = true,
    deviceIds?: { audioInputId?: string; videoInputId?: string },
  ): Promise<MediaStream> {
    const release = this.mediaRelease;
    const open = async (constraints: MediaStreamConstraints): Promise<MediaStream> => {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (release === this.mediaRelease) return stream;
      // The call ended while the browser was still asking.
      stream.getTracks().forEach((track) => track.stop());
      throw new MediaReleasedError();
    };
    try {
      // If every track on the cached stream is dead (e.g. the user left the
      // Brain, which stop()'d every track, and is now re-entering), drop the
      // dead stream entirely so we re-acquire fresh tracks AND walk the
      // peer-connection senders below — guaranteeing renegotiation.
      if (this.localStream) {
        const tracks = this.localStream.getTracks();
        const allEnded = tracks.length > 0 && tracks.every(t => t.readyState === 'ended');
        if (allEnded) {
          console.log('[WebRTC] Cached localStream has only ended tracks — discarding before re-acquire');
          this.localStream = null;
        }
      }

      // If we already have a stream, only request the missing track kind
      if (this.localStream) {
        const hasAudio = this.localStream.getAudioTracks().length > 0;
        const hasVideo = this.localStream.getVideoTracks().length > 0;

        const needAudio = audio && !hasAudio;
        const needVideo = video && !hasVideo;

        if (needAudio || needVideo) {
          const audioConstraint = needAudio ? this.inputConstraintFor('audio', deviceIds?.audioInputId) : false;
          const videoConstraint = needVideo ? this.inputConstraintFor('video', deviceIds?.videoInputId) : false;
          const constraints: MediaStreamConstraints = {
            audio: audioConstraint,
            video: videoConstraint,
          };
          const extraStream = await open(constraints);
          console.log('[WebRTC] Adding incremental tracks:', { needAudio, needVideo });

          for (const newTrack of extraStream.getTracks()) {
            this.localStream.addTrack(newTrack);

            // Update senders on every existing peer connection
            for (const [peerId, pc] of this.connections) {
              const renegotiate = await this.slotTrackIntoPeer(pc, newTrack);
              if (renegotiate && this.currentRoomId) {
                // Queue late media behind any outstanding mesh exchange.
                void this.createOfferForPeer(peerId).catch((error) => {
                  console.warn(`[WebRTC] Failed renegotiation with ${peerId}:`, error);
                });
              }
            }
          }
        }

        // Re-enable existing tracks that were disabled. The microphone
        // always honours the remembered mute — re-acquiring media must
        // never quietly unmute the user.
        if (video && hasVideo) {
          this.localStream.getVideoTracks().forEach(t => { t.enabled = true; });
        }
        this.applyLocalMuteState();

        return this.localStream;
      }

      // First-time: create fresh stream. Honour optional deviceIds so the
      // call site doesn't need a second getUserMedia (which re-prompts in
      // some browsers and always re-acquires the mic).
      const audioConstraint = audio ? this.inputConstraintFor('audio', deviceIds?.audioInputId) : false;
      const videoConstraint = video ? this.inputConstraintFor('video', deviceIds?.videoInputId) : false;
      this.localStream = await open({
        audio: audioConstraint,
        video: videoConstraint,
      });
      console.log('[WebRTC] Local stream started');

      // Add tracks to any existing connections
      for (const [peerId, pc] of this.connections) {
        let addedTrack = false;

        for (const track of this.localStream.getTracks()) {
          const renegotiate = await this.slotTrackIntoPeer(pc, track);
          if (renegotiate) addedTrack = true;
        }

        if (addedTrack && this.currentRoomId) {
          void this.createOfferForPeer(peerId).catch((error) => {
            console.warn(`[WebRTC] Failed renegotiation with ${peerId}:`, error);
          });
        }
      }

      // Fresh tracks arrive enabled — honour the remembered mute.
      this.applyLocalMuteState();
      this.announceMediaState();

      return this.localStream;
    } catch (error) {
      console.error('[WebRTC] Failed to get user media:', error);
      throw error;
    }
  }

  /**
   * Constraint for a camera or microphone request: an explicit device is
   * required exactly; otherwise the device the user last picked is preferred
   * (not required, so a missing device falls back to the default one).
   */
  private inputConstraintFor(kind: 'audio' | 'video', explicitId?: string): boolean | MediaTrackConstraints {
    if (explicitId) return { deviceId: { exact: explicitId } };
    const preferred = loadPreferredInput(kind);
    return preferred ? { deviceId: { ideal: preferred } } : true;
  }

  stopLocalStream(): void {
    this.mediaRelease += 1;
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => track.stop());
      this.localStream = null;
      console.log('[WebRTC] Local stream stopped');
    }
  }

  /**
   * Force a fresh `getUserMedia` acquisition and renegotiate every peer
   * connection. Use this when callers explicitly want new tracks — e.g.
   * the camera toggle, a device change, or the gesture-fallback retry
   * after the browser auto-muted the mic on a route re-entry.
   */
  async refreshLocalStream(
    audio: boolean = true,
    video: boolean = true,
    deviceIds?: { audioInputId?: string; videoInputId?: string },
  ): Promise<MediaStream> {
    this.stopLocalStream();
    return this.startLocalStream(audio, video, deviceIds);
  }

  /** Device id of the camera currently feeding the local video track, if any. */
  getActiveCameraId(): string | null {
    return this.activeInputId('video');
  }

  /** Device id of the microphone currently feeding the local audio track, if any. */
  getActiveMicrophoneId(): string | null {
    return this.activeInputId('audio');
  }

  private activeInputId(kind: 'audio' | 'video'): string | null {
    const tracks = kind === 'audio' ? this.localStream?.getAudioTracks() : this.localStream?.getVideoTracks();
    return tracks?.find(t => t.readyState === 'live')?.getSettings().deviceId ?? null;
  }

  /**
   * Switch the local camera to another video input without leaving the call.
   * When the camera is off, the choice is only remembered and used the next
   * time it turns on.
   */
  switchCamera(deviceId: string): Promise<MediaStream | null> {
    return this.switchInput('video', deviceId);
  }

  /**
   * Switch the local microphone to another audio input without leaving the
   * call. The remembered mute is kept. With no live mic the choice is only
   * remembered for the next acquisition.
   */
  switchMicrophone(deviceId: string): Promise<MediaStream | null> {
    return this.switchInput('audio', deviceId);
  }

  /**
   * Swap a new input onto every peer connection's sender for that kind with
   * `replaceTrack`, which needs no renegotiation, so peers keep the same
   * connection and simply start receiving the new source. The previous
   * device is released only after the swap succeeds.
   */
  private async switchInput(kind: 'audio' | 'video', deviceId: string): Promise<MediaStream | null> {
    const stream = this.localStream;
    const tracksOf = (s: MediaStream) => (kind === 'audio' ? s.getAudioTracks() : s.getVideoTracks());
    const oldTrack = stream ? tracksOf(stream).find(t => t.readyState === 'live') ?? null : null;
    if (!stream || !oldTrack) {
      // Nothing live to swap: remember the choice for the next acquisition.
      savePreferredInput(kind, deviceId);
      return stream;
    }
    if (oldTrack.getSettings().deviceId === deviceId) {
      savePreferredInput(kind, deviceId);
      return stream;
    }
    const seq = ++this.inputSwitchSeq[kind];
    const wantedEnabled = () => (kind === 'audio' ? !this.selfMuted : this.cameraEnabled);
    // A switch is abandoned when the stream was stopped (call ended), the
    // camera was turned off, or a newer switch started while we awaited.
    const stillWanted = () =>
      this.localStream === stream &&
      this.inputSwitchSeq[kind] === seq &&
      (kind === 'audio' || this.cameraEnabled);

    const constraints: MediaStreamConstraints =
      kind === 'audio' ? { audio: { deviceId: { exact: deviceId } } } : { video: { deviceId: { exact: deviceId } } };

    // Some devices (mostly phones) can only open one camera at a time, so
    // if acquiring alongside the old one fails, release it and try again.
    let newStream: MediaStream;
    try {
      newStream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      if (!stillWanted()) throw error;
      oldTrack.stop();
      newStream = await navigator.mediaDevices.getUserMedia(constraints);
    }
    const newTrack = tracksOf(newStream)[0];
    newStream.getTracks().filter(t => t !== newTrack).forEach(t => t.stop());
    if (!newTrack) throw new Error(`Selected ${kind} input produced no track`);
    // Send nothing until the switch is committed, so a camera-off or mute
    // that lands mid-switch can never leak to peers.
    newTrack.enabled = false;

    const swapped: RTCRtpSender[] = [];
    const abort = async (reason: string): Promise<never> => {
      newTrack.stop();
      // Put peers back on whatever the stream now holds (the old device if
      // it is still live and present, otherwise nothing).
      const current = this.localStream === stream
        ? tracksOf(stream).find(t => t.readyState === 'live') ?? null
        : null;
      for (const sender of swapped) {
        await sender.replaceTrack(current).catch(() => {});
      }
      throw new Error(`Input switch abandoned: ${reason}`);
    };

    if (!stillWanted()) return abort('call or camera state changed');

    const screenSenders = new Set(this.screenSenders.values());
    for (const [peerId, pc] of this.connections) {
      const sender =
        this.mediaTransceiver(pc, kind)?.sender ??
        pc.getSenders().find(s => s.track?.kind === kind && !screenSenders.has(s));
      if (!sender) continue;
      try {
        await sender.replaceTrack(newTrack);
        swapped.push(sender);
      } catch (error) {
        // replaceTrack only rejects when the new track would need a fresh
        // negotiation (or the connection is closing). Keep the old device
        // for everyone instead of leaving this peer with a dead track.
        if (pc.connectionState === 'closed') continue;
        console.warn(`[WebRTC] replaceTrack failed for ${peerId}`, error);
        if (oldTrack.readyState === 'live') {
          return abort(`peer ${peerId} cannot take the new ${kind} input without renegotiation`);
        }
        // Old device already released (single-camera device): slot the new
        // track the normal way and renegotiate with this peer.
        await this.slotTrackIntoPeer(pc, newTrack).catch(() => false);
        if (this.currentRoomId) {
          void this.createOfferForPeer(peerId).catch(() => {});
        }
      }
      if (!stillWanted()) return abort('call or camera state changed');
    }

    for (const t of tracksOf(stream)) {
      stream.removeTrack(t);
      t.stop();
    }
    stream.addTrack(newTrack);
    newTrack.enabled = wantedEnabled();
    // Script-side addTrack raises no event; tell bound <video> elements to
    // re-attach so every browser renders the new source.
    stream.dispatchEvent(new Event(LOCAL_INPUT_SWITCHED_EVENT));
    savePreferredInput(kind, deviceId);

    console.log(`[WebRTC] ${kind === 'audio' ? 'Microphone' : 'Camera'} switched to`, deviceId);
    this.announceMediaState();
    return stream;
  }


  /** True if there is at least one live (not ended) audio track on the local stream. */
  hasLiveAudioTrack(): boolean {
    return !!this.localStream?.getAudioTracks().some(t => t.readyState === 'live');
  }

  /**
   * Ask the browser for a screen capture. Kept separate from publishing so
   * the UI can call this synchronously from a user gesture and distinguish a
   * capture rejection from a WebRTC publishing failure.
   */
  async captureScreen(): Promise<MediaStream> {
    if (this.screenStream) return this.screenStream;
    // Screen audio is intentionally NOT requested: it would compete with
    // the voice track in the mesh. Voice keeps running untouched.
    // Note: `video: true` selects the screen's picture in getDisplayMedia;
    // it never enables the webcam (that is a separate getUserMedia path).
    return navigator.mediaDevices.getDisplayMedia(SCREEN_CAPTURE_CONSTRAINTS);
  }

  /**
   * Publish an already-captured screen stream onto every peer connection as
   * a normal second MediaStream (`addTrack(track, stream)`). The browser
   * raises `negotiationneeded` for each connection, so renegotiation runs
   * through exactly the same path as camera and microphone changes.
   */
  async publishScreenStream(stream: MediaStream): Promise<void> {
    if (this.screenStream && this.screenStream !== stream) {
      this.stopScreenShare();
    }
    const screenTrack = stream.getVideoTracks()[0] ?? null;
    if (!screenTrack || screenTrack.readyState === 'ended') {
      stream.getTracks().forEach(t => t.stop());
      throw new Error('Screen capture produced no video track');
    }
    prepareScreenTrack(screenTrack);
    this.screenStream = stream;

    const failures: unknown[] = [];
    for (const [peerId, pc] of this.connections) {
      try {
        this.attachScreenTrack(peerId, pc, screenTrack, stream);
        void this.ensureOfferToPeer(peerId).catch(() => {});
      } catch (error) {
        failures.push(error);
        console.warn(`[WebRTC] Failed to attach screen track for ${peerId}:`, error);
      }
    }

    // Auto-stop when the user clicks the browser's own "Stop sharing" bar.
    screenTrack.addEventListener('ended', () => {
      if (this.screenStream === stream) this.stopScreenShare();
    });

    // Sharing to zero peers is still a success (they see it when they join);
    // only fail the call when every existing connection rejected the track.
    if (failures.length > 0 && failures.length === this.connections.size) {
      this.stopScreenShare();
      throw new Error('Screen share could not be published to any peer connection');
    }

    if (this.currentRoomId) sendScreenShareState(this.currentRoomId, true, stream.id);
    console.log('[WebRTC] Screen share published as stream', stream.id);

    this.broadcastMessage({
      type: 'screen-share-started',
      roomId: this.currentRoomId ?? '',
      peerId: getLocalMeshPeerId() ?? this.userId,
    });
  }

  /** Add the screen track to one connection, keyed to its own MediaStream. */
  private attachScreenTrack(peerId: string, pc: RTCPeerConnection, track: MediaStreamTrack, stream: MediaStream): void {
    const existing = this.screenSenders.get(peerId);
    if (existing) {
      void existing.replaceTrack(track).catch(() => { /* renegotiation will follow */ });
      return;
    }
    const sender = pc.addTrack(track, stream);
    this.screenSenders.set(peerId, sender);
    this.applyScreenSenderLimits(peerId, pc, sender);
  }

  /**
   * Set the screen sender's encoding for how this viewer shows the share:
   * capped bitrate and frame rate when watched full size, a small, slow
   * picture for a thumbnail, paused when not shown at all. Some browsers
   * (Firefox) report no encodings until the connection has negotiated, so
   * retry once when signaling next returns to stable. Updates for one sender
   * run one after another: overlapping setParameters calls are rejected.
   */
  private applyScreenSenderLimits(peerId: string, pc: RTCPeerConnection, sender: RTCRtpSender): void {
    const stillOurs = () => this.screenSenders.get(peerId) === sender && !!sender.track;
    const tryApply = async (): Promise<boolean> => {
      if (typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') return true;
      for (let attempt = 0; attempt < 3; attempt++) {
        let params: RTCRtpSendParameters;
        try { params = sender.getParameters(); } catch { return true; }
        if (!params.encodings || params.encodings.length === 0) return false;
        const enc = screenEncodingFor(this.screenViewByPeer.get(peerId) ?? 'full');
        for (const e of params.encodings) {
          e.active = enc.active;
          e.maxBitrate = enc.maxBitrate;
          e.maxFramerate = enc.maxFramerate;
          e.scaleResolutionDownBy = enc.scaleResolutionDownBy;
        }
        try {
          await sender.setParameters(params);
          return true;
        } catch (err) {
          // Usually another update (media priority) raced this one.
          if (attempt === 2) console.warn('[WebRTC] Could not set screen sender encoding:', err);
          await new Promise((r) => setTimeout(r, 200));
          if (!stillOurs()) return true;
        }
      }
      return true;
    };
    const prev = this.screenParamQueue.get(sender) ?? Promise.resolve();
    const job = prev.then(async () => {
      if (!stillOurs()) return;
      if (await tryApply() || typeof pc.addEventListener !== 'function') return;
      const onSignaling = () => {
        if (pc.signalingState !== 'stable') return;
        pc.removeEventListener('signalingstatechange', onSignaling);
        // Skip if the share ended (or moved to another sender) meanwhile.
        if (stillOurs()) this.applyScreenSenderLimits(peerId, pc, sender);
      };
      pc.addEventListener('signalingstatechange', onSignaling);
    }).catch(() => { /* logged above */ });
    this.screenParamQueue.set(sender, job);
  }

  /**
   * Viewing: register an element showing `peerId`'s screen. The sharer is
   * told the most any open element needs; when the last one closes they
   * stop sending the picture to us. Returns the unregister function.
   */
  watchRemoteScreen(peerId: string, view: Exclude<ScreenView, 'off'>): () => void {
    const token = Symbol('screen-watch');
    let watchers = this.screenWatchers.get(peerId);
    if (!watchers) { watchers = new Map(); this.screenWatchers.set(peerId, watchers); }
    watchers.set(token, view);
    this.scheduleScreenViewSync(peerId);
    return () => {
      const current = this.screenWatchers.get(peerId);
      if (!current) return;
      current.delete(token);
      if (current.size === 0) this.screenWatchers.delete(peerId);
      this.scheduleScreenViewSync(peerId);
    };
  }

  private wantedScreenView(peerId: string): ScreenView {
    return strongestScreenView(this.screenWatchers.get(peerId)?.values() ?? []);
  }

  private scheduleScreenViewSync(peerId: string): void {
    const wanted = this.wantedScreenView(peerId);
    // A sharer that has not heard from us sends full quality.
    const sent = this.sentScreenView.get(peerId) ?? 'full';
    const existing = this.screenViewTimers.get(peerId);
    if (existing) clearTimeout(existing);
    this.screenViewTimers.delete(peerId);
    if (wanted === sent && this.sentScreenView.has(peerId)) return;
    const delay = SCREEN_VIEW_RANK[wanted] > SCREEN_VIEW_RANK[sent]
      ? SCREEN_VIEW_UPGRADE_DELAY_MS
      : SCREEN_VIEW_DOWNGRADE_DELAY_MS;
    this.screenViewTimers.set(peerId, setTimeout(() => {
      this.screenViewTimers.delete(peerId);
      this.flushScreenView(peerId);
    }, delay));
  }

  private flushScreenView(peerId: string): void {
    const roomId = this.currentRoomId;
    if (!roomId) return;
    const wanted = this.wantedScreenView(peerId);
    if (this.sentScreenView.get(peerId) === wanted) return;
    this.sentScreenView.set(peerId, wanted);
    sendScreenView(peerId, roomId, wanted);
  }

  /** A (re)started share or a rebuilt connection: say again how we watch. */
  private resendScreenView(peerId: string): void {
    this.sentScreenView.delete(peerId);
    this.scheduleScreenViewSync(peerId);
  }

  private forgetScreenView(peerId: string): void {
    this.screenViewByPeer.delete(peerId);
    this.sentScreenView.delete(peerId);
    const timer = this.screenViewTimers.get(peerId);
    if (timer) clearTimeout(timer);
    this.screenViewTimers.delete(peerId);
  }

  /**
   * Viewing: tell a peer whether we show their camera, so a hidden one is not
   * sent to us at all. Also called whenever a hidden camera's picture arrives,
   * which covers a rebuilt connection and a peer who restarted: a new
   * connection always starts out sending.
   */
  tellCameraHidden(peerId: string, retries = CAMERA_RESUME_RETRIES): void {
    clearTimeout(this.cameraResumeTimers.get(peerId));
    this.cameraResumeTimers.delete(peerId);
    if (!this.currentRoomId || !this.connections.has(peerId)) return;
    const hidden = hiddenPeers().has(peerId);
    sendCameraView(peerId, this.currentRoomId, hidden);
    if (hidden || retries <= 0) return;
    // Losing this message would leave the picture off for good.
    this.cameraResumeTimers.set(peerId, setTimeout(() => {
      const participant = this.participants.get(peerId);
      const silent = participant?.stream?.getVideoTracks().some((t) => t.readyState === 'live' && t.muted);
      if (participant?.isVideoEnabled && silent) this.tellCameraHidden(peerId, retries - 1);
      else this.cameraResumeTimers.delete(peerId);
    }, CAMERA_RESUME_RETRY_MS));
  }

  /** Sending: stop or restart our camera towards one viewer. The track and the negotiation stay as they are. */
  private pauseCameraFor(pc: RTCPeerConnection, paused: boolean): void {
    const sender = this.mediaTransceiver(pc, 'video')?.sender;
    if (!sender) return;
    const prev = this.screenParamQueue.get(sender) ?? Promise.resolve();
    this.screenParamQueue.set(sender, prev.then(async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const params = sender.getParameters();
          if (!params.encodings?.length || params.encodings.every((e) => (e.active === false) === paused)) return;
          for (const e of params.encodings) e.active = !paused;
          await sender.setParameters(params);
          return;
        } catch (err) {
          // Usually another update (media priority) raced this one.
          if (attempt === 2) console.warn('[WebRTC] Could not pause or resume the camera for a viewer:', err);
          await new Promise((r) => setTimeout(r, 200));
        }
      }
    }));
  }

  async startScreenShare(): Promise<MediaStream> {
    if (this.screenStream) return this.screenStream;
    const stream = await this.captureScreen();
    await this.publishScreenStream(stream);
    return stream;
  }

  stopScreenShare(): void {
    if (!this.screenStream) return;
    this.screenStream.getTracks().forEach(track => track.stop());

    // Remove the screen sender from every connection. The browser raises
    // `negotiationneeded`, which the normal negotiation path handles.
    for (const [peerId, sender] of this.screenSenders) {
      const pc = this.connections.get(peerId);
      try { pc?.removeTrack(sender); } catch { /* connection may be closed */ }
      if (this.currentRoomId && pc) void this.ensureOfferToPeer(peerId).catch(() => {});
    }
    this.screenSenders.clear();
    // A new share starts at full quality until each viewer says otherwise.
    this.screenViewByPeer.clear();

    this.screenStream = null;
    console.log('[WebRTC] Screen share stopped');

    if (this.currentRoomId) sendScreenShareState(this.currentRoomId, false);

    this.broadcastMessage({
      type: 'screen-share-stopped',
      roomId: this.currentRoomId ?? '',
      peerId: getLocalMeshPeerId() ?? this.userId,
    });
  }

  getScreenStream(): MediaStream | null { return this.screenStream; }

  async createPeerConnection(
    peerId: string,
    opts: { reuseFailed?: boolean; forAnswer?: boolean } = {},
  ): Promise<RTCPeerConnection> {
    // Reuse existing connection if it's still alive (or being ICE-restarted)
    const existing = this.connections.get(peerId);
    if (
      existing &&
      existing.connectionState !== 'closed' &&
      (existing.connectionState !== 'failed' || opts.reuseFailed)
    ) {
      return existing;
    }
    // Clear obsolete tracks and handlers along with the replaced connection.
    if (existing) this.removePeer(peerId);

    // Same STUN + TURN list as the data mesh: a pair that only reaches
    // each other through a relay must be able to relay audio too.
    const config: RTCConfiguration = {
      iceServers: DEFAULT_ICE_SERVERS,
    };

    const pc = new RTCPeerConnection(config);
    this.connections.set(peerId, pc);
    // Measure the call and tune the playout buffer while it runs.
    if (!this.stopCallQuality) {
      this.stopCallQuality = startCallQualityMonitor(() => this.connections, () => this.currentRoomId);
    }
    pc.onsignalingstatechange = () => {
      // Every settled negotiation (including a late screen share) gets its
      // senders marked high priority ahead of bulk mesh data.
      if (pc.signalingState === 'stable') void applyHighMediaPriority(pc);
      this.drainNegotiation(peerId, pc);
    };

    // Always create audio + video transceivers up front in `sendrecv`.
    // This guarantees the SDP advertises receive directions on BOTH sides
    // even when one peer's mic/camera hasn't been acquired yet — preventing
    // the asymmetric "I hear them but they can't hear me" bug that occurs
    // when an offer is sent with no `m=audio` section and the late-added
    // track never makes it into a renegotiation.
    //
    // Not when the connection is created to answer an offer: browsers never
    // reuse `addTransceiver` transceivers for a remote offer's m-lines, so
    // our mic would sit on an extra, unnegotiated transceiver and the answer
    // would go out receive-only. `adoptOfferedTransceivers` attaches our
    // tracks to the offered ones instead.
    const audioTransceiver = opts.forAnswer ? null : pc.addTransceiver('audio', { direction: 'sendrecv' });
    const videoTransceiver = opts.forAnswer ? null : pc.addTransceiver('video', { direction: 'sendrecv' });

    // Attach local camera/mic tracks if already available
    if (this.localStream && audioTransceiver && videoTransceiver) {
      const audioTrack = this.localStream.getAudioTracks()[0];
      const videoTrack = this.localStream.getVideoTracks()[0];
      if (audioTrack) {
        await audioTransceiver.sender.replaceTrack(audioTrack);
      }
      if (videoTrack) {
        await videoTransceiver.sender.replaceTrack(videoTrack);
      }
    }

    // Attach the screen track (if already sharing) so late joiners see it.
    // It travels as its own MediaStream, exactly like any second video source.
    // When answering, wait until the offer's camera slot is adopted: an
    // addTrack() transceiver created now could be taken for the offer's
    // camera m-line, leaving no slot for the camera.
    const screenTrack = this.screenStream?.getVideoTracks()[0] ?? null;
    if (screenTrack && this.screenStream && !opts.forAnswer) {
      this.attachScreenTrack(peerId, pc, screenTrack, this.screenStream);
    }

    // Handle incoming remote tracks
    pc.ontrack = (event) => {
      if (this.connections.get(peerId) !== pc) return;
      console.log('[WebRTC] 🎵 Received remote track from:', peerId, event.track.kind, 'streams:', event.streams.length);
      const participant = this.ensureParticipant(peerId);
      if (event.track.kind === 'audio' && !this.remoteMicExpected.has(peerId)) {
        this.remoteMicExpected.set(peerId, true);
        participant.isMuted = false;
      }

      // Camera and microphone are sent on the upfront transceivers without a
      // stream association, so they arrive with no MediaStream. The screen is
      // sent with `addTrack(track, screenStream)`, so the browser delivers it
      // inside its own stream — that is the classification, straight from the
      // negotiated media description.
      const incomingStream = event.streams[0] ?? null;
      const isScreenTrack = event.track.kind === 'video' && !!incomingStream;

      console.log('[WebRTC] Track classification:', {
        peerId,
        kind: event.track.kind,
        streamId: incomingStream?.id,
        isScreenTrack,
      });

      if (isScreenTrack && incomingStream) {
        participant.screenStream = incomingStream;
        this.resendScreenView(peerId);
        console.log('[WebRTC] 🖥️ Screen share stream received from', peerId, incomingStream.id);
        incomingStream.addEventListener('removetrack', () => {
          if (incomingStream.getVideoTracks().length === 0) {
            participant.screenStream = null;
            this.broadcastMessage({
              type: 'screen-share-stopped',
              roomId: this.currentRoomId ?? '',
              peerId,
            });
          }
        });
      } else {
        // One current track per kind. A new stream identity makes audio/video
        // elements rebind even on browsers where script addTrack emits no event.
        const retained = participant.stream?.getTracks().filter(track =>
          track.readyState === 'live' && track.kind !== event.track.kind) ?? [];
        participant.stream = new MediaStream([...retained, event.track]);
        // An empty, reserved video slot arrives muted — that is not a camera.
        if (event.track.kind === 'video' && event.track.muted) {
          participant.isVideoEnabled = false;
        }
      }

      const isCameraTrack = event.track.kind === 'video' && !isScreenTrack;
      if (isCameraTrack) {
        // Their camera has just started sending: look soon, not at the next sweep.
        event.track.addEventListener?.('unmute', () => {
          if (!this.withdrewOffer.has(pc)) return;
          setTimeout(() => void this.watchStuckCamera(peerId, pc), STUCK_CAMERA_CHECK_MS);
        });
      }

      // Drop dead tracks instead of holding silent references.
      event.track.onended = () => {
        if (this.connections.get(peerId) !== pc) return;
        if (!isScreenTrack && !participant.stream?.getTracks().includes(event.track)) return;
        console.log(`[WebRTC] 🛑 Remote ${event.track.kind} track ended for ${peerId}`);
        if (participant.stream && participant.stream.getTracks().includes(event.track)) {
          participant.stream = new MediaStream(participant.stream.getTracks().filter(track =>
            track !== event.track && track.readyState === 'live'));
        }
        if (isScreenTrack) {
          participant.screenStream = null;
        }
        if (isCameraTrack) participant.isVideoEnabled = false;
        this.broadcastMessage({
          type: 'peer-joined',
          roomId: this.currentRoomId!,
          peerId,
        });
      };

      event.track.onmute = () => {
        if (this.connections.get(peerId) !== pc) return;
        if (!isScreenTrack && !participant.stream?.getTracks().includes(event.track)) return;
        // We asked for silence: their camera is still on.
        if (isCameraTrack && !isQuietOnRequest(peerId)) {
          participant.isVideoEnabled = false;
          this.broadcastMessage({
            type: 'peer-media-state',
            roomId: this.currentRoomId ?? '',
            peerId,
            camera: false,
          });
        }
      };

      event.track.onunmute = () => {
        if (this.connections.get(peerId) !== pc) return;
        if (!isScreenTrack && !participant.stream?.getTracks().includes(event.track)) return;
        if (isCameraTrack) {
          participant.isVideoEnabled = true;
          if (hiddenPeers().has(peerId)) this.tellCameraHidden(peerId);
        }
        // RTP is arriving on their mic: a placeholder "muted" goes away.
        if (event.track.kind === 'audio') this.clearMicPlaceholder(peerId);
        this.broadcastMessage({
          type: isScreenTrack ? 'screen-share-started' : 'peer-joined',
          roomId: this.currentRoomId ?? '',
          peerId,
        });
      };

      // Notify UI of updated participant
      this.broadcastMessage({
        type: isScreenTrack ? 'screen-share-started' : 'peer-joined',
        roomId: this.currentRoomId ?? '',
        peerId,
      });
    };


    // ICE candidates → send via mesh
    pc.onicecandidate = (event) => {
      if (event.candidate && this.currentRoomId) {
        sendSignalViaMesh(peerId, this.currentRoomId, 'candidate', event.candidate.toJSON());
      }
    };

    // ── Connection state: recovery instead of immediate removal ──
    pc.onconnectionstatechange = () => {
      if (this.connections.get(peerId) !== pc) return;
      console.log('[WebRTC] Connection state with', peerId, ':', pc.connectionState);

      if (pc.connectionState === 'connected') {
        console.log(`[WebRTC] ✅ Media connected with ${peerId}`);
        registerMediaPeerConnection(peerId);
        void applyHighMediaPriority(pc);
        // Clear any pending recovery timers — connection is healthy
        this.clearDisconnectTimer(peerId);
        this.clearReconnectTimer(peerId);
        this.reconnectAttempts.delete(peerId);
        this.clearNegotiationTimer(peerId);
      }

      if (pc.connectionState === 'disconnected') {
        // Grace period before attempting recovery
        this.startDisconnectGrace(peerId);
      }

      if (pc.connectionState === 'failed') {
        // Immediate recovery attempt
        this.clearDisconnectTimer(peerId);
        this.attemptRecovery(peerId);
      }
    };

    pc.oniceconnectionstatechange = () => {
      console.log('[WebRTC] ICE state with', peerId, ':', pc.iceConnectionState);
    };

    // Backstop: if replaceTrack/addTrack mutates senders in a way that
    // requires renegotiation and our manual paths missed it, the browser
    // fires this event. Funnels through the same locked offer path so glare
    // handling still applies.
    pc.onnegotiationneeded = () => {
      if (!this.currentRoomId) return;
      // The offer being made right now already carries this change (the
      // upfront slots of a new connection raise it every time). Queuing a
      // second, identical offer behind it crossed with the newcomer's own
      // first offer in about every third join. The browser raises the event
      // again once signaling is stable if anything is still unnegotiated.
      if (this.makingOffer.get(peerId)) return;
      console.log(`[WebRTC] 🔔 negotiationneeded for ${peerId}`);
      void this.createOfferForPeer(peerId).catch(err =>
        console.warn(`[WebRTC] negotiationneeded offer failed for ${peerId}:`, err));
    };

    const queuedCandidates = this.pendingCandidates.get(peerId) ?? [];
    if (queuedCandidates.length > 0) {
      queuedCandidates.forEach((candidate) => {
        if (!pc.remoteDescription) return;
        void pc.addIceCandidate(new RTCIceCandidate(candidate)).catch((error) => {
          console.warn(`[WebRTC] Failed to apply queued ICE candidate for ${peerId}:`, error);
        });
      });
      if (pc.remoteDescription) this.pendingCandidates.delete(peerId);
    }

    return pc;
  }

  // ── Recovery Logic ─────────────────────────────────────────────────

  private startDisconnectGrace(peerId: string): void {
    if (this.disconnectTimers.has(peerId)) return; // already waiting

    console.log(`[WebRTC] ⏳ Disconnect grace period for ${peerId} (${DISCONNECT_GRACE_MS / 1000}s)`);
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(peerId);
      const pc = this.connections.get(peerId);
      if (pc && pc.connectionState !== 'connected') {
        this.attemptRecovery(peerId);
      }
    }, DISCONNECT_GRACE_MS);
    this.disconnectTimers.set(peerId, timer);
  }

  private attemptRecovery(peerId: string): void {
    if (!this.currentRoomId) return;
    // One recovery step per timer window: its timer retries on expiry, so
    // duplicate failure events cannot escalate straight to a teardown.
    if (this.reconnectTimers.has(peerId)) return;
    this.clearReconnectTimer(peerId);
    const attempts = this.reconnectAttempts.get(peerId) ?? 0;
    if (attempts >= MAX_RECONNECT_ATTEMPTS) {
      this.reconnectAttempts.delete(peerId);
      this.removePeer(peerId);
      // Still in the room (heartbeats arriving over the mesh)? Then the
      // network is just being difficult: keep them listed and start over
      // after a pause. Dropping them here left the two users unable to
      // hear each other until somebody re-joined.
      const silentSince = this.meshSilentAt.get(peerId);
      const silentRecoveryAllowed = silentSince !== undefined && Date.now() - silentSince < SILENT_RECOVERY_GRACE_MS;
      if (isRoomPeerPresent(this.currentRoomId, peerId) || silentRecoveryAllowed) {
        console.log(`[WebRTC] ⏸ Recovery attempts exhausted for ${peerId}; retrying in ${RECOVERY_BACKOFF_MS / 1000}s`);
        const timer = setTimeout(() => {
          this.reconnectTimers.delete(peerId);
          if (this.participants.has(peerId)) this.attemptRecovery(peerId);
        }, RECOVERY_BACKOFF_MS);
        this.reconnectTimers.set(peerId, timer);
        return;
      }
      console.log(`[WebRTC] ❌ Max reconnect attempts (${MAX_RECONNECT_ATTEMPTS}) reached for ${peerId} — removing`);
      this.cleanupPeer(peerId);
      this.broadcastMessage({
        type: 'peer-left',
        roomId: this.currentRoomId ?? '',
        peerId,
      });
      return;
    }

    this.reconnectAttempts.set(peerId, attempts + 1);
    this.lastRepairAt.set(peerId, Date.now());
    console.log(`[WebRTC] 🔄 Recovery attempt ${attempts + 1}/${MAX_RECONNECT_ATTEMPTS} for ${peerId}`);

    const pc = this.connections.get(peerId);
    if (attempts === 0 && pc && pc.connectionState !== 'closed') {
      // First try an ICE restart on the same connection: new candidates
      // (including TURN relays) without tearing down the call, so a brief
      // network change does not cut audio for both sides.
      console.log(`[WebRTC] ❄️ ICE restart for ${peerId}`);
      void this.createOfferForPeer(peerId, { iceRestart: true }).catch(err =>
        console.warn(`[WebRTC] ICE restart offer failed for ${peerId}:`, err));
    } else {
      // Tear down stale connection and ask the peer for a fresh one.
      this.removePeer(peerId);
      sendReconnectRequest(peerId, this.currentRoomId, 'reconnect-request');
    }

    // If not connected within the timeout, escalate (or eventually back off).
    const timer = setTimeout(() => {
      this.reconnectTimers.delete(peerId);
      const current = this.connections.get(peerId);
      if (!current || current.connectionState !== 'connected') {
        this.attemptRecovery(peerId);
      }
    }, RECONNECT_TIMEOUT_MS);
    this.reconnectTimers.set(peerId, timer);
  }

  private clearDisconnectTimer(peerId: string): void {
    const timer = this.disconnectTimers.get(peerId);
    if (timer) { clearTimeout(timer); this.disconnectTimers.delete(peerId); }
  }

  private clearReconnectTimer(peerId: string): void {
    const timer = this.reconnectTimers.get(peerId);
    if (timer) { clearTimeout(timer); this.reconnectTimers.delete(peerId); }
  }

  /** Remove connection without clearing participant (used during recovery) */
  private removePeer(peerId: string): void {
    this.clearNegotiationTimer(peerId);
    this.negotiationLock.delete(peerId);
    this.negotiationNeeded.delete(peerId);
    this.makingOffer.delete(peerId);
    this.queuedIceRestarts.delete(peerId);
    this.ignoredOffers.delete(peerId);
    this.applyingRemoteOffer.delete(peerId);
    this.screenSenders.delete(peerId);
    const pc = this.connections.get(peerId);
    this.connections.delete(peerId);
    if (pc) {
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.onicecandidate = null;
      pc.onnegotiationneeded = null;
      pc.onsignalingstatechange = null;
      pc.close();
    }
    if (this.connections.size === 0 && this.stopCallQuality) {
      this.stopCallQuality();
      this.stopCallQuality = null;
    }
    const participant = this.participants.get(peerId);
    if (participant) {
      participant.stream = null;
      participant.screenStream = null;
      participant.isVideoEnabled = false;
    }
    this.pendingCandidates.delete(peerId);
  }

  /** Full cleanup: connection + participant + timers */
  private cleanupPeer(peerId: string): void {
    this.removePeer(peerId);
    this.offerHistory.delete(peerId);
    this.participants.delete(peerId);
    this.meshSilentAt.delete(peerId);
    this.remoteMicExpected.delete(peerId);
    this.micStateHeard.delete(peerId);
    this.inboundAudio.delete(peerId);
    this.audioWatchdogAt.delete(peerId);
    this.audioFlowingSince.delete(peerId);
    this.audioEscalatedAt.delete(peerId);
    this.audioEscalations.delete(peerId);
    this.clearDisconnectTimer(peerId);
    this.clearReconnectTimer(peerId);
    this.reconnectAttempts.delete(peerId);
    this.negotiationLock.delete(peerId);
    this.negotiationNeeded.delete(peerId);
    this.makingOffer.delete(peerId);
    this.remoteScreenStreamIds.delete(peerId);
    this.screenSenders.delete(peerId);
    this.forgetScreenView(peerId);
  }

  private async flushPendingCandidates(peerId: string, pc: RTCPeerConnection): Promise<void> {
    if (!pc.remoteDescription) return;
    const queued = this.pendingCandidates.get(peerId) ?? [];
    if (queued.length === 0) return;

    this.pendingCandidates.delete(peerId);
    for (const candidate of queued) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch((error) => {
        console.warn(`[WebRTC] Failed to flush queued ICE candidate for ${peerId}:`, error);
      });
    }
  }

  async createOffer(peerId: string): Promise<void> {
    await this.createOfferForPeer(peerId);
  }

  /**
   * Public offer request that preserves the lock and queues behind an
   * in-flight exchange, rather than starting competing negotiations.
   */
  async ensureOfferToPeer(peerId: string): Promise<void> {
    await this.createOfferForPeer(peerId);
  }

  /**
   * The camera or microphone transceiver of a connection: the first live
   * one of that kind that is negotiated (has a mid), else the first
   * unnegotiated one. Never the screen-share transceiver. Index-based
   * lookup broke on the answering side, where the offer's transceivers
   * come after any created locally.
   */
  private mediaTransceiver(pc: RTCPeerConnection, kind: 'audio' | 'video'): RTCRtpTransceiver | undefined {
    const screenSenders = new Set(this.screenSenders.values());
    const candidates = pc.getTransceivers().filter(t =>
      !(t as RTCRtpTransceiver & { stopped?: boolean }).stopped &&
      t.currentDirection !== 'stopped' &&
      t.direction !== 'stopped' &&
      t.receiver?.track?.kind === kind &&
      !screenSenders.has(t.sender),
    );
    return candidates.find(t => t.mid !== null) ?? candidates[0];
  }

  /**
   * After applying a remote offer: send our mic/camera on the transceivers
   * it negotiated, and retire any unnegotiated local ones of the same kind
   * (left over from glare rollback) so they cannot trigger a duplicate
   * m-line later.
   */
  private async adoptOfferedTransceivers(peerId: string, pc: RTCPeerConnection): Promise<void> {
    for (const kind of ['audio', 'video'] as const) {
      const main = this.mediaTransceiver(pc, kind);
      if (!main) {
        // The offer had no slot of this kind (an older client, or a camera-
        // less offer). Keep both directions symmetrical: add our own
        // sendrecv slot now; the browser raises negotiationneeded once this
        // answer settles and our offer negotiates it.
        try {
          const added = pc.addTransceiver(kind, { direction: 'sendrecv' });
          const local = (kind === 'audio' ? this.localStream?.getAudioTracks() : this.localStream?.getVideoTracks())
            ?.find(t => t.readyState === 'live') ?? null;
          if (local) await added?.sender?.replaceTrack(local);
        } catch { /* ignore */ }
        continue;
      }
      if (main.mid === null) continue;
      const local = (kind === 'audio' ? this.localStream?.getAudioTracks() : this.localStream?.getVideoTracks())
        ?.find(t => t.readyState === 'live') ?? null;
      const screenSenders = new Set(this.screenSenders.values());
      for (const t of pc.getTransceivers()) {
        if (t === main || t.mid !== null || screenSenders.has(t.sender)) continue;
        if (t.receiver?.track?.kind !== kind) continue;
        try { await t.sender.replaceTrack(null); } catch { /* ignore */ }
        try { t.stop(); } catch { /* ignore */ }
      }
      if (local && main.sender.track !== local) {
        try { await main.sender.replaceTrack(local); } catch (err) {
          console.warn(`[WebRTC] could not attach local ${kind} to offered transceiver`, err);
        }
      }
      // Always be ready to send, even before the mic/camera exists, so a
      // later replaceTrack needs no renegotiation.
      if (main.direction !== 'sendrecv') {
        try { main.direction = 'sendrecv'; } catch { /* ignore */ }
      }
    }
    // Sharing our screen: add it now as its own stream. It needs a new
    // m-line, so the browser raises negotiationneeded and we offer it once
    // this answer settles.
    const screenTrack = this.screenStream?.getVideoTracks()[0] ?? null;
    if (screenTrack && this.screenStream && !this.screenSenders.has(peerId)) {
      try { this.attachScreenTrack(peerId, pc, screenTrack, this.screenStream); } catch (err) {
        console.warn(`[WebRTC] could not attach screen share for ${peerId}`, err);
      }
    }
  }

  /**
   * Slot a freshly-acquired local track into the upfront sendrecv
   * transceiver for the peer. Uses ordered lookup (index 0 = audio,
   * 1 = video) — these are created in `createPeerConnection` in that
   * exact order. Returns true if the caller should renegotiate.
   *
   * This replaces the previous heuristic that matched by
   * `receiver.track?.kind`, which is null pre-negotiation and silently
   * dropped late-added mic/camera tracks — the root cause of live rooms
   * showing each user only their own video.
   */
  private async slotTrackIntoPeer(pc: RTCPeerConnection, track: MediaStreamTrack): Promise<boolean> {
    const upfront = track.kind === 'audio' || track.kind === 'video'
      ? this.mediaTransceiver(pc, track.kind)
      : undefined;
    if (upfront && upfront.sender) {
      const previous = upfront.sender.track;
      if (previous && previous !== track && previous.readyState === 'live' && previous.kind === track.kind) {
        // Live track already on this slot — swap to the newer source and
        // renegotiate anyway. If the prior SDP was created while this slot
        // was null/quiet, the remote may still have no SSRC for this kind;
        // skipping an offer here is what makes cameras fade out after a
        // camera-off/camera-on cycle.
        await upfront.sender.replaceTrack(track);
        try { upfront.direction = 'sendrecv'; } catch { /* not all browsers allow direction set post-create */ }
        return true;
      }
      await upfront.sender.replaceTrack(track);
      try { upfront.direction = 'sendrecv'; } catch { /* not all browsers allow direction set post-create */ }
      return true; // first-time slot fill requires renegotiation
    }
    // Fallback — should not happen because createPeerConnection always
    // adds audio + video transceivers, but stay defensive.
    const sender = pc.getSenders().find(s => s.track?.kind === track.kind);
    if (sender && (!sender.track || sender.track.readyState === 'ended')) {
      await sender.replaceTrack(track);
      return true;
    }
    if (!sender) {
      if (this.localStream) pc.addTrack(track, this.localStream);
      return true;
    }
    await sender.replaceTrack(track);
    return false;
  }

  /**
   * Public resync — operator-triggered when a tile is silent or
   * black-screened. Resets backoff and forces a fresh negotiation
   * against the peer.
   */
  async resyncPeer(peerId: string): Promise<void> {
    if (!this.currentRoomId) return;
    console.log(`[WebRTC] 🔁 Manual resync for ${peerId}`);
    this.lastRepairAt.set(peerId, Date.now());
    this.reconnectAttempts.set(peerId, 0);
    this.clearReconnectTimer(peerId);
    this.removePeer(peerId);
    sendReconnectRequest(peerId, this.currentRoomId, 'reconnect-request');
    // If no ack arrives, attempt our own offer as a fallback.
    setTimeout(() => {
      const pc = this.connections.get(peerId);
      if (!pc || pc.connectionState !== 'connected') {
        this.createOfferForPeer(peerId).catch((e) =>
          console.error('[WebRTC] resync offer failed:', e),
        );
      }
    }, 800);
  }

  /**
   * Restart ICE on an existing peer connection without tearing it
   * down. Used by the black-frame watchdog when a track is attached
   * but `videoWidth === 0`.
   */
  async restartIceFor(peerId: string): Promise<void> {
    const pc = this.connections.get(peerId);
    if (!pc) {
      await this.resyncPeer(peerId);
      return;
    }
    try {
      console.log(`[WebRTC] ❄️ restartIce for ${peerId}`);
      (pc as RTCPeerConnection & { restartIce?: () => void }).restartIce?.();
    } catch (err) {
      console.warn('[WebRTC] restartIce failed, falling back to resync:', err);
      await this.resyncPeer(peerId);
    }
  }

  /**
   * Half-open repair sweep. For every known participant whose PC isn't
   * in `connected` state, trigger a resync. Safe to call on a timer.
   */
  sweepHalfOpenConnections(): void {
    if (!this.currentRoomId) return;
    for (const peerId of this.participants.keys()) {
      const pc = this.connections.get(peerId);
      if (this.disconnectTimers.has(peerId) || this.reconnectTimers.has(peerId) ||
          this.negotiationLock.get(peerId) || this.applyingRemoteOffer.has(peerId) ||
          (pc && pc.signalingState !== 'stable')) continue;
      const last = this.lastRepairAt.get(peerId);
      if (last !== undefined && Date.now() - last < MEDIA_REPAIR_COOLDOWN_MS) continue;
      if (pc?.connectionState === 'disconnected') this.startDisconnectGrace(peerId);
      else if (!pc || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.attemptRecovery(peerId);
      }
    }
  }

  async handleSignal(signal: WebRTCSignal): Promise<void> {
    const { type, from, data } = signal;

    if (type === 'offer') {
      await this.handleRemoteOffer(from, data as RTCSessionDescriptionInit);
    } else if (type === 'answer') {
      await this.handleRemoteAnswer(from, data as RTCSessionDescriptionInit);
    } else if (type === 'candidate') {
      await this.handleRemoteCandidate(from, data as RTCIceCandidateInit);
    }
  }

  // ── Moderation ─────────────────────────────────────────────────────

  /** Say whether this user hosts the current room; only a host may mute or ban. */
  setRoomHost(roomId: string, isHost: boolean): void {
    const room = this.rooms.get(roomId);
    if (room) room.hostId = isHost ? this.userId : '';
  }

  /**
   * The host muted us. While locked the microphone stays closed whatever asks
   * for it; lifting the lock leaves us muted, so nobody goes live unawares.
   */
  setHostMuteLock(locked: boolean): void {
    if (this.hostMuteLocked === locked) return;
    this.hostMuteLocked = locked;
    if (locked) this.toggleAudio(false);
  }

  unmutePeer(peerId: string): void {
    if (!this.currentRoomId) return;
    const room = this.rooms.get(this.currentRoomId);
    if (!room || room.hostId !== this.userId) return;
    room.mutedPeers = room.mutedPeers.filter(p => p !== peerId);
    this.broadcastMessage({ type: 'peer-unmuted', roomId: this.currentRoomId, peerId });
  }

  mutePeer(peerId: string): void {
    if (!this.currentRoomId) return;
    const room = this.rooms.get(this.currentRoomId);
    if (!room || room.hostId !== this.userId) return;
    if (!room.mutedPeers.includes(peerId)) room.mutedPeers.push(peerId);
    this.broadcastMessage({ type: 'peer-muted', roomId: this.currentRoomId, peerId });
  }

  banPeer(peerId: string): void {
    if (!this.currentRoomId) return;
    const room = this.rooms.get(this.currentRoomId);
    if (!room || room.hostId !== this.userId) return;
    if (!room.bannedPeers.includes(peerId)) room.bannedPeers.push(peerId);
    room.participants = room.participants.filter(p => p !== peerId);
    this.broadcastMessage({ type: 'peer-banned', roomId: this.currentRoomId, peerId });
    this.cleanupPeer(peerId);
  }

  // ── Internal Helpers ───────────────────────────────────────────────

  private closeAllConnections(): void {
    // Cleanup all recovery timers
    for (const peerId of this.connections.keys()) {
      this.clearDisconnectTimer(peerId);
      this.clearReconnectTimer(peerId);
    }
    for (const peerId of Array.from(this.connections.keys())) this.removePeer(peerId);
    this.negotiationTimers.forEach(timer => clearTimeout(timer));
    this.negotiationTimers.clear();
    this.queuedIceRestarts.clear();
    this.ignoredOffers.clear();
    this.offerHistory.clear();
    this.applyingRemoteOffer.clear();
    this.pendingCandidates.clear();
    this.participants.clear();
    this.meshSilentAt.clear();
    this.remoteMicExpected.clear();
    this.micStateHeard.clear();
    this.inboundAudio.clear();
    this.audioWatchdogAt.clear();
    this.reconnectAttempts.clear();
    this.negotiationLock.clear();
    this.negotiationNeeded.clear();
    this.makingOffer.clear();
  }

  /**
   * Look up (or create) a participant. A real username is backfilled the
   * moment any later signal carries one — the first signal about a peer
   * often has no name, and keeping that placeholder forever is what showed
   * "Peer" / "Unknown" under video and screen tiles.
   */
  private ensureParticipant(peerId: string, username?: string): VideoParticipant {
    const clean = typeof username === 'string' ? username.trim() : '';
    const named = clean && clean !== 'Peer' && clean !== 'Unknown' ? clean : '';

    const existing = this.participants.get(peerId);
    if (existing) {
      if (named && existing.username !== named) existing.username = named;
      return existing;
    }

    const participant: VideoParticipant = {
      peerId,
      username: named,
      stream: null,
      isMuted: true,
      // No camera until the peer says otherwise: an empty video slot must
      // never render as a black tile.
      isVideoEnabled: false,
      joinedAt: new Date().toISOString(),
    };
    this.participants.set(peerId, participant);
    return participant;
  }

  private broadcastMessage(message: VideoRoomMessage): void {
    this.messageHandlers.forEach(handler => {
      try { handler(message); } catch (error) {
        console.error('[WebRTC] Message handler error:', error);
      }
    });
  }

  onMessage(handler: (message: VideoRoomMessage) => void): () => void {
    this.messageHandlers.add(handler);
    return () => { this.messageHandlers.delete(handler); };
  }

  getCurrentRoom(): VideoRoom | null {
    if (!this.currentRoomId) return null;
    return this.rooms.get(this.currentRoomId) || null;
  }

  hasActivePeerConnection(peerId: string): boolean {
    const pc = this.connections.get(peerId);
    return Boolean(pc && pc.connectionState !== 'closed' && pc.connectionState !== 'failed');
  }

  /** How many people are linked to this call right now; someone still dialling, or gone, is not. */
  connectedPeerCount(): number {
    let count = 0;
    for (const pc of this.connections.values()) if (pc.connectionState === 'connected') count += 1;
    return count;
  }

  getLocalStream(): MediaStream | null { return this.localStream; }
  /**
   * A snapshot of each participant. Participants are updated in place as
   * tracks arrive, so handing out the live objects made a caller's previous
   * list change along with them: comparing old and new saw no difference,
   * and a screen share (or camera) that arrived mid-call was never drawn
   * until the Brain remounted, e.g. after a visit to Explore.
   */
  getParticipants(): VideoParticipant[] {
    return Array.from(this.participants.values(), (p) => ({ ...p }));
  }
  getRooms(): VideoRoom[] { return Array.from(this.rooms.values()); }

  /**
   * Remembered microphone state. `toggleAudio(false)` means muted, and the
   * choice survives camera toggles, reconnects and stream re-acquisition
   * because `applyLocalMuteState` re-applies it to every new audio track.
   */
  toggleAudio(enabled: boolean): void {
    this.selfMuted = !enabled || this.hostMuteLocked;
    this.applyLocalMuteState();
    this.announceMediaState();
  }

  /** Whether our voice reaches each person we have a working connection with. Someone missing here has none. */
  getVoiceReach(): Map<string, VoiceReach> {
    const reach = new Map<string, VoiceReach>();
    for (const [peerId, pc] of this.connections) {
      if (pc.connectionState === 'connected') reach.set(peerId, voiceReachOf(peerId, pc));
    }
    return reach;
  }

  /** True when the user has muted themselves. */
  isSelfMuted(): boolean { return this.selfMuted; }

  /** True when the user's camera is on. */
  /** The camera was asked for and is still running: a call that ended stops it without asking. */
  isCameraOn(): boolean {
    return this.cameraEnabled && !!this.localStream?.getVideoTracks().some(track => track.readyState === 'live');
  }

  /** Re-apply the remembered mute to every live audio track. */
  applyLocalMuteState(): void {
    if (!this.localStream) return;
    const enabled = !this.selfMuted;
    this.localStream.getAudioTracks().forEach(track => { track.enabled = enabled; });
  }

  toggleVideo(enabled: boolean): void {
    this.cameraEnabled = enabled;
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach(track => { track.enabled = enabled; });
    }
    this.announceMediaState();
  }

  /** Broadcast our name plus camera/mic state to everyone in the room. */
  private announceMediaState(): void {
    if (!this.currentRoomId) return;
    const cameraLive =
      this.cameraEnabled &&
      !!this.localStream?.getVideoTracks().some(t => t.readyState === 'live' && t.enabled);
    try {
      sendMediaState(
        this.currentRoomId,
        { camera: cameraLive, mic: !this.selfMuted },
        this.username,
        this.userId,
      );
    } catch (err) {
      console.warn('[WebRTC] media-state announce failed', err);
    }
  }

  /**
   * Periodic two-way media check. A connection that is up but carrying no
   * inbound media (or missing entirely) is re-offered once, with a cooldown
   * so both sides cannot fight each other. This is the repair for the
   * "I can hear them, they cannot hear me" split.
   */
  private startMediaHealthCheck(): void {
    this.stopMediaHealthCheck();
    this.healthTimer = setInterval(() => {
      if (!this.currentRoomId) return;
      const now = Date.now();
      for (const peerId of this.participants.keys()) {
        const pc = this.connections.get(peerId);
        const last = this.lastRepairAt.get(peerId);
        if (last !== undefined && now - last < MEDIA_REPAIR_COOLDOWN_MS) continue;
        if (this.negotiationLock.get(peerId) || this.applyingRemoteOffer.has(peerId) ||
            (pc && pc.signalingState !== 'stable')) continue;
        // A disconnect grace or recovery already owns this peer. Repairing
        // on top of it tore down the connection the recovery was building,
        // and the two sides kept resetting each other.
        if (this.disconnectTimers.has(peerId) || this.reconnectTimers.has(peerId)) continue;

        const state = pc?.connectionState;
        // 'disconnected' is usually a blip that heals by itself; the
        // grace timer started by onconnectionstatechange handles it.
        const halfOpen = !pc || state === 'failed' || state === 'closed';
        const receivingNothing =
          !!pc &&
          state === 'connected' &&
          this.remoteMicExpected.get(peerId) === true &&
          pc.getReceivers().every(r => !r.track || r.track.readyState === 'ended');
        // Our live mic must be on a negotiated transceiver. A track parked
        // on an unnegotiated one looks fine locally but never leaves.
        const liveMic = this.localStream?.getAudioTracks().find(t => t.readyState === 'live');
        const micTransceiver = pc ? this.mediaTransceiver(pc, 'audio') : undefined;
        const notSending =
          !!pc &&
          state === 'connected' &&
          !this.selfMuted &&
          !!liveMic &&
          (!micTransceiver || micTransceiver.mid === null || micTransceiver.sender.track !== liveMic ||
            (micTransceiver.currentDirection !== 'sendrecv' && micTransceiver.currentDirection !== 'sendonly'));

        // Our camera/mic slots must stay sendrecv. A rollback or an old
        // answer can leave a slot negotiated recvonly/inactive on our side
        // while we want to send: re-offer (bounded) to bring it back.
        const staleDirection = !!pc && state === 'connected' && !halfOpen && !notSending &&
          this.enforceSendRecv(pc) && (this.directionRepairs.get(pc) ?? 0) < DIRECTION_REPAIR_MAX;
        if (staleDirection && pc) this.directionRepairs.set(pc, (this.directionRepairs.get(pc) ?? 0) + 1);

        if (halfOpen || receivingNothing || notSending || staleDirection) {
          this.lastRepairAt.set(peerId, now);
          console.log(`[WebRTC] 🩺 media health repair for ${peerId}`, { state, receivingNothing, notSending, staleDirection });
          if (halfOpen) {
            this.attemptRecovery(peerId);
          } else if (notSending && liveMic && pc) {
            void this.slotTrackIntoPeer(pc, liveMic)
              .catch(() => false)
              .then(() => this.ensureOfferToPeer(peerId))
              .catch(() => {});
          } else {
            void this.ensureOfferToPeer(peerId).catch(() => {});
          }
          continue;
        }
        if (pc && state === 'connected') {
          void this.watchInboundAudio(peerId, pc);
          void this.watchStuckCamera(peerId, pc);
        }
      }
      void this.recoverEndedMic();
      // Keep our own state fresh for anyone who missed the last announce.
      this.announceMediaState();
    }, MEDIA_HEALTH_INTERVAL_MS);
  }

  /**
   * Make sure our camera and mic slots ask for sendrecv. Returns true when
   * a negotiated slot is (or was) not carrying our side, so the caller
   * renegotiates that one connection.
   */
  private enforceSendRecv(pc: RTCPeerConnection): boolean {
    let stale = false;
    for (const kind of ['audio', 'video'] as const) {
      const t = this.mediaTransceiver(pc, kind);
      if (!t || t.mid === null) continue;
      if (t.direction !== 'sendrecv') {
        try { t.direction = 'sendrecv'; } catch { /* ignore */ }
        stale = true;
      } else if (t.currentDirection === 'recvonly' || t.currentDirection === 'inactive') {
        stale = true;
      }
    }
    return stale;
  }

  /** Their audio is flowing: a placeholder "muted" (no media-state yet) clears. */
  private clearMicPlaceholder(peerId: string): void {
    if (this.micStateHeard.has(peerId)) return;
    const participant = this.participants.get(peerId);
    if (!participant || !participant.isMuted) return;
    participant.isMuted = false;
    this.remoteMicExpected.set(peerId, true);
    this.broadcastMessage({
      type: 'peer-media-state',
      roomId: this.currentRoomId ?? '',
      peerId,
      username: participant.username || undefined,
      camera: participant.isVideoEnabled,
      mic: true,
    });
  }

  private isPeerInRoom(peerId: string): boolean {
    return !!this.currentRoomId && isRoomPeerPresent(this.currentRoomId, peerId);
  }

  /**
   * Stuck-camera check. In Chromium, a connection that withdrew an offer of
   * its own (glare during a renegotiation) before the peer's camera ever sent
   * a picture never shows that camera afterwards: frames arrive and are
   * decoded, the track is live and unmuted, but no element gets a frame, and
   * no renegotiation on the same connection brings it back. Only a fresh
   * connection does, so rebuild that one pair, once: the new connection has
   * withdrawn nothing.
   */
  private async watchStuckCamera(peerId: string, pc: RTCPeerConnection): Promise<void> {
    if (!this.withdrewOffer.has(pc)) return;
    const idle = () => !!this.currentRoomId && this.connections.get(peerId) === pc &&
      pc.connectionState === 'connected' && pc.signalingState === 'stable' &&
      !this.negotiationLock.get(peerId) && !this.applyingRemoteOffer.has(peerId) &&
      !this.disconnectTimers.has(peerId) && !this.reconnectTimers.has(peerId);
    if (!idle()) return;
    const slot = this.mediaTransceiver(pc, 'video');
    const track = slot?.receiver?.track;
    if (!slot || !track || track.readyState !== 'live' || track.muted) return;
    const width = track.getSettings?.().width;
    // A picture that got through once is not harmed by a later withdrawal.
    if (typeof width === 'number' && width > 0) {
      this.withdrewOffer.delete(pc);
      return;
    }
    let frames: number;
    try {
      frames = inboundVideoFrames(await pc.getStats() as unknown as {
        forEach: (cb: (entry: Record<string, unknown>) => void) => void;
      }, slot.mid);
    } catch { return; }
    if (!idle() || !this.withdrewOffer.has(pc) || frames < STUCK_CAMERA_MIN_FRAMES) return;
    const later = track.getSettings?.().width;
    if (typeof later === 'number' && later > 0) return;
    this.withdrewOffer.delete(pc);
    console.log(`[WebRTC] 📷 Camera of ${peerId} is decoded but never shown — rebuilding that pair`);
    await this.resyncPeer(peerId);
  }

  /**
   * Per-pair audio watchdog. When a connected peer who says their mic is on
   * (and is still in the room) delivers no inbound audio packets for a few
   * health samples, quietly renegotiate that one connection on the same
   * RTCPeerConnection. Nobody else's call is touched, nothing is closed,
   * and repairs are bounded per connection.
   */
  private async watchInboundAudio(peerId: string, pc: RTCPeerConnection): Promise<void> {
    let packets: number | null;
    try {
      packets = inboundAudioPackets(await pc.getStats() as unknown as {
        forEach: (cb: (entry: Record<string, unknown>) => void) => void;
      });
    } catch { return; }
    if (!this.currentRoomId || this.connections.get(peerId) !== pc) return;
    const prev = this.inboundAudio.get(peerId);
    const samePc = prev?.pc === pc;
    const flowing = packets !== null && packets > (samePc ? prev!.packets : 0);
    if (flowing) this.clearMicPlaceholder(peerId);
    // The repair budget belongs to the connection, so a pair that keeps
    // stalling and briefly recovering cannot renegotiate forever. Only a
    // long stretch of steady audio earns it back.
    const now = Date.now();
    if (flowing && samePc) {
      const run = this.audioFlowingSince.get(peerId);
      if (!run || run.pc !== pc) {
        this.audioFlowingSince.set(peerId, { pc, since: now });
      } else if (now - run.since >= AUDIO_WATCHDOG_REFILL_MS && this.audioWatchdogRepairs.has(pc)) {
        this.audioWatchdogRepairs.delete(pc);
        this.audioEscalatedAt.delete(peerId);
        this.audioEscalations.delete(peerId);
        if (!this.reconnectTimers.has(peerId)) this.reconnectAttempts.delete(peerId);
      }
    } else if (!flowing) {
      this.audioFlowingSince.delete(peerId);
    }
    // First sample on a connection only sets the baseline.
    const stalls = samePc && !flowing ? prev!.stalls + 1 : 0;
    this.inboundAudio.set(peerId, { pc, packets: packets ?? 0, stalls });
    if (stalls < AUDIO_WATCHDOG_STALLS) return;

    if (this.remoteMicExpected.get(peerId) !== true || !this.micStateHeard.has(peerId)) return;
    if (!this.isPeerInRoom(peerId)) return;
    if (pc.connectionState !== 'connected' || pc.signalingState !== 'stable') return;
    if (this.negotiationLock.get(peerId) || this.applyingRemoteOffer.has(peerId) ||
        this.disconnectTimers.has(peerId) || this.reconnectTimers.has(peerId)) return;
    const last = this.audioWatchdogAt.get(peerId);
    if (last !== undefined && now - last < AUDIO_WATCHDOG_COOLDOWN_MS) return;
    const repairs = this.audioWatchdogRepairs.get(pc) ?? 0;
    if (repairs >= AUDIO_WATCHDOG_MAX_REPAIRS) {
      // Renegotiating the same connection did not bring their voice back.
      // A connection can read 'connected' while carrying nothing (a TURN
      // allocation or NAT binding that expired mid-call), so hand it to the
      // recovery ladder: an ICE restart first, then a fresh connection.
      const escalated = this.audioEscalatedAt.get(peerId);
      if (escalated !== undefined && now - escalated < AUDIO_WATCHDOG_ESCALATE_MS) return;
      this.audioEscalatedAt.set(peerId, now);
      this.inboundAudio.set(peerId, { pc, packets: packets ?? 0, stalls: 0 });
      // The first step is an ICE restart. An ICE restart that comes back
      // 'connected' resets the connection's own recovery count, so later
      // steps must not start from zero again: they rebuild the connection.
      const step = (this.audioEscalations.get(peerId) ?? 0) + 1;
      this.audioEscalations.set(peerId, step);
      if (step > 1) this.reconnectAttempts.set(peerId, Math.max(1, this.reconnectAttempts.get(peerId) ?? 0));
      console.log(`[WebRTC] 🔇 Still no audio from ${peerId} after quiet repairs — recovering that pair (step ${step})`);
      this.attemptRecovery(peerId);
      return;
    }
    this.audioWatchdogRepairs.set(pc, repairs + 1);
    this.audioWatchdogAt.set(peerId, now);
    this.lastRepairAt.set(peerId, now);
    this.inboundAudio.set(peerId, { pc, packets: packets ?? 0, stalls: 0 });
    console.log(`[WebRTC] 🔈 No audio from ${peerId} — quiet renegotiation of that pair only`);
    // Re-attach our tracks to the negotiated slots first, then re-offer.
    await this.adoptLocalTracks(pc).catch(() => undefined);
    void this.ensureOfferToPeer(peerId).catch(() => {});
  }

  /**
   * Our microphone track ended on its own while we are still in a call (a
   * headset slept or was unplugged, the OS took the mic for a phone call,
   * a device change). Nothing else replaces it, so everyone stopped hearing
   * us for the rest of the call. Open the mic again and put the new track on
   * every connection's mic slot. Mute is kept as the user left it.
   */
  private async recoverEndedMic(): Promise<void> {
    const stream = this.localStream;
    if (!this.currentRoomId || !stream || this.micRecovering) return;
    const mics = stream.getAudioTracks();
    if (mics.length === 0 || mics.some(t => t.readyState === 'live')) return;
    const now = Date.now();
    if (now - this.micRecoveryAt < MIC_RECOVERY_COOLDOWN_MS) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
    this.micRecoveryAt = now;
    this.micRecovering = true;
    try {
      console.log('[WebRTC] 🎙️ Microphone track ended mid-call — opening it again');
      const fresh = await navigator.mediaDevices.getUserMedia({ audio: this.inputConstraintFor('audio') });
      const track = fresh.getAudioTracks()[0];
      fresh.getTracks().filter(t => t !== track).forEach(t => t.stop());
      if (!track) return;
      if (this.localStream !== stream || !this.currentRoomId) { track.stop(); return; }
      for (const old of stream.getAudioTracks()) stream.removeTrack(old);
      stream.addTrack(track);
      this.applyLocalMuteState();
      for (const [peerId, pc] of this.connections) {
        if (pc.connectionState === 'closed') continue;
        const renegotiate = await this.slotTrackIntoPeer(pc, track).catch(() => false);
        if (renegotiate && this.currentRoomId) {
          void this.createOfferForPeer(peerId).catch(() => {});
        }
      }
      this.announceMediaState();
    } catch (error) {
      console.warn('[WebRTC] Could not reopen the microphone:', error);
    } finally {
      this.micRecovering = false;
    }
  }

  /** Put our live mic/camera back on the negotiated sendrecv slots. */
  private async adoptLocalTracks(pc: RTCPeerConnection): Promise<void> {
    for (const kind of ['audio', 'video'] as const) {
      const t = this.mediaTransceiver(pc, kind);
      if (!t || t.mid === null) continue;
      const local = (kind === 'audio' ? this.localStream?.getAudioTracks() : this.localStream?.getVideoTracks())
        ?.find(track => track.readyState === 'live') ?? null;
      if (local && t.sender.track !== local) await t.sender.replaceTrack(local);
      if (t.direction !== 'sendrecv') {
        try { t.direction = 'sendrecv'; } catch { /* ignore */ }
      }
    }
  }

  private stopMediaHealthCheck(): void {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    this.lastRepairAt.clear();
  }

  destroy(): void {
    if (this.signalUnsub) {
      this.signalUnsub();
      this.signalUnsub = null;
    }
    this.roomWebUnsub?.();
    this.roomWebUnsub = null;
    this.leaveRoom();
    this.stopMediaHealthCheck();
    this.messageHandlers.clear();
    this.disconnectTimers.forEach(t => clearTimeout(t));
    this.reconnectTimers.forEach(t => clearTimeout(t));
    this.cameraResumeTimers.forEach(t => clearTimeout(t));
    this.cameraResumeTimers.clear();
    this.screenViewTimers.forEach(t => clearTimeout(t));
    this.screenViewTimers.clear();
    registerCallActivityProbe(null);
    registerCallLivenessProbe(null);
  }
}

let webrtcManager: WebRTCManager | null = null;

export function getWebRTCManager(userId: string, username: string): WebRTCManager {
  if (!webrtcManager) {
    webrtcManager = new WebRTCManager(userId, username);
  }
  return webrtcManager;
}

/** The call manager if one exists; never creates it. */
export function getExistingWebRTCManager(): WebRTCManager | null {
  return webrtcManager;
}

export function destroyWebRTCManager(): void {
  if (webrtcManager) {
    webrtcManager.destroy();
    webrtcManager = null;
  }
}
