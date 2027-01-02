/**
 * craterStool — the stool on Bob the Cat's land, beside the vent on the floor
 * of the village volcano. bobdub asked for it there (2 January 2027); it stands
 * where his cat stood in the picture he sent. You sit on it as on the seats of
 * Ember's Brew. It is a fixed spot: nothing is sent or stored.
 */
import { tangentToNormal } from '@/lib/world/landFences';
import type { Vec3 } from './earth';
import { metresApart, nearestSeat, seatOn, type EmberSeat } from './emberIsle/emberSeats';
import { groundElevationAt } from './groundHeight';

/** On the land grid (m): in the holding of blocks −52 to −51 by 217 to 218. */
export const CRATER_STOOL_AT = { tx: -126.2, tz: 544.1 } as const;
/** Nobody else's seat stands this close to it (m). */
const BY_IT_M = 5;

let stool: EmberSeat | null = null;
export function craterStool(): EmberSeat {
  if (stool) return stool;
  const normal = tangentToNormal(CRATER_STOOL_AT.tx, CRATER_STOOL_AT.tz);
  return stool = seatOn('crater-stool', 'stool', normal, groundElevationAt(normal));
}

export const isByCraterStool = (normal: Vec3): boolean => metresApart(normal, craterStool().normal) < BY_IT_M;

/** The stool, if somebody standing there can reach it. */
export const craterStoolNear = (normal: Vec3, feet: number): EmberSeat | null => nearestSeat([craterStool()], normal, feet);
