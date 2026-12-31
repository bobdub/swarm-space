/**
 * emberBoats — Cliff's ship behind the bar and the driftwood ferry on Frog's
 * river: what you stand on aboard them. Both lie still. Metres in their own
 * frame, y up from the river's bed; drawn by `components/brain/emberBoatParts.ts`
 * from these numbers.
 */
import { groundElevationAt } from '../groundHeight';
import type { DeckSurface } from '../sea/deckSupport';
import { EMBER_PROPS, EMBER_SHIP_DEPTH_M, emberIsleNormal, emberMetres, planMetres, planNormal } from './emberIslePlan';

export const SHIP = {
  /** Top of the deck, and how far the hull reaches aft and forward. */
  deck: EMBER_SHIP_DEPTH_M + 0.95, stern: -6, bow: 6.6,
  cabin: { back: -5.6, front: -2.7, half: 1.42, height: 2.15, door: 0.6 },
  /** Height of her rail over the deck. */
  rail: 0.42,
  /** The gangplank: from the deck's side to the bank towards the bar. */
  plank: { z0: 1.6, z1: 2.7, from: -1.7, to: -6.6, foot: EMBER_SHIP_DEPTH_M + 0.4 },
} as const;
export const FERRY = { deck: 1.12, halfX: 1.35, halfZ: 1.7 } as const;

/** Half the ship's width at deck height, `z` metres forward of her middle. */
export function shipHalfBeam(z: number): number {
  if (z <= 0) return 1.5 + 0.45 * (1 - (z / SHIP.stern) ** 2);
  return 1.95 * Math.max(0, 1 - (z / SHIP.bow) ** 2.4);
}

/** Height of what holds you up over the bed, or null beside it. */
export function shipTopAt(x: number, z: number): number | null {
  if (z >= SHIP.stern && z <= SHIP.bow && Math.abs(x) <= shipHalfBeam(z)) return SHIP.deck;
  const p = SHIP.plank;
  if (z < p.z0 || z > p.z1 || x > p.from || x < p.to) return null;
  return SHIP.deck + ((p.foot - SHIP.deck) * (p.from - x)) / (p.from - p.to);
}

/** Where somebody `radius` wide aboard her is stopped by the rail, or null where nothing stops them. Open at the gangplank. */
export function shipRailStop(x: number, z: number, radius: number): [number, number] | null {
  const room = radius + 0.06, beam = shipHalfBeam(z), p = SHIP.plank;
  if (z < SHIP.stern - room || z > SHIP.bow + room || Math.abs(x) > beam + room) return null;
  if (x < 0 && z >= p.z0 && z <= p.z1) return null;
  // Forward until her bow is too narrow to stand in.
  const fore = SHIP.bow * (1 - room / 1.95) ** (1 / 2.4);
  const toZ = Math.min(fore, Math.max(SHIP.stern + room, z)), half = Math.max(0, shipHalfBeam(toZ) - room);
  const toX = Math.min(half, Math.max(-half, x));
  return toX === x && toZ === z ? null : [toX, toZ];
}

export function emberBoatDecks(): DeckSurface[] {
  const tops = {
    ship: shipTopAt,
    ferry: (x: number, z: number) => (Math.abs(x) <= FERRY.halfX && Math.abs(z) <= FERRY.halfZ ? FERRY.deck : null),
  };
  return (Object.keys(tops) as (keyof typeof tops)[]).map((id) => {
    const prop = EMBER_PROPS.find((p) => p.id === id)!;
    const [px, pz] = planMetres(prop.at), bed = groundElevationAt(planNormal(prop.at));
    const [c, s] = [Math.cos(prop.turn ?? 0), Math.sin(prop.turn ?? 0)];
    return {
      id: `ember-isle:${id}`,
      elevationAt: (n) => {
        const m = emberMetres(n);
        if (!m) return null;
        const [dx, dz] = [m[0] - px, m[1] - pz];
        const top = tops[id](dx * c + dz * s, dx * s - dz * c);
        return top === null ? null : bed + top;
      },
      confine: id !== 'ship' ? undefined : (n, feet, radius) => {
        const over = feet - bed - SHIP.deck, m = emberMetres(n);
        if (!m || over < -0.3 || over > SHIP.rail) return null;
        const [dx, dz] = [m[0] - px, m[1] - pz];
        const to = shipRailStop(dx * c + dz * s, dx * s - dz * c, radius);
        return to && emberIsleNormal(px + to[0] * c + to[1] * s, pz + to[0] * s - to[1] * c);
      },
    };
  });
}
