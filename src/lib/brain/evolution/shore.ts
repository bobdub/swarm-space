/**
 * The shores where walkers live. The first is the beach nearest the nursery
 * the first walker came from; from there its descendants spread along the
 * coasts, so the beach nearest every other nursery is settled some epochs
 * later. Each shore then goes its own way: same founder, different seed.
 *
 * All come from the same baked ground every peer draws, so everyone has the
 * same beaches without sending them. A shore is a site like a nursery (a
 * disc, tangents and an environment), so the same kernel, runtime and layer
 * run it; only `env.land` differs.
 */
import type { Vec3 } from '../earth';
import { groundElevationAt } from '../groundHeight';
import { getVillageDockSite, travel } from '../sea/dockSite';
import { LANDING_EPOCH, NURSERY_RADIUS_M, SPREAD_M_PER_EPOCH } from './constants';
import { shoreEnvOf } from './environment';
import { FIRST_WALKER } from './firstWalker';
import { arcM, bearing, getNurseries, nurseriesNear, tangents, type Nursery } from './nurseries';

/** The whole disc stands at least this far above mean sea level (m): clear of tide and swell. */
export const SHORE_MIN_HEIGHT_M = 0.7;
/** Shores keep this far apart, and this far from the village jetty (m). */
export const SHORE_SPACING_M = 60;
export const JETTY_CLEAR_M = 35;
export const FIRST_SHORE_ID = 'shore-first';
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

/** The dry disc nearest a nursery that `free` accepts. */
function beachNear(sea: Nursery, free: (n: Vec3) => boolean): Pick<Nursery, 'home' | 'e1' | 'e2'> | null {
  for (let r = STEP_M; r <= SEARCH_M; r += STEP_M) {
    for (let k = 0; k < BEARINGS; k++) {
      const home = travel(sea.home, bearing(sea.e1, sea.e2, k, BEARINGS), r);
      if (groundElevationAt(home) < SHORE_MIN_HEIGHT_M || !free(home)) continue;
      const [e1, e2] = tangents(home);
      if (lowestGround(home, e1, e2) >= SHORE_MIN_HEIGHT_M) return { home, e1, e2 };
    }
  }
  return null;
}

let cached: Nursery[] | null = null;

/** Every settled shore, the first walkers' own first. Deterministic and cached. */
export function getShores(): Nursery[] {
  if (cached) return cached;
  const out: Nursery[] = [];
  cached = out;
  const seas = getNurseries();
  const origin = seas.find((n) => n.id === FIRST_WALKER.nurseryId);
  if (!origin) return out;
  const jetty = getVillageDockSite()?.jettyStart;
  const free = (n: Vec3) => out.every((s) => arcM(s.home, n) >= SHORE_SPACING_M) && (!jetty || arcM(jetty, n) >= JETTY_CLEAR_M);
  for (const sea of [origin, ...seas.filter((n) => n !== origin)]) {
    const beach = beachNear(sea, free);
    const first = sea === origin;
    // Without the first beach nothing has come ashore anywhere.
    if (!beach && first) break;
    if (!beach) continue;
    const epoch = first ? LANDING_EPOCH : LANDING_EPOCH + Math.ceil(arcM(out[0].home, beach.home) / SPREAD_M_PER_EPOCH);
    out.push({
      id: first ? FIRST_SHORE_ID : `shore-${sea.id}`,
      ...beach,
      env: shoreEnvOf(sea.env, { ...FIRST_WALKER, epoch }),
      nearVillage: sea.nearVillage,
    });
  }
  return out;
}

/** The shores if they have been worked out already: finding them reads a lot of terrain. */
export function knownShores(): readonly Nursery[] {
  return cached ?? [];
}

/** The first walkers' beach, or null if their nursery or a beach is missing. */
export function getFirstShore(): Nursery | null {
  return getShores().find((s) => s.id === FIRST_SHORE_ID) ?? null;
}

/** Every place with cell life within `radiusM` of `n`, nearest first. */
export function lifeSitesNear(n: Vec3, radiusM: number): Nursery[] {
  const near = [...nurseriesNear(n, radiusM), ...getShores().filter((s) => arcM(n, s.home) <= radiusM)];
  return near.sort((a, b) => arcM(n, a.home) - arcM(n, b.home));
}

export function _resetShoreForTest(): void {
  cached = null;
}
