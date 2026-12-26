import { toast } from 'sonner';
import { SCREEN_CAPTURE_CONSTRAINTS, type getWebRTCManager } from './manager';

/** Phones generally have no way to share a screen. */
export const canShareScreen = (): boolean => typeof navigator.mediaDevices?.getDisplayMedia === 'function';

/**
 * Ask what to share and send it to the running call. Call it straight from the
 * click: Firefox refuses a picker that comes later. Null when nothing was shared.
 */
export async function shareScreen(manager: ReturnType<typeof getWebRTCManager>): Promise<MediaStream | null> {
  if (!canShareScreen()) {
    toast.error('This browser cannot share a screen. Try a desktop browser.');
    return null;
  }
  const room = manager.getCurrentRoom()?.id;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(SCREEN_CAPTURE_CONSTRAINTS);
  } catch (err) {
    // Closing the picker is a choice, not a failure.
    if (!['AbortError', 'NotAllowedError'].includes((err as DOMException)?.name)) toast.error('Your screen could not be shared.');
    return null;
  }
  // The call ended, or became another one, while the picker was open.
  if (room && manager.getCurrentRoom()?.id !== room) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }
  try {
    await manager.publishScreenStream(stream);
    return stream;
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    toast.error('Your screen could not be shared.');
    return null;
  }
}
