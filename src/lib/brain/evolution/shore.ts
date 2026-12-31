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
 *
 * The meadows, where rooted life grows, are found and settled the same way
 * from the first plant: the nearest grass behind the beaches. From the
 * village island's meadow it also took hold on the bed of the village pond
 * (`getPondBed`), where the same rules run under water (`env.wet`).
 *
 * Spores of the meadows' mushrooms grew by the paths of Ember's Brew
 * (`getMushroomBeds`, `spores.ts`), the only places chosen by hand: they are where the story has them.
 *
 * The newcomers (`newcomers.ts`) get places of their own, chosen after all of these.
 */
import { BEACH_TOP_M } from '../beach';
import { EMBER_MUSHROOMS, planNormal } from '../emberIsle/emberIslePlan';
import { SHARED_VILLAGE_ISLAND_ANCHOR, getEarthLocalSiteFrame, type Vec3 } from '../earth';
import { groundElevationAt } from '../groundHeight';
import { getPondCarve } from '../nature/pondCarve';
import { getVillageDockSite, travel } from '../sea/dockSite';
import { LANDING_EPOCH, MUSHROOM_BEDS_VIEW_M, NURSERY_RADIUS_M, POND_PLANTS_VIEW_M, SPREAD_M_PER_EPOCH, SPROUT_EPOCH } from './constants';
import { meadowEnvOf, pondBedEnvOf, shoreEnvOf, type Founder, type NurseryEnv } from './environment';
import { FIRST_PLANT } from './firstPlant';
import { FIRST_WALKER } from './firstWalker';
import { EARTH_LIFE } from './lifeWorld';
import { NEWCOMERS, NEWCOMER_FAST_EPOCHS } from './newcomers';
import { POND_CLEAR_M, arcM, bearing, envFor, getNurseries, nurseriesNear, tangents, type Nursery } from './nurseries';
import { POND_ENV } from './pondFishLife';
import { SPORES, SPORE_EPOCH } from './spores';

/** The whole disc stands at least this far above mean sea level (m): clear of tide and swell. */
export const SHORE_MIN_HEIGHT_M = 0.7;
/** Shores keep this far apart, and this far from the village jetty (m). */
export const SHORE_SPACING_M = 60;
export const JETTY_CLEAR_M = 35;
export const FIRST_SHORE_ID = 'shore-first';
export const FIRST_MEADOW_ID = 'meadow-first';
export const POND_BED_ID = 'pond-bed';
/** Radius (m) of the pond's bed that plants stand on: always under water. */
export const POND_BED_R = 5.1;
/** A mushroom bed's radius (m), and how the beds' ids start. */
export const MUSHROOM_BED_R = 4;
export const MUSHROOM_BED_PREFIX = 'ember-mushrooms-';
/** Meadows keep clear of The Raven and the jetty, and of the village's own ground (m). */
export const MEADOW_JETTY_CLEAR_M = 90;
export const MEADOW_VILLAGE_CLEAR_M = 85;
/** Most the ground may rise or fall across a meadow (m). */
const MEADOW_MAX_RISE_M = 5;
const MEADOW_MAX_HEIGHT_M = 20;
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

/** The disc nearest a nursery that stands wholly above `minHeightM` and that `free` accepts. */
function groundNear(sea: Nursery, minHeightM: number, free: (n: Vec3) => boolean): Pick<Nursery, 'home' | 'e1' | 'e2'> | null {
  for (let r = STEP_M; r <= SEARCH_M; r += STEP_M) {
    for (let k = 0; k < BEARINGS; k++) {
      const home = travel(sea.home, bearing(sea.e1, sea.e2, k, BEARINGS), r);
      if (groundElevationAt(home) < minHeightM || !free(home)) continue;
      const [e1, e2] = tangents(home);
      if (lowestGround(home, e1, e2) >= minHeightM) return { home, e1, e2 };
    }
  }
  return null;
}

