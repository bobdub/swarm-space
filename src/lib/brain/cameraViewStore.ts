/**
 * cameraViewStore — which camera the Brain is looking through.
 *
 *   'third' — over-the-shoulder boom (default everywhere in the Brain)
 *   'first' — close-up first person
 *   'top'   — the existing overhead builder view
 *
 * Sits alongside `builderCameraStore`, which stays the single flag the
 * grid/ghost snapping code reads for "am I in Top view?". This store is
 * the authority: writing `'top'` here mirrors into `setBuilderTopView`,
 * and leaving `'top'` clears it.
 *
 * Inside a house the view is close-up whatever was chosen
 * (`setCloseUpRoom`), and the choice comes back on the way out. Only the
 * overhead builder view still opens there.
 *
 * Pure UI/camera state — no physics, no field, no persistence.
 */
import { setBuilderTopView } from '@/lib/brain/builderCameraStore';

export type CameraView = 'third' | 'first' | 'top';

/** What the player chose on the ground; leaving Top view or a house returns to it. */
let groundView: Exclude<CameraView, 'top'> = 'third';
let top = false;
let closeUpRoom = false;
let view: CameraView = 'third';

type Listener = (view: CameraView) => void;
const listeners = new Set<Listener>();

function settle(): void {
  const next: CameraView = top ? 'top' : closeUpRoom ? 'first' : groundView;
  if (view === next) return;
  view = next;
  setBuilderTopView(top);
  for (const l of listeners) {
    try { l(view); } catch { /* listener crash isolated */ }
  }
}

export function getCameraView(): CameraView {
  return view;
}

export function setCameraView(next: CameraView): void {
  top = next === 'top';
  if (next !== 'top') groundView = next;
  settle();
}

/** The player went into a room too small for a camera behind them, or came out. */
export function setCloseUpRoom(on: boolean): void {
  closeUpRoom = on;
  settle();
}

/** `V` key / view button: flip between over-the-shoulder and first person. In a house it only leaves Top view. */
export function toggleShoulderView(): void {
  if (closeUpRoom) {
    top = false;
    settle();
    return;
  }
  setCameraView(view === 'first' ? 'third' : 'first');
}

/** Top view chip: enter overhead, or fall back to the previous ground view. */
export function toggleTopView(): void {
  setCameraView(view === 'top' ? groundView : 'top');
}

export function subscribeCameraView(listener: Listener): () => void {
  listeners.add(listener);
  try { listener(view); } catch { /* noop */ }
  return () => { listeners.delete(listener); };
}

/** Boom geometry for the over-the-shoulder rig, metres. */
export const THIRD_PERSON_BACK_M = 4.5;
export const THIRD_PERSON_UP_M = 1.2;
