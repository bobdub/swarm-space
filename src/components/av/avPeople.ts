import { isQuietOnRequest } from '@/lib/webrtc/hiddenCameras';
import type { VideoParticipant } from '@/lib/webrtc/types';

/** Someone in the call, as the shared audio/video grid draws them. */
export interface AvPerson {
  /** Mesh peer id; `SELF_ID` for the person on this device. */
  id: string;
  name: string;
  isSelf: boolean;
  muted: boolean;
  /** Live camera picture, or null. */
  camera: MediaStream | null;
  /** Live screen share, or null. */
  screen: MediaStream | null;
}

export const SELF_ID = 'self';

/** `quiet`: we asked for no picture, so a muted track still counts. */
export function liveCamera(stream: MediaStream | null | undefined, quiet = false): MediaStream | null {
  return stream?.getVideoTracks().some((t) => t.enabled && (quiet || !t.muted) && t.readyState === 'live') ? stream : null;
}

/** A share told to send nothing goes quiet but stays live, so `muted` does not count here. */
function liveScreen(stream: MediaStream | null | undefined): MediaStream | null {
  return stream?.getVideoTracks().some((t) => t.readyState === 'live') ? stream : null;
}

export interface CallState {
  participants: VideoParticipant[];
  /** Better names than the call's own, by mesh peer id. */
  nameByPeerId?: Record<string, string>;
  self: {
    name: string;
    muted: boolean;
    cameraOn: boolean;
    stream: MediaStream | null;
    screen: MediaStream | null;
  };
}

/** Everyone in the call, this device first. */
export function buildAvPeople({ participants, nameByPeerId, self }: CallState): AvPerson[] {
  return [
    {
      id: SELF_ID,
      name: `${self.name} (you)`,
      isSelf: true,
      muted: self.muted,
      camera: self.cameraOn ? liveCamera(self.stream) : null,
      screen: liveScreen(self.screen),
    },
    ...participants.map((p) => {
      const raw = (nameByPeerId?.[p.peerId] || p.username || '').trim();
      return {
        id: p.peerId,
        name: raw && raw !== 'Peer' && raw !== 'Unknown' ? raw : p.peerId.slice(0, 8),
        isSelf: false,
        muted: p.isMuted,
        // The peer said their camera is on AND a picture really arrives.
        camera: p.isVideoEnabled !== false ? liveCamera(p.stream, isQuietOnRequest(p.peerId)) : null,
        screen: liveScreen(p.screenStream),
      };
    }),
  ];
}

/** Whose share is large: the viewer's pick while it lasts, then a peer's, then their own. */
export function mainSharer<P extends AvPerson>(people: P[], pickedId: string | null): P | null {
  const sharers = people.filter((p) => p.screen);
  return sharers.find((p) => p.id === pickedId) ?? sharers.find((p) => !p.isSelf) ?? sharers[0] ?? null;
}
