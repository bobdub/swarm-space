/** emberSeats — every chair, stool and bed on Ember's Brew you can sit on: those in its houses. While somebody who lives there sits or sleeps on one, it is taken. */
import { siteToNormal } from '@/lib/world/structureFrame';
import { EARTH_RADIUS, earthLocalToWorld, getEarthPoseTime, type Vec3 } from '../earth';
import { emberPeopleAt, folkSpot } from './emberLife';
import { emberHouseSites, type FurnitureKind } from './emberHouses';

/** Top of each over its floor (m). */
const TOP_M = { chair: 0.5, stool: 0.69, bed: 0.55 } satisfies Partial<Record<FurnitureKind, number>>;
/** From the seat to the middle of the body on it (m), as on the pub's stools. */
const TORSO_M = 0.9;
export const SEAT_REACH_M = 1.5;

export interface EmberSeat { id: string; kind: keyof typeof TOP_M; normal: Vec3; floor: number; top: number }

export const seatOn = (id: string, kind: EmberSeat['kind'], normal: Vec3, floor: number): EmberSeat => ({ id, kind, normal, floor, top: floor + TOP_M[kind] });

let seats: readonly EmberSeat[] | null = null;
export function emberSeats(): readonly EmberSeat[] {
  if (seats) return seats;
  return seats = emberHouseSites().flatMap(({ house, frame, floor }) => house.furniture.flatMap((f, i): EmberSeat[] => {
    if (!(f.kind in TOP_M)) return [];
    return [seatOn(`${house.id}:${i}`, f.kind as EmberSeat['kind'], siteToNormal(frame, f.x, -f.z), floor + (f.level ?? 0) * house.storeyM)];
  }));
}

export const metresApart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * EARTH_RADIUS;
/** Does somebody who lives here have it at `seconds`? */
export const isSeatTaken = (s: EmberSeat, seconds: number): boolean => emberPeopleAt(seconds).some((f) => {
  const at = folkSpot(f, seconds);
  return !at.pace && Math.abs(at.elevation - s.floor) < 1 && metresApart(at.normal, s.normal) < 0.6;
});

/** The nearest of these in reach of somebody standing on its floor. */
export function nearestSeat(list: readonly EmberSeat[], normal: Vec3, feet: number, free: (s: EmberSeat) => boolean = () => true): EmberSeat | null {
  let best: EmberSeat | null = null, near = SEAT_REACH_M;
  for (const s of list) {
    if (Math.abs(feet - s.floor) > 0.6) continue;
    const d = metresApart(normal, s.normal);
    if (d < near && free(s)) { best = s; near = d; }
  }
  return best;
}

/** The nearest free seat on the island. */
export const seatNear = (normal: Vec3, feet: number, seconds = getEarthPoseTime()): EmberSeat | null =>
  nearestSeat(emberSeats(), normal, feet, (s) => !isSeatTaken(s, seconds));

export function seatWorldPos(s: EmberSeat): [number, number, number] {
  const r = EARTH_RADIUS + s.top + TORSO_M;
  return earthLocalToWorld([s.normal[0] * r, s.normal[1] * r, s.normal[2] * r]);
}
