/** emberSeats — every chair, stool and bed on Ember's Brew you can sit on: those in its houses that nobody of the story sits on. */
import { siteToNormal } from '@/lib/world/structureFrame';
import { EARTH_RADIUS, earthLocalToWorld, type Vec3 } from '../earth';
import { EMBER_FOLK } from './emberFolk';
import { emberHouseSites, type FurnitureKind } from './emberHouses';

/** Top of each over its floor (m). */
const TOP_M: Partial<Record<FurnitureKind, number>> = { chair: 0.5, stool: 0.69, bed: 0.55 };
/** From the seat to the middle of the body on it (m), as on the pub's stools. */
const TORSO_M = 0.9;
export const SEAT_REACH_M = 1.5;

export interface EmberSeat { id: string; kind: 'chair' | 'stool' | 'bed'; normal: Vec3; floor: number; top: number }

let seats: readonly EmberSeat[] | null = null;
export function emberSeats(): readonly EmberSeat[] {
  if (seats) return seats;
  const taken = (house: string, x: number, z: number) => EMBER_FOLK.some(({ place: p, act }) => act === 'sit' && 'house' in p && p.house === house && Math.hypot(p.x - x, p.z - z) < 0.6);
  return seats = emberHouseSites().flatMap(({ house, frame, floor }) => house.furniture.flatMap((f, i): EmberSeat[] => {
    const top = TOP_M[f.kind];
    if (top === undefined || taken(house.id, f.x, f.z)) return [];
    const base = floor + (f.level ?? 0) * house.storeyM;
    return [{ id: `${house.id}:${i}`, kind: f.kind as EmberSeat['kind'], normal: siteToNormal(frame, f.x, -f.z), floor: base, top: base + top }];
  }));
}

/** The nearest seat in reach of somebody standing on its floor. */
export function seatNear(normal: Vec3, feet: number): EmberSeat | null {
  let best: EmberSeat | null = null, near = SEAT_REACH_M;
  for (const s of emberSeats()) {
    if (Math.abs(feet - s.floor) > 0.6) continue;
    const d = Math.hypot(normal[0] - s.normal[0], normal[1] - s.normal[1], normal[2] - s.normal[2]) * EARTH_RADIUS;
    if (d < near) { best = s; near = d; }
  }
  return best;
}

export function seatWorldPos(s: EmberSeat): [number, number, number] {
  const r = EARTH_RADIUS + s.top + TORSO_M;
  return earthLocalToWorld([s.normal[0] * r, s.normal[1] * r, s.normal[2] * r]);
}
