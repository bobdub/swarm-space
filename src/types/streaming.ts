export type StreamVisibility = "public" | "followers" | "invite-only";

export type StreamParticipantRole =
  | "host"
  | "cohost"
  | "speaker"
  | "listener";

export interface StreamParticipant {
  peerId: string;
  userId: string;
  handle: string;
  role: StreamParticipantRole;
  audioMuted: boolean;
  videoMuted: boolean;
  joinedAt: string;
  lastHeartbeatAt: string;
  connection: "direct" | "turn";
}

export interface StreamInvite {
  token: string;
  handle?: string;
  role: StreamParticipantRole;
  createdAt: string;
  expiresAt: string | null;
  revokedAt?: string | null;
}

export interface StreamRecordingState {
  status: "off" | "starting" | "recording" | "stopping" | "failed";
  recordingId?: string;
  retainUntil?: string | null;
  failureReason?: string | null;
}

export interface StreamSummary {
  summaryId: string;
  language: string;
  bullets: string[];
  generatedAt: string;
}

export type StreamBroadcastPhase = "backstage" | "broadcast" | "ended";

export interface StreamRoomBroadcast {
  postId: string;
  promotedAt: string;
  state: StreamBroadcastPhase;
  updatedAt?: string;
}

export interface StreamRoom {
  id: string;
  title: string;
  /** What the stream is about, in the streamer's words. */
  description?: string;
  /** False when nobody but the streamer may go on stage. Absent (older rooms) means guests are welcome. */
  allowGuests?: boolean;
  /** True when guests on stage may share their screen too. Absent means only the streamer may. */
  guestScreens?: boolean;
  /** Peers linked to the streamer's call, as the streamer's device last counted them. */
  viewerCount?: number;
  /** Set when the stream shows a running game instead of a call of its own (`gameStream.ts`). */
  game?: "roleplay";
  /** The call room of that game's table. Absent (older streams) means the first table. */
  gameRoom?: string;
  context: "profile" | "project";
  projectId?: string;
  visibility: StreamVisibility;
  state: "idle" | "live" | "ended";
  hostPeerId: string;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  participants: StreamParticipant[];
  invites: StreamInvite[];
  recording?: StreamRecordingState;
  summary?: StreamSummary;
  turnRelays?: string[];
  broadcast?: StreamRoomBroadcast;
}

export interface TurnServerHint {
  urls: string | string[];
  username?: string;
  credential?: string;
  ttlSeconds?: number;
}

export interface CreateStreamRoomInput {
  context: "profile" | "project";
  projectId?: string;
  title: string;
  description?: string;
  allowGuests?: boolean;
  guestScreens?: boolean;
  game?: "roleplay";
  gameRoom?: string;
  visibility: StreamVisibility;
  invitees?: Array<{ handle: string; role: StreamParticipantRole }>;
}

export interface JoinStreamRoomOptions {
  invitationToken?: string;
}

export interface JoinStreamRoomResponse {
  room: StreamRoom;
  participant: StreamParticipant;
  meshTicket?: string;
  turnServers?: TurnServerHint[];
}

export type StreamModerationAction =
  | {
      type: "mute" | "unmute";
      peerId: string;
      scope: "audio" | "video" | "both";
    }
  | {
      type: "ban" | "remove";
      peerId: string;
      durationSeconds?: number;
    }
  | {
      type: "promote" | "demote";
      peerId: string;
      role: StreamParticipantRole;
    };

export interface StreamRoomPromotionResponse {
  room: StreamRoom;
  postId: string;
}

export interface StreamRecordingToggleResponse {
  room: StreamRoom;
  recordingId?: string;
}

export type StreamingSocketMessage =
  | {
      type: "room:update";
      room: StreamRoom;
    }
  | {
      type:
        | "room:ended"
        | "room:deleted"
        | "room:closed"
        | "room:remove";
      roomId: string;
    }
  | {
      type: "rooms:sync" | "rooms:hydrate" | "rooms:update";
      rooms: StreamRoom[];
    }
  | {
      type: "room:error" | "error";
      roomId?: string;
      message: string;
    }
  | {
      type: "heartbeat";
      timestamp?: string;
      rooms?: StreamRoom[];
    };
