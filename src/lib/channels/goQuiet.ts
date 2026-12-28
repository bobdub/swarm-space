import { getExistingWebRTCManager } from '@/lib/webrtc/manager';

/** Mutes the member and lets go of their camera and shared screen, so nothing of one channel reaches the next. */
export function goQuiet(): void {
  const manager = getExistingWebRTCManager();
  if (!manager) return;
  manager.toggleAudio(false);
  manager.stopScreenShare();
  manager.toggleVideo(false);
  const local = manager.getLocalStream();
  for (const track of local?.getVideoTracks() ?? []) { track.stop(); local?.removeTrack(track); }
}
