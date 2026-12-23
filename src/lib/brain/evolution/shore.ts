/**
 * The shore where life first walked out of the sea: the beach nearest the
 * nursery the first walker came from. Found from the same baked ground
 * every peer draws, so everyone has the same beach without sending it.
 *
 * It is a site like a nursery (a disc, tangents and an environment), so the
 * same kernel, runtime and layer run it; only `env.land` differs.
 */
import type { Vec3 } from '../earth';
import { groundElevationAt } from '../groundHeight';
import { travel } from '../sea/dockSite';
import { NURSERY_RADIUS_M } from './constants';
import { shoreEnvOf } from './environment';
import { FIRST_WALKER } from './firstWalker';
import { getNurseries, nurseriesNear, arcM, bearing, tangents, type Nursery } from './nurseries';

/** The whole disc stands at least this far above mean sea level (m): clear of tide and swell. */
export const SHORE_MIN_HEIGHT_M = 0.7;
const SEARCH_M = 1500;
const STEP_M = 5;
const BEARINGS = 144;

/** Lowest ground (m) over a disc a little wider than the colony's. */
export function lowestGround(n: Vec3, e1: Vec3, e2: Vec3): number {
  let low = groundElevationAt(n);
  for (let ring = 1; ring <= 2; ring++) {
    for (let k = 0; k < 16; k++) {
      const h = groundElevationAt(travel(n, bearing(e1, e2, k, 16), (NURSERY_RADIUS_M * 1.05 * ring) / 2));
      if (h < low) low = h;
    }
  }
  return low;
}

let cached: Nursery | null | undefined;

/** The first walkers' beach, or null if their nursery or a beach is missing. */
export function getFirstShore(): Nursery | null {
  if (cached !== undefined) return cached;
  cached = null;
  const sea = getNurseries().find((n) => n.id === FIRST_WALKER.nurseryId);
  if (!sea) return cached;
  for (let r = STEP_M; r <= SEARCH_M; r += STEP_M) {
    for (let k = 0; k < BEARINGS; k++) {
      const home = travel(sea.home, bearing(sea.e1, sea.e2, k, BEARINGS), r);
      if (groundElevationAt(home) < SHORE_MIN_HEIGHT_M) continue;
      const [e1, e2] = tangents(home);
      if (lowestGround(home, e1, e2) < SHORE_MIN_HEIGHT_M) continue;
      cached = { id: 'shore-first', home, e1, e2, env: shoreEnvOf(sea.env, FIRST_WALKER), nearVillage: false };
      return cached;
    }
  }
  return cached;
}

/** Every place with cell life within `radiusM` of `n`, nearest first. */
export function lifeSitesNear(n: Vec3, radiusM: number): Nursery[] {
  const near = nurseriesNear(n, radiusM);
  const shore = getFirstShore();
  if (!shore || arcM(n, shore.home) > radiusM) return near;
  return [...near, shore].sort((a, b) => arcM(n, a.home) - arcM(n, b.home));
}

export function _resetShoreForTest(): void {
  cached = undefined;
}
