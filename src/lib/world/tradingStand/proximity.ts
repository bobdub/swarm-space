/**
 * Which Trading Stand the player is standing at, if any.
 */
export const STAND_PROMPT_RADIUS_M = 3.5;
export const STAND_TITLE = 'Trading Stand - Open Bazaar';

export interface StandPoint {
  placementId: string;
  pos: readonly [number, number, number];
}

/** The nearest stand within `radius` metres of `self`, or null. */
export function nearestStandWithin(
  self: readonly [number, number, number],
  stands: readonly StandPoint[],
  radius = STAND_PROMPT_RADIUS_M,
): StandPoint | null {
  let best: StandPoint | null = null;
  let bestD = radius;
  for (const s of stands) {
    const d = Math.hypot(s.pos[0] - self[0], s.pos[1] - self[1], s.pos[2] - self[2]);
    if (d <= bestD) { best = s; bestD = d; }
  }
  return best;
}

/**
 * Once the window is open the stand is held until the player is well clear
 * of it: a wider radius than the prompt's, so standing at the edge of the
 * prompt circle (or a small physics nudge) never shuts the window.
 */
export const STAND_LEAVE_RADIUS_M = 6;
/** Consecutive 250 ms polls the player must be away before the window closes. */
export const STAND_LEAVE_POLLS = 4;

/**
 * Whether the player has left the held stand. A missing player body or
 * stand block (a frame where either is not loaded yet) is not "left".
 */
export function hasLeftStand(
  self: readonly [number, number, number] | null | undefined,
  stand: readonly [number, number, number] | null | undefined,
  radius = STAND_LEAVE_RADIUS_M,
): boolean {
  if (!self || !stand) return false;
  return Math.hypot(stand[0] - self[0], stand[1] - self[1], stand[2] - self[2]) > radius;
}
