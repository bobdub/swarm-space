/**
 * wildHives — where the bees' colonies (`evolution/beeLife.ts`) live out in
 * the open land, and puts their hives into the world as blocks.
 *
 * A young queen's colony takes a wild patch (`wildLand.ts`) with trees and
 * flowers and hangs its hive in one of its trees. Which colonies there are
 * follows from the shared clock and terrain. Players can fell the tree or
 * break the hive: both are shared nature events that last an hour, and for
 * that hour the colony lives in the patch's next tree. Every peer with the
 * same events sees the same hive and nothing else is sent.
 *
 * The skeps of Ember's Brew hold a colony of their own (`EMBER_HIVE_SITE`),
 * and since `EMBER_BEE_DAY` wild bees settle on that land as on any other.
 *
 * The village's own colony keeps its hive (`hiveRehome.ts`); here it only
 * gets its queen.
 */
import { EARTH_EPOCH_MS, EARTH_RADIUS, SHARED_VILLAGE_ISLAND_ANCHOR, getEarthLocalSiteFrame, getEarthPoseTime, type Vec3 } from '../earth';
import { getBuilderBlockEngine } from '../builderBlockEngine';
import {
  BeeLife, VILLAGE_SITE, beeDayAt, beeDayStart, type BeeGround, type BeePlace, type Colony,
} from '../evolution/beeLife';
import { GAME_DAY_S } from '../evolution/constants';
import { defaultEnv } from '../evolution/environment';
import { D_PHENO } from '../evolution/model';
import { hash32, u01 } from '../evolution/operators';
import { groundElevationAt } from '../groundHeight';
import { HEN_EVENT_TTL_MS, listNatureEvents, type NatureEvent } from '@/lib/world/natureEventsStore';
import { siteToNormal } from '@/lib/world/structureFrame';
import { isGroundCleared } from './clearedGround';
import { HIVE_REACH, HUSK_MS, TREE_CLEAR_MS, resolveHive } from './hiveRehome';
import { NATURE_CATALOG } from './natureCatalog';
import { getGrowthLayout } from './natureGrowth';
import { HIVE_BODY_ID, readNatureEvents } from './natureWorld';
import { isByEmberIsle } from '../emberIsle/emberIsleSite';
import { EMBER_HIVE, planNormal } from '../emberIsle/emberIslePlan';
import { EMBER_HIVE_ID, isEmberHiveDown } from '../emberIsle/emberPlants';
import {
  EMBER_HIVE_PATCH, WILD_PATCH_RADIUS_M, isWildPatchLoaded, wildPatch, wildPatchCentre, wildPatchesNear, wildPieceNormal, type WildPatch, type WildPiece,
} from './wildLand';
import { hoursSince, solarHourAt } from './wildClock';

const BIOME_TAG = 'nature.biome.v1';
/** How far (m) a swarm flies to a new home, and how far one can be blown. */
export const SWARM_RANGE_M = 160;
export const WIND_RANGE_M = 1250;
/**
 * From this day (5 January 2027, 08:37 UTC) a swarm settles only past the horizon of the hive it leaves: further than
 * `HORIZON_M`, where somebody standing at the old hive can see neither the new one nor the tree it hangs in. So that
 * it can still find land, it also flies further. Hives founded before stay where they are: never move this day once it
 * has passed. It lies some days after the release, because a page still on the release before settles swarms by the old
 * rule and would show other hives.
 */
export const HORIZON_DAY = 80;
export const HORIZON_M = 250;
export const HORIZON_SWARM_RANGE_M = 800;
export const HORIZON_WIND_RANGE_M = 1700;
/** A patch bees settle in has at least this many trees and flowers. */
const MIN_TREES = 2;
const MIN_FLOWERS = 1;
/** Swarms leave between these solar hours at their mother's hive. */
const LEAVE_FROM_H = 9.5;
const LEAVE_UNTIL_H = 14.5;
/** The swarm gathers round its young queen this long (s) before it leaves. */
export const SWARM_GATHER_S = 150;
/** Its flight (m/s), and the longest a flight may take (s). */
const SWARM_SPEED = 1.3;
const SWARM_MAX_S = 300;
/** Days replayed per call while catching up. */
const CATCH_UP_DAYS = 20;

