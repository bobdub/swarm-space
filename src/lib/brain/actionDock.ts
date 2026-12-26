/**
 * actionDock — where the Brain's action buttons go: the two rows under the
 * joystick, drawn by `ActionDock`. A button finds its row here, so one inside
 * the 3D world's own React trees (drei's Html) lands in the same place.
 */
import { useSyncExternalStore } from 'react';

/** `steady` buttons (run, jump, the tool in hand) sit just under the joystick; `prompt` is what is on offer here. */
export type DockRow = 'steady' | 'prompt';

/** Px from the bottom edge up to just over the joystick: windows and toasts stay above it. */
export const CONTROLS_TOP_PX = 240;
/** Px from the right edge to just left of the joystick. */
export const CONTROLS_LEFT_PX = 128;

const rows: Record<DockRow, HTMLElement | null> = { steady: null, prompt: null };
const listeners = new Set<() => void>();

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

export function setDockRow(row: DockRow, el: HTMLElement | null): void {
  if (rows[row] === el) return;
  rows[row] = el;
  listeners.forEach((fn) => fn());
}

/** The row to draw a button in, or null while the controls are put away. */
export function useDockRow(row: DockRow): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => rows[row], () => null);
}
