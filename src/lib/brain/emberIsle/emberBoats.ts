/**
 * emberBoats — Cliff's ship behind the bar and the driftwood ferry on Frog's
 * river: what you stand on aboard them. Both lie still. Metres in their own
 * frame, y up from the river's bed; drawn by `components/brain/emberBoatParts.ts`
 * from these numbers.
 */
import { groundElevationAt } from '../groundHeight';
import type { DeckSurface } from '../sea/deckSupport';
import { EMBER_PROPS, EMBER_SHIP_DEPTH_M, emberMetres, planMetres, planNormal } from './emberIslePlan';

export const SHIP = {
  /** Top of the deck, and how far the hull reaches aft and forward. */
  deck: EMBER_SHIP_DEPTH_M + 0.95, stern: -6, bow: 6.6,
  cabin: { back: -5.6, front: -2.7, half: 1.42, height: 2.15, door: 0.6 },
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
    };
  });
}
