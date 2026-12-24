/**
 * villageSite — where the NPC village stands on the shared village frame
 * (metres, +tx is east, +tz is north; the origin is where players arrive).
 *
 * The village has a square plot of its own on the north-east shore of the
 * island, where the grass meets the beach and the volcano shows across the
 * water, about 125 m from the bar (`barSite.ts`). Its circle is in the middle, with the workshop and every home round it, and
 * the plot is public ground that nobody can claim, dig or build on
 * (`world/villageLand.ts`). Everything else about the village is measured
 * from these numbers, so moving the plot moves all of it together.
 */
import { WALL_PITCH } from '@/lib/world/buildGrid';

/** The plot, in land blocks (`cx1` and `cz1` are one past the last block). */
export const VILLAGE_RECT = { cx0: 18, cz0: 21, cx1: 49, cz1: 52 } as const;

/** The village circle: the middle of the plot (m). */
export const VILLAGE_CENTRE = {
  tx: ((VILLAGE_RECT.cx0 + VILLAGE_RECT.cx1) / 2) * WALL_PITCH,
  tz: ((VILLAGE_RECT.cz0 + VILLAGE_RECT.cz1) / 2) * WALL_PITCH,
} as const;

/** Half of the plot's side (m). */
export const VILLAGE_HALF_M = ((VILLAGE_RECT.cx1 - VILLAGE_RECT.cx0) / 2) * WALL_PITCH;

/** Villagers work this far from the circle (m), short of the bar. */
export const VILLAGE_RANGE_M = 90;

/** Metres from the village circle. */
export function fromVillageCentre(tx: number, tz: number): number {
  return Math.hypot(tx - VILLAGE_CENTRE.tx, tz - VILLAGE_CENTRE.tz);
}

/** Is this spot on the village plot, or within `margin` metres of it? */
export function onVillagePlot(tx: number, tz: number, margin = 0): boolean {
  return Math.abs(tx - VILLAGE_CENTRE.tx) < VILLAGE_HALF_M + margin
    && Math.abs(tz - VILLAGE_CENTRE.tz) < VILLAGE_HALF_M + margin;
}

/** Unit vector from the village circle out through a spot. */
export function outwardFrom(p: { tx: number; tz: number }): { ux: number; uz: number } {
  const r = fromVillageCentre(p.tx, p.tz) || 1;
  return { ux: (p.tx - VILLAGE_CENTRE.tx) / r, uz: (p.tz - VILLAGE_CENTRE.tz) / r };
}