/** The founder's own place first, then the ground nearest each other nursery as its kind spreads there. */
function settle(
  founder: Founder & { nurseryId: string }, firstId: string, prefix: string,
  envOf: (sea: NurseryEnv, f: Founder) => NurseryEnv, minHeightM: number, free: (n: Vec3, taken: readonly Nursery[]) => boolean,
): Nursery[] {
  const out: Nursery[] = [];
  const seas = getNurseries();
  const origin = seas.find((n) => n.id === founder.nurseryId);
  if (!origin) return out;
  for (const sea of [origin, ...seas.filter((n) => n !== origin)]) {
    const place = groundNear(sea, minHeightM, (n) => free(n, out));
    const first = sea === origin;
    // Without the first place nothing has come ashore anywhere.
    if (!place && first) break;
    if (!place) continue;
    const epoch = first ? founder.epoch : founder.epoch + Math.ceil(arcM(out[0].home, place.home) / SPREAD_M_PER_EPOCH);
    out.push({
      id: first ? firstId : `${prefix}-${sea.id}`,
      ...place,
      env: envOf(sea.env, { ...founder, epoch }),
      nearVillage: sea.nearVillage,
    });
  }
  return out;
}

const apart = (n: Vec3, taken: readonly Nursery[]) => taken.every((s) => arcM(s.home, n) >= SHORE_SPACING_M);

let cached: Nursery[] | null = null;
let meadows: Nursery[] | null = null;
let pondBed: Nursery | null = null;
let mushroomBeds: Nursery[] | null = null;
let newcomers: Nursery[] | null = null;

/** Every settled shore, the first walkers' own first. Deterministic and cached. */
export function getShores(): Nursery[] {
  if (cached) return cached;
  const jetty = getVillageDockSite()?.jettyStart;
  cached = settle({ ...FIRST_WALKER, epoch: LANDING_EPOCH }, FIRST_SHORE_ID, 'shore', shoreEnvOf, SHORE_MIN_HEIGHT_M,
    (n, taken) => apart(n, taken) && (!jetty || arcM(jetty, n) >= JETTY_CLEAR_M));
  return cached;
}

/** Level ground a meadow may stand on, clear of the jetty, the village and its pond. */
function meadowGround(): (n: Vec3) => boolean {
  const jetty = getVillageDockSite()?.jettyStart;
  const village = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal;
  const pond = getPondCarve().center;
  const level = (n: Vec3) => {
    const h = groundElevationAt(n);
    const [e1, e2] = tangents(n);
    return h <= MEADOW_MAX_HEIGHT_M && [0, 1, 2, 3].every((k) =>
      Math.abs(groundElevationAt(travel(n, bearing(e1, e2, k, 4), NURSERY_RADIUS_M)) - h) <= MEADOW_MAX_RISE_M / 2);
  };
  return (n) => (!jetty || arcM(jetty, n) >= MEADOW_JETTY_CLEAR_M)
    && arcM(village, n) >= MEADOW_VILLAGE_CLEAR_M && arcM(pond, n) >= POND_CLEAR_M && level(n);
}

/** Every meadow with rooted life, the first plant's own first. Deterministic and cached. */
export function getMeadows(): Nursery[] {
  if (meadows) return meadows;
  const shores = getShores();
  const free = meadowGround();
  meadows = settle({ ...FIRST_PLANT, epoch: SPROUT_EPOCH }, FIRST_MEADOW_ID, 'meadow', meadowEnvOf, BEACH_TOP_M,
    (n, taken) => apart(n, taken) && apart(n, shores) && free(n));
  return meadows;
}

/**
 * The bed of the village pond, settled by the first plant's kind from the
 * nearest meadow; null without one. Its tangents are shortened so that the
 * whole colony stands under the pond's water.
 */
export function getPondBed(): Nursery | null {
  if (pondBed) return pondBed;
  const { center: home, right, forward } = getPondCarve();
  let from: Nursery | null = null;
  for (const m of getMeadows()) if (!from || arcM(m.home, home) < arcM(from.home, home)) from = m;
  if (!from?.env.founder) return null;
  const epoch = from.env.founder.epoch + Math.ceil(arcM(from.home, home) / SPREAD_M_PER_EPOCH);
  const k = POND_BED_R / NURSERY_RADIUS_M;
  const short = (v: Vec3): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
  pondBed = {
    id: POND_BED_ID, home, e1: short(right), e2: short(forward),
    env: pondBedEnvOf(POND_ENV, { ...from.env.founder, epoch }), nearVillage: true,
  };
  return pondBed;
}

