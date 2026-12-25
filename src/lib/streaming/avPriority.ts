/**
 * A/V priority — tells the browser's encoder to favour clear speech and
 * smooth motion on this device's own call tracks. Engaged while the
 * Performance pick is Light, while a call is live, or while a live post
 * holds a claim.
 */
import { getBuilderRenderMode, isLightBuilderMode, subscribeBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { isCallActive, registerSyncSaver, type SyncSaver } from '@/lib/p2p/callActivity';
import { getExistingWebRTCManager } from '@/lib/webrtc/manager';

const RECHECK_MS = 2000;
let claims = 0;
let openWorlds = 0;

export function avPriorityEngaged(): boolean {
  return claims > 0 || isLightBuilderMode() || isCallActive();
}

/** Bring the current local tracks in line; safe to call at any time. */
export function syncAvPriority(): void {
  const stream = getExistingWebRTCManager()?.getLocalStream();
  if (!stream) return;
  const engaged = avPriorityEngaged();
  for (const track of stream.getTracks()) {
    const hint = !engaged ? '' : track.kind === 'audio' ? 'speech' : 'motion';
    try {
      if (track.contentHint !== hint) track.contentHint = hint;
    } catch { /* older browsers */ }
  }
}

/** Hold priority for as long as a live surface is open. */
export function claimAvPriority(): () => void {
  claims += 1;
  syncAvPriority();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    claims -= 1;
    syncAvPriority();
  };
}

/** The Brain says while its world is on screen; Light saves bandwidth throughout, not only on calls. */
export function markWorldOpen(): () => void {
  // A live post can hold its preview world open under the full-screen one.
  openWorlds += 1;
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    openWorlds -= 1;
  };
}

export function syncSaver(): SyncSaver {
  const mode = getBuilderRenderMode();
  if (mode === 'game') return 'off';
  return mode === 'light' && openWorlds > 0 ? 'always' : 'calls';
}

/** Keeps priority right as calls begin, cameras switch and the pick changes. */
export function startAvPriority(): () => void {
  registerSyncSaver(syncSaver);
  syncAvPriority();
  const off = subscribeBuilderRenderMode(syncAvPriority);
  const timer = setInterval(syncAvPriority, RECHECK_MS);
  return () => { off(); clearInterval(timer); registerSyncSaver(null); };
}
