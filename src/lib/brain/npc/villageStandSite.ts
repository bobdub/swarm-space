/**
 * villageStandSite — where the village's one Trading Stand stands: on the
 * lane left open west of the village circle, where players walk in, across
 * from the workshop. Its counter faces them. A fixed spot on the shared
 * village frame, so every device agrees.
 */
import { VILLAGE_CENTRE } from './villageSite';

/** How far west of the village circle it stands (m). */
const STAND_OUT_M = 11;
/** Size of the booth (m): along its counter, front to back, and height. */
export const VILLAGE_STAND_SIZE = { width: 2.4, depth: 1.4, height: 2.4 } as const;
/** Villagers on their way elsewhere keep this far from its middle (m). */
export const VILLAGE_STAND_CLEAR_M = 1.9;
/** Radius of each solid post along the counter (m). */
export const VILLAGE_STAND_SOLID_R = 0.55;

/** Its middle, and the yaw that turns the counter (+z) to the west. */
export const VILLAGE_STAND_SITE = {
  tx: VILLAGE_CENTRE.tx - STAND_OUT_M,
  tz: VILLAGE_CENTRE.tz,
  yaw: -Math.PI / 2,
} as const;

/** The solid posts that keep walkers out of it, along the counter. */
export const VILLAGE_STAND_SOLIDS = [-0.75, 0, 0.75].map((along) => ({
  tx: VILLAGE_STAND_SITE.tx, tz: VILLAGE_STAND_SITE.tz + along,
}));