/** What a mushroom bed of Ember's Brew offers whoever settles there. */
export const mushroomGround = (n: Vec3): NurseryEnv => meadowEnvOf(envFor(n, null));

/** The mushrooms by the paths of Ember's Brew, each bed from its own spores. Its tangents are shortened, like the pond's. */
export function getMushroomBeds(): Nursery[] {
  if (mushroomBeds) return mushroomBeds;
  const from = getMeadows();
  const k = MUSHROOM_BED_R / NURSERY_RADIUS_M;
  const short = (v: Vec3): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
  mushroomBeds = EMBER_MUSHROOMS.flatMap((at, i) => {
    const { nurseryId, ...spore } = SPORES[i];
    const meadow = from.find((m) => m.id === nurseryId);
    if (!meadow) return [];
    const home = planNormal(at);
    const [e1, e2] = tangents(home);
    const epoch = SPORE_EPOCH + Math.ceil(arcM(meadow.home, home) / SPREAD_M_PER_EPOCH);
    return [{
      id: `${MUSHROOM_BED_PREFIX}${i}`, home, e1: short(e1), e2: short(e2),
      env: { ...mushroomGround(home), founder: { ...spore, epoch } }, nearVillage: false,
    }];
  });
  return mushroomBeds;
}

/** Every place of the newcomers, each clear of all others. Deterministic and cached; empty of life until its landing. */
export function getNewcomerSites(): Nursery[] {
  if (newcomers) return newcomers;
  const before = [...getShores(), ...getMeadows()];
  const jetty = getVillageDockSite()?.jettyStart;
  const meadow = meadowGround();
  const out: Nursery[] = [];
  for (const { id, rooted, salt, lander } of NEWCOMERS) {
    const world = { ...EARTH_LIFE, settlingEpoch: lander.epoch + NEWCOMER_FAST_EPOCHS };
    const envOf = rooted ? meadowEnvOf : shoreEnvOf;
    out.push(...settle(lander, `${id}-first`, id, (sea, f) => ({ ...envOf({ ...sea, seed: sea.seed ^ salt }, f), world }),
      rooted ? BEACH_TOP_M : SHORE_MIN_HEIGHT_M,
      (n, taken) => apart(n, taken) && apart(n, before) && apart(n, out)
        && (rooted ? meadow(n) : !jetty || arcM(jetty, n) >= JETTY_CLEAR_M)));
  }
  return newcomers = out;
}

/** The newcomers' places if they have been worked out already. */
export function knownNewcomerSites(): readonly Nursery[] {
  return newcomers ?? [];
}

/** The shores if they have been worked out already: finding them reads a lot of terrain. */
export function knownShores(): readonly Nursery[] {
  return cached ?? [];
}

/** The meadows if they have been worked out already. */
export function knownMeadows(): readonly Nursery[] {
  return meadows ?? [];
}

/** The first walkers' beach, or null if their nursery or a beach is missing. */
export function getFirstShore(): Nursery | null {
  return getShores().find((s) => s.id === FIRST_SHORE_ID) ?? null;
}

/** Every place with cell life within `radiusM` of `n`, nearest first. */
export function lifeSitesNear(n: Vec3, radiusM: number): Nursery[] {
  const near = [...nurseriesNear(n, radiusM), ...[...getShores(), ...getMeadows(), ...getNewcomerSites()].filter((s) => arcM(n, s.home) <= radiusM)];
  const pond = getPondBed();
  if (pond && arcM(n, pond.home) <= Math.min(radiusM, POND_PLANTS_VIEW_M)) near.push(pond);
  near.push(...getMushroomBeds().filter((b) => arcM(n, b.home) <= Math.min(radiusM, MUSHROOM_BEDS_VIEW_M)));
  return near.sort((a, b) => arcM(n, a.home) - arcM(n, b.home));
}

export function _resetShoreForTest(): void {
  cached = null;
  meadows = null;
  pondBed = null;
  mushroomBeds = null;
  newcomers = null;
}