// ── The ground bees can live on ────────────────────────────────────────

const count = (p: WildPatch, kind: string) => p.pieces.reduce((n, x) => n + (x.kind === kind ? 1 : 0), 0);

/**
 * Patches of the two natural islets that Ember's Brew has since grown up to and round, and how many flowers each had then:
 * bees could live there before that land did, and their history is worked out from it.
 */
const OLD_ISLET_FLOWERS = new Map([[12277, 1], [12445, 1], [12500, 2], [12534, 2], [12644, 3], [12733, 1], [12788, 1], [13086, 2], [13175, 1], [13209, 1], [13230, 2], [13264, 1], [13285, 1], [13319, 1]]);

/** The skeps of Ember's Brew, as a place in `beeGround`. */
export const EMBER_HIVE_SITE = -2;
/** The bees' day the skeps were settled. Only the skeps' own bees know of it, so it could lie in the past. */
export const EMBER_HIVE_DAY = 4;
/**
 * From this day (2 January 2027, 05:11 UTC) bees settle on Ember's Brew by the same rule as anywhere. What they did before
 * is history and stays as it was: never move this day once it has passed.
 */
export const EMBER_BEE_DAY = 58;

function livable(site: number, day: number): boolean {
  if (day < EMBER_BEE_DAY && isByEmberIsle(wildPatchCentre(site))) return OLD_ISLET_FLOWERS.has(site);
  const p = wildPatch(site);
  return !!p && count(p, 'tree') >= MIN_TREES && count(p, 'flower') >= MIN_FLOWERS;
}

export function siteNormal(site: number): Vec3 {
  if (site === EMBER_HIVE_SITE) return planNormal(EMBER_HIVE);
  return site === VILLAGE_SITE ? getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal : wildPatchCentre(site);
}

const places = new Map<string, BeePlace>();
const reach = new Map<string, readonly number[]>();
const q16 = (v: number) => Math.round(v * 16) / 16;

export const beeGround: BeeGround = {
  kept: { site: EMBER_HIVE_SITE, day: EMBER_HIVE_DAY },
  place(site, day = 0) {
    const key = `${site}:${day >= EMBER_BEE_DAY}`;
    let place = places.get(key);
    if (!place) {
      const warm = 1 - Math.abs(siteNormal(site)[1]);
      const patch = site < 0 ? null : wildPatch(site);
      const flowers = (day < EMBER_BEE_DAY ? OLD_ISLET_FLOWERS.get(site) : undefined) ?? (patch ? count(patch, 'flower') : 4);
      place = {
        env: { ...defaultEnv(hash32(0xbee, site)), depthM: 0, land: true, temperature: q16(0.2 + 0.6 * warm), latLight: q16(0.5 + 0.5 * warm) },
        forage: 0.85 + 0.05 * flowers,
      };
      places.set(key, place);
    }
    return place;
  },
  near(site, far, day = 0) {
    // Its bees kept to the skeps until then, or they would have changed what the others did.
    if (site === EMBER_HIVE_SITE && day < EMBER_BEE_DAY) return [];
    const key = `${site}:${far}:${day >= EMBER_BEE_DAY}`;
    let near = reach.get(key);
    if (!near) {
      near = wildPatchesNear(siteNormal(site), far ? WIND_RANGE_M : SWARM_RANGE_M).filter((i) => i !== site && livable(i, day));
      reach.set(key, near);
    }
    return near;
  },
  reach(site, far, day = 0) {
    if (day < HORIZON_DAY) return beeGround.near(site, far, day);
    const key = `${site}:${far}:horizon`;
    let past = reach.get(key);
    if (!past) {
      const from = siteNormal(site);
      // Either hive may hang at the edge of its patch, on the side toward the other.
      const inSight = new Set(wildPatchesNear(from, HORIZON_M + 2 * (WILD_PATCH_RADIUS_M + HIVE_REACH)));
      past = wildPatchesNear(from, far ? HORIZON_WIND_RANGE_M : HORIZON_SWARM_RANGE_M).filter((i) => !inSight.has(i) && livable(i, day));
      reach.set(key, past);
    }
    return past;
  },
};

