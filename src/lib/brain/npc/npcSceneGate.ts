/**
 * npcSceneGate — tells the NPC schedulers whether anyone can see the village.
 *
 * The NPC layer boots app-wide from the loading chain, but its heartbeat
 * (8 Hz) only matters while a 3D Brain scene showing
 * the village is mounted, the tab is visible and the viewer is near the
 * village. On 2D pages (/index, /wallet, /settings, ...) and while the
 * viewer is off exploring elsewhere on the planet they sleep, so the
 * village never burns main-thread time nobody can see. A dropped tool
 * keeps it awake wherever the viewer is, so that somebody comes for it.
 */

let _activeScenes = 0;
/** Whether the viewer's camera is within reach of the village. */
let _viewerNear = true;
/** Whether a tool is waiting to be fetched, or a villager is still out after one. */
let _errand = false;

/** Wake the village within this arc distance (m) of its centre. */
export const NPC_WAKE_RADIUS_M = 300;
/** ...and let it sleep again only past this one, so it doesn't flicker. */
export const NPC_SLEEP_RADIUS_M = 360;

/**
 * Feed the viewer's arc distance (m) from the village centre. Uses a
 * hysteresis band so standing on the edge doesn't toggle every second.
 */
export function reportNpcViewerDistance(metres: number): void {
  if (!Number.isFinite(metres)) return;
  if (_viewerNear && metres > NPC_SLEEP_RADIUS_M) _viewerNear = false;
  else if (!_viewerNear && metres < NPC_WAKE_RADIUS_M) _viewerNear = true;
}

/** Mark a Brain scene as showing the NPCs. Returns the release function. */
export function retainNpcScene(): () => void {
  _activeScenes += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    _activeScenes = Math.max(0, _activeScenes - 1);
    if (_activeScenes === 0) _viewerNear = true;
  };
}

/** Keep the village awake for an errand, however far off the viewer is. */
export function setNpcErrand(on: boolean): void {
  _errand = on;
}

/** True when a Brain scene is mounted and the tab is visible. */
export function isNpcSceneShown(): boolean {
  if (_activeScenes === 0) return false;
  return !(typeof document !== 'undefined' && document.visibilityState === 'hidden');
}

/** True when a Brain scene is shown and the viewer is near, or a villager has an errand. */
export function isNpcSceneActive(): boolean {
  return isNpcSceneShown() && (_viewerNear || _errand);
}

/** Test seam. */
export function _resetNpcSceneGateForTest(): void {
  _activeScenes = 0;
  _viewerNear = true;
  _errand = false;
}
