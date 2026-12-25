/** How often this device sends its place in the world (ms). */
export interface PresenceNeeds {
  /** A boat or The Raven is under way, crewed or stood on. */
  busy: boolean;
  /** This presence carries a stroke of the oars or a hand on someone's helm. */
  steering: boolean;
  hasBoat: boolean;
  /** Light mode: accept a little lag. */
  relaxed: boolean;
}

export function presencePeriodMs({ busy, steering, hasBoat, relaxed }: PresenceNeeds): number {
  // A rower who is silent for 1 s is dropped and a helmsman for 1.5 s
  // (`sea/fleet.ts`), so steering never slows down.
  if (steering) return 333;
  // Twice the usual gap still lies well inside The Raven's 3 s pilot limit.
  const period = busy ? 333 : hasBoat ? 1000 : 1500;
  return relaxed ? period * 2 : period;
}