let life: BeeLife | null = null;
const getLife = (): BeeLife => (life ??= new BeeLife(beeGround));

/** The colonies as last brought up to date, for reading. */
export const beeColonies = (): readonly Colony[] => life?.now.colonies ?? [];

// ── Swarms on the wing ─────────────────────────────────────────────────

export interface SwarmFlight {
  colony: Colony;
  from: Vec3;
  to: Vec3;
  /** Pose times (s) the bees gather, leave and arrive. */
  gathersAt: number;
  leavesAt: number;
  arrivesAt: number;
}

/**
 * Where a place's hive hangs when nobody has touched it. The village's moves for good, so it is
 * where the shared events put it at pose time `t`, whenever a device works it out.
 */
function hiveAt(site: number, colonyId: number, t: number): Vec3 {
  if (site === VILLAGE_SITE) {
    const layout = getGrowthLayout(SHARED_VILLAGE_ISLAND_ANCHOR);
    const { fells, hiveDowns } = readNatureEvents(SHARED_VILLAGE_ISLAND_ANCHOR);
    const at = layout && resolveHive(layout, fells, hiveDowns, EARTH_EPOCH_MS + t * 1000);
    return at ? siteToNormal(getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR), at.x, at.z) : siteNormal(site);
  }
  if (site === EMBER_HIVE_SITE) return siteNormal(site);
  const patch = wildPatch(site);
  const tree = patch && hostTrees(patch, colonyId)[0];
  if (!patch || !tree) return siteNormal(site);
  return wildPieceNormal(patch, hangOn(patch, tree));
}

/** The journey that founded a colony, always within the day it was founded; null for the village's. */
export function flightOf(c: Colony): SwarmFlight | null {
  if (c.site === VILLAGE_SITE) return null;
  const start = beeDayStart(c.founded);
  const hour = LEAVE_FROM_H + (LEAVE_UNTIL_H - LEAVE_FROM_H) * u01(hash32(c.id, 0x1ea));
  // The day turns at the village's midnight, so far from it the hour may come round late: keep it inside.
  const wait = (hoursSince(hour, solarHourAt(siteNormal(c.parentSite), start)) / 24) * GAME_DAY_S;
  const leavesAt = start + Math.min(GAME_DAY_S - SWARM_MAX_S - 60, Math.max(SWARM_GATHER_S, wait));
  const gathersAt = leavesAt - SWARM_GATHER_S;
  const from = hiveAt(c.parentSite, c.parentId, gathersAt);
  const to = hiveAt(c.site, c.id, gathersAt);
  const metres = Math.acos(Math.max(-1, Math.min(1, from[0] * to[0] + from[1] * to[1] + from[2] * to[2]))) * EARTH_RADIUS;
  return { colony: c, from, to, gathersAt, leavesAt, arrivesAt: leavesAt + Math.min(SWARM_MAX_S, metres / SWARM_SPEED) };
}

let flights: { key: string; list: Map<number, SwarmFlight> } | null = null;

/** Today's journeys by colony id. */
function todaysFlights(): ReadonlyMap<number, SwarmFlight> {
  const now = getLife().now;
  // Worked out again when news of the village's trees or hive comes in.
  const { fells, hiveDowns } = readNatureEvents(SHARED_VILLAGE_ISLAND_ANCHOR);
  const key = `${now.day}:${fells.size}:${hiveDowns.length}:${[...fells.values(), ...hiveDowns].reduce((a, b) => a + b, 0)}:${!!getGrowthLayout(SHARED_VILLAGE_ISLAND_ANCHOR)}`;
  if (flights?.key !== key) {
    const list = new Map<number, SwarmFlight>();
    for (const c of now.colonies) {
      const f = c.founded === now.day ? flightOf(c) : null;
      if (f) list.set(c.id, f);
    }
    flights = { key, list };
  }
  return flights.list;
}

/** Swarms gathering or flying at pose time `t`. */
export function swarmsAt(t: number): SwarmFlight[] {
  if (!life) return [];
  return [...todaysFlights().values()].filter((f) => t >= f.gathersAt && t < f.arrivesAt);
}

/** Height (m) a swarm flies at between two trees, and hangs at round a hive. */
const CRUISE_M = 7;
const HIVE_M = 2.3;

/** Where the heart of a swarm is at pose time `t`: Earth-local direction, metres above sea level, and the way it flies. */
export function swarmPlaceAt(f: SwarmFlight, t: number): { n: Vec3; height: number; dir: Vec3 } {
  const u = Math.max(0, Math.min(1, (t - f.leavesAt) / (f.arrivesAt - f.leavesAt)));
  const e = u * u * (3 - 2 * u);
  const v: Vec3 = [f.from[0] + (f.to[0] - f.from[0]) * e, f.from[1] + (f.to[1] - f.from[1]) * e, f.from[2] + (f.to[2] - f.from[2]) * e];
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  const n: Vec3 = [v[0] / l, v[1] / l, v[2] / l];
  // Up to cruising height over the first tenth of the way, and down over the last.
  const climb = Math.min(1, Math.min(e, 1 - e) * 10);
  const ground = Math.max(0, groundElevationAt(n));
  return {
    n, height: ground + HIVE_M + (CRUISE_M - HIVE_M) * climb * climb * (3 - 2 * climb),
    dir: [f.to[0] - f.from[0], f.to[1] - f.from[1], f.to[2] - f.from[2]],
  };
}

/** Colonies that have reached their home by pose time `t`, with where each lives. */
export function settledColonies(t: number): { colony: Colony; n: Vec3 }[] {
  if (!life) return [];
  const today = todaysFlights();
  return life.now.colonies
    .filter((c) => c.site !== VILLAGE_SITE && t >= (today.get(c.id)?.arrivesAt ?? -Infinity))
    .map((colony) => ({ colony, n: siteNormal(colony.site) }));
}

// ── Which tree of its patch a hive hangs in ────────────────────────────

/** The patch's trees in the order this colony likes them. */
export function hostTrees(patch: WildPatch, colonyId: number): WildPiece[] {
  return patch.pieces.filter((p) => p.kind === 'tree')
    .map((p, i) => ({ p, h: hash32(colonyId, i, 0x7ee) }))
    .sort((a, b) => a.h - b.h || (a.p.id < b.p.id ? -1 : 1))
    .map((e) => e.p);
}

export interface HangSpot { x: number; z: number; trunkRight: number; trunkForward: number; up: number }

/** The levellest side of the tree to hang a hive on, lifted or lowered to the height of its branch. */
export function hangOn(patch: WildPatch, tree: WildPiece): HangSpot {
  const base = groundElevationAt(wildPieceNormal(patch, tree));
  let best: HangSpot | null = null;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const dx = Math.cos(a) * HIVE_REACH;
    const dz = Math.sin(a) * HIVE_REACH;
    const up = base - groundElevationAt(wildPieceNormal(patch, { x: tree.x + dx, z: tree.z + dz }));
    if (!best || Math.abs(up) < Math.abs(best.up) - 1e-6) {
      best = { x: tree.x + dx, z: tree.z + dz, trunkRight: -dx, trunkForward: -dz, up };
    }
  }
  return best!;
}

export interface WildHive extends HangSpot {
  treeId: string;
  /** When (ms) this comb was started; undefined when it has long been built. */
  builtAt?: number;
  /** The comb the bees left for this one. */
  left?: { x: number; z: number; up: number; at: number };
}

export const wildHiveId = (colonyId: number): string => `bee-${(colonyId >>> 0).toString(16).padStart(8, '0')}`;

/**
 * Where the colony's hive hangs at `now` (ms): in the first tree it likes that
 * stands and that nobody felled, or broke its hive in, within the last hour.
 * Null when there is none. `foundedAt` (ms) is when the swarm arrived.
 */
export function resolveWildHive(
  patch: WildPatch, colonyId: number, foundedAt: number, events: readonly NatureEvent[], now: number,
): WildHive | null {
  const bodyId = `hive:${wildHiveId(colonyId)}`;
  let builtAt = foundedAt;
  let left: WildHive['left'];
  for (const tree of hostTrees(patch, colonyId)) {
    const treeId = `tree:${tree.id}`;
    const spot = hangOn(patch, tree);
    let shunnedAt = -Infinity;
    let backAt = -Infinity;
    for (const e of events) {
      const felled = e.kind === 'fell' && e.blockId === treeId;
      const broken = e.kind === 'hive-down' && e.blockId === bodyId && Math.hypot(e.x - spot.x, e.z - spot.z) < 0.5;
      if (!felled && !broken) continue;
      // A felled tree takes the hive down with it; the bees leave once it is cleared.
      const at = e.at + (felled ? TREE_CLEAR_MS : 0);
      // A hive broken before these bees came was not theirs; a tree felled before is still missing.
      if (at > now || (broken && at < foundedAt)) continue;
      const until = e.at + HEN_EVENT_TTL_MS;
      if (now < until) shunnedAt = Math.max(shunnedAt, at);
      else backAt = Math.max(backAt, until);
    }
    if (shunnedAt > -Infinity) {
      if (shunnedAt > builtAt) {
        builtAt = shunnedAt;
        left = { x: spot.x, z: spot.z, up: spot.up, at: shunnedAt };
      }
      continue;
    }
    if (isGroundCleared(wildPieceNormal(patch, tree), 'tree')) continue;
    if (backAt > builtAt) { builtAt = backAt; left = undefined; }
    return { ...spot, treeId, builtAt: Number.isFinite(builtAt) ? builtAt : undefined, left };
  }
  return null;
}

// ── Blocks ─────────────────────────────────────────────────────────────

/** What a hive block says of its queen and people (`meta`). */
function queenMeta(c: Colony, day: number, leaving?: Colony) {
  const q = c.queen;
  return {
    colonyId: c.id,
    queenId: q.id,
    speciesId: q.speciesId,
    looks: Array.from(q.looks),
    bodyMass: q.derived[D_PHENO + 5],
    /** A daughter about to leave with a swarm, and what she inherited. */
    youngQueen: leaving?.queen.id,
    youngLooks: leaving && Array.from(leaving.queen.looks),
    youngMass: leaving?.queen.derived[D_PHENO + 5],
    // A young colony is small and grows with the days.
    workers: c.site === VILLAGE_SITE ? 8 : Math.max(5, Math.min(12, Math.round(4 + (day - c.founded) + 2 * c.vigour))),
  };
}

/** Bring the hives of the wild patches in view, and every queen, in line. False while history is still being replayed. */
export function syncWildHives(now = Date.now()): boolean {
  const bees = getLife();
  const t = getEarthPoseTime();
  if (!bees.advanceTo(beeDayAt(t), CATCH_UP_DAYS)) return false;
  const engine = getBuilderBlockEngine();
  const { day, colonies } = bees.now;
  const today = todaysFlights();
  /** Young queens still in their mother's hive, waiting for the day to warm. */
  const waiting = new Map<number, Colony>();
  for (const f of today.values()) if (t < f.leavesAt) waiting.set(f.colony.parentId, f.colony);

  const want = new Set<string>();
  const put = (kind: 'hive' | 'hive_husk', id: string, anchorPeerId: string, spot: { x: number; z: number; up: number }, meta: Record<string, unknown>) => {
    const bodyId = `${kind}:${id}`;
    want.add(bodyId);
    const old = engine.getBlock(bodyId);
    if (old) {
      const same = Object.entries(meta).every(([k, v]) => k === 'looks' || k === 'youngLooks' || old.meta[k] === v);
      if (!same) engine.upgradeBlock(bodyId, { rightOffset: spot.x, forwardOffset: spot.z, upOffset: spot.up, meta });
      return;
    }
    const spec = NATURE_CATALOG.hive;
    engine.placeBlock({
      id, kind, anchorPeerId, rightOffset: spot.x, forwardOffset: spot.z, upOffset: spot.up,
      mass: kind === 'hive' ? spec.mass : 1, basin: kind === 'hive' ? spec.basin : 0.1,
      meta: { ...meta, biome: BIOME_TAG, species: kind, wild: true },
    });
  };

  const events = listNatureEvents();
  for (const c of colonies) {
    // Nothing at all is made ready for a hive whose land is not placed: nobody is near it.
    if (c.site >= 0 && !isWildPatchLoaded(c.site)) continue;
    const meta = queenMeta(c, day, waiting.get(c.id));
    if (c.site === VILLAGE_SITE) {
      const hive = engine.getBlock(HIVE_BODY_ID);
      if (hive && (hive.meta.queenId !== meta.queenId || hive.meta.youngQueen !== meta.youngQueen)) {
        engine.upgradeBlock(HIVE_BODY_ID, { meta });
      }
      continue;
    }
    if (c.site === EMBER_HIVE_SITE) {
      const home = wildPatch(EMBER_HIVE_PATCH)!;
      // Broken, it is mended and the bees are back within the hour, as a wild colony goes back to its tree.
      if (isWildPatchLoaded(EMBER_HIVE_PATCH) && !isEmberHiveDown(now)) put('hive', EMBER_HIVE_ID, home.anchorId, { x: 0, z: 0, up: 0 }, { ...meta, look: 'hive', turn: 0 });
      continue;
    }
    const flight = today.get(c.id);
    if (flight && t < flight.arrivesAt) continue;
    const patch = wildPatch(c.site)!;
    const arrived = flight ? now - (t - flight.arrivesAt) * 1000 : -Infinity;
    const at = events.filter((e) => e.anchorPeerId === patch.anchorId);
    const hive = resolveWildHive(patch, c.id, Math.round(arrived / 1000) * 1000, at, now);
    if (!hive) continue;
    const id = wildHiveId(c.id);
    const old = engine.getBlock(`hive:${id}`)?.meta.builtAt;
    // The device's clock may ease against the network's; a comb is not begun again for that.
    const builtAt = typeof old === 'number' && hive.builtAt !== undefined && Math.abs(old - hive.builtAt) < 5000 ? old : hive.builtAt;
    put('hive', id, patch.anchorId, hive, {
      ...meta, treeId: hive.treeId, trunkRight: hive.trunkRight, trunkForward: hive.trunkForward, builtAt,
    });
    if (hive.left && now - hive.left.at < HUSK_MS) {
      put('hive_husk', `${id}-husk-${hive.left.at}`, patch.anchorId, hive.left, { abandonedAt: hive.left.at, hiveId: id });
    }
  }
  for (const b of engine.listBlocks((x) => (x.kind === 'hive' || x.kind === 'hive_husk') && x.meta.wild === true)) {
    if (!want.has(b.bodyId)) engine.removeBlock(b.bodyId);
  }
  return true;
}

/** Take every wild hive out of the engine (the scene is closing). */
export function clearWildHives(): void {
  const engine = getBuilderBlockEngine();
  for (const b of engine.listBlocks((x) => (x.kind === 'hive' || x.kind === 'hive_husk') && x.meta.wild === true)) engine.removeBlock(b.bodyId);
}

export function _resetWildHivesForTest(): void {
  life = null;
  flights = null;
  places.clear();
  reach.clear();
}
