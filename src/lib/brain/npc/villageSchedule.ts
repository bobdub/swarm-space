/**
 * villageSchedule — where every villager is, from the shared clock alone.
 *
 * Each villager keeps a daily routine keyed to the village's own solar
 * time (sunrise, noon and dusk over the village island), and the time
 * comes from the shared epoch clock (`getEarthPoseTime()`, read from
 * `networkNow()`). Everything below is a pure function of
 * (name, personality, walking speed, epoch seconds), so two devices that
 * agree on the clock put every villager on the same spot at the same
 * moment without sending a byte.
 *
 * What it does is decided by its needs (`villageNeeds.ts`): thirst,
 * hunger and fatigue rise and fall through its solar day, and it drinks
 * at the pond when thirsty, eats at home when hungry, works (personality
 * picks the work, hunger turns it toward food), tends its garden once a day
 * (`villageGarden.ts`), strolls once a day
 * (round the whole village one day, over the home island the next), gathers in the village circle at twilight and is
 * home in bed before it is dark. Until its home is finished it owes it
 * time (`buildSteps`): turning raw stock into a home material at the
 * workshop and then building at home
 * (`villageCraftYard.ts`, `villageHomes.ts`). The founders did that over
 * three evenings; a villager born here builds straight through from its
 * birth hour, so it never has to sleep outside.
 *
 * The villager's clock is shifted by up to ±0.4 h and its metabolism is
 * its own, so the village doesn't move in lockstep. Every job is done where
 * it belongs, on every pick: drinking at the pond, fishing at the sea's edge,
 * wood at a wild tree (`villageFeatures.ts`), rock and fiber at wild boulders
 * and grass (`baseResources.ts`), hunting among the island's hens
 * (`huntingGrounds.ts`). Which one is picked by hash rather than by local
 * yield, because yield is per-device state. Some evenings it goes to the pub instead of the circle
 * (`villagePub.ts`).
 *
 * At night two founders go down to the beach and fish for sharks
 * (`nightFishing.ts`), on every pick. On Light and Base that is laid over the
 * day `villageNeeds.ts` drew up (`shownDay`), which itself stays as it was.
 *
 * That is the Light and the Base pick (Builder Panel → Options → Performance).
 * Game replaces the daily reset and
 * the pub's rota with lives that carry on (`villageLife.ts`). Every pick is a
 * pure function of the same inputs, so devices with the same pick agree;
 * devices with different picks may show a villager in different places. What
 * peers check against the ledger (`gatheredOn`) always reads the Light day.
 *
 * Between activities a villager walks in the village's tangent plane at its
 * own speed, leaving when the activity starts, on a route that bends
 * round every home, the workshop and the bar (`villagePaths.ts`). It
 * enters its own home through the door and reaches the workshop from
 * the front, so it never walks through a wall.
 */
import {
  EARTH_EPOCH_MS,
  GAME_DAY_SECONDS,
  SHARED_VILLAGE_ISLAND_ANCHOR,
  getEarthLocalSiteFrame,
  getSunDirection,
  quatRotate,
  type Vec3,
} from '@/lib/brain/earth';
import { recordPoseAt } from '@/lib/brain/recordSky';
import { getBuilderRenderMode, type BuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { listWorkSites, type ResourceKind } from '@/lib/world/baseResources';
import { hash01 } from './npcIdentity';
import { arrivalPoseSeconds, isVillageBorn } from './villageArrival';
import { LifeRoll, type LifeState } from './villageLife';
import { SHARK_NIGHTS_FROM_MS, SHARK_NIGHT_ENDS_H, beachSpot, sharkTurn } from './nightFishing';
import { featureStand, nearestFeatures, type VillageFeature } from './villageFeatures';
import { STALK_MEET_S, stalkSpot, type Stalk } from './huntingGrounds';
import { seedFromString } from './personalitySeed';
import { INITIAL_NPCS } from './seedCommunity';
import { digSpot, gardenSpot, homePlot } from './villageHomeSlots';
import { stationWorkSpot, workshopApproach, type StationId } from './villageCraftYard';
import { HUT_BED_BACK_M, HUT_SETBACK_M } from './villageHomeShape';
import { PUB_CLOSES_H, PUB_PHASES, PUB_SITE_ID, pubPhase, pubRole, pubSpot, type PubRole } from './villagePub';
import { alongPath, isClear, outsideBar, routeAround, type PathPoint } from './villagePaths';
import {
  VILLAGE_CENTRE, VILLAGE_HALF_M, VILLAGE_RANGE_M, fromVillageCentre, outwardFrom,
} from './villageSite';
import { ISLAND_WEDGES, islandSpot, strollable } from './homeIsland';
import type { NpcDrive, PersonalitySeed } from './npcTypes';
import {
  BEDTIME_H, EVENING_CRAFT_H, EVENING_BUILD_H, NEED_STEP_H, NIGHT_REST_H,
  dayNeeds, segmentAt, workDrives, type Duty, type NeedSegment, type NeedState,
} from './villageNeeds';

export { EVENING_CRAFT_H, EVENING_BUILD_H, NIGHT_REST_H, workDrives };

type Place = 'home' | 'circle' | 'garden' | VillageFeature['kind'] | ResourceKind;

/** Building evenings a founder's home takes: footing and frame, walls, roof. */
export const BUILD_EVENINGS = 3;
/** Solar hours a village-born villager crafts, then builds, for each of the three stages. */
const BORN_CRAFT_H = 0.75;
const BORN_BUILD_H = 1.25;
/**
 * Where a daytime crafter works: gathering rock at the biome's boulders,
 * clay and dirt dug beside its own home, fiber at the grass, or sawing
 * planks at the Sawpit.
 */
type DayCraft = 'stone' | 'clay' | 'fiber' | 'sawpit';
const DAY_CRAFTS: readonly DayCraft[] = ['stone', 'clay', 'fiber', 'sawpit'];
/** Station each building stage crafts at, in order: footing, walls, roof. */
const BUILD_STATIONS: readonly StationId[] = ['stonecutter', 'brickworks', 'thatcher'];
/** `siteId` prefix of a villager's own clay dig beside its home. */
export const DIG_SITE_PREFIX = 'dig:';
/** `siteId` prefix of a craft-yard station. */
export const STATION_SITE_PREFIX = 'station:';

/** Largest per-villager shift of the block edges (solar hours). */
const MAX_SHIFT_H = 0.4;
/** Spread of the standing spots around a boulder or grass tuft (m). */
const SITE_SPREAD_M = 0.8;
/** Radius of the twilight circle around the village centre (m). */
const CIRCLE_RADIUS_M = 3.5;
/** How far to the side of the hearth a villager sits to eat (m). */
const MEAL_SIDE_M = 0.9;
/** Solar hours a strolling villager gives each stop: the walk there and a look round. */
const STROLL_STOP_H = NEED_STEP_H;
/** The plot is strolled as this many squares a side, so no corner of it is left out. */
const STROLL_GRID = 4;
/** Strolls keep this far inside the fence (m). */
const STROLL_INSET_M = 1.5;
/** Solar hours a hunter gives each hen: the walk there, the wait and the catch. */
const STALK_H = NEED_STEP_H;
/** A villager fishes and cuts wood at one of this many real places nearest its home. */
const FEATURES_NEAR = 4;

export interface VillagerRef {
  /** Cross-device identity. */
  name: string;
  seed: PersonalitySeed;
}

export interface VillagePlan {
  /** What the routine has the villager doing right now. */
  drive: NpcDrive;
  /** Resource site the drive works at, or null (home, garden, circle). */
  siteId: string | null;
  /** Scheduled tangent-plane position (m from the village anchor). */
  tx: number;
  tz: number;
  /** Height over the ground there (m): on a stool, the stairs or the pub's upper floor. */
  up: number;
  /** True once the walk to this block's spot is over. */
  arrived: boolean;
  /** Solar day number (shared). */
  day: number;
  /** Index of the activity in the villager's day. */
  block: number;
  /** Thirst, hunger and fatigue when this activity started (0 sated, 1 critical). */
  needs: NeedState;
  /** Its place at the pub while `siteId` is the pub's, or null. */
  pub: { role: PubRole; phase: number } | null;
  /** Its place on the beach while it is out for sharks at night, or null. */
  sharks: number | null;
  /** 1 well, 0 worn out. Always 1 outside Game. */
  health: number;
}

// ── Solar time over the village ────────────────────────────────────────

let _noonSeconds: number | null = null;

function sunElevationAt(seconds: number, localNormal: Vec3): number {
  const pose = recordPoseAt(seconds);
  const n = quatRotate(pose.spinQuat, localNormal);
  const s = getSunDirection(pose);
  return n[0] * s[0] + n[1] * s[1] + n[2] * s[2];
}

/**
 * Epoch seconds of one solar noon over the village. The solar day is
 * exactly GAME_DAY_SECONDS by construction (`EARTH_SPIN_PERIOD`), so one
 * noon fixes them all. It is read from the clock's old, even sky
 * (`recordSky.ts`): the real Sun is up to ten game minutes early or late
 * through the year, as over the real Earth, and clocks do not follow it.
 * Found once by sampling the first game day and
 * refining around the highest sample.
 */
export function villageNoonSeconds(): number {
  if (_noonSeconds !== null) return _noonSeconds;
  const normal = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal;
  const steps = 288;
  const dt = GAME_DAY_SECONDS / steps;
  let best = 0;
  let bestE = -Infinity;
  for (let i = 0; i < steps; i++) {
    const e = sunElevationAt(i * dt, normal);
    if (e > bestE) { bestE = e; best = i * dt; }
  }
  let lo = best - dt;
  let hi = best + dt;
  for (let i = 0; i < 40; i++) {
    const a = lo + (hi - lo) / 3;
    const b = hi - (hi - lo) / 3;
    if (sunElevationAt(a, normal) < sunElevationAt(b, normal)) lo = a; else hi = b;
  }
  _noonSeconds = (lo + hi) / 2;
  return _noonSeconds;
}

/** Village solar hour in [0, 24) at epoch `seconds` (12 = noon). */
export function villageSolarHour(seconds: number): number {
  const u = (seconds - villageNoonSeconds()) / GAME_DAY_SECONDS + 0.5;
  return (u - Math.floor(u)) * 24;
}

// ── Per-villager routine ───────────────────────────────────────────────

/** Per-villager edge shift (solar hours), so the village doesn't move in lockstep. */
function shiftHours(name: string): number {
  return (hash01(`${name}:shift`) * 2 - 1) * MAX_SHIFT_H;
}

/**
 * The villager's own solar day and hour at epoch `seconds` (its block
 * edges shifted by up to ±0.4 h). Day plan hours apply directly to it.
 */
export function villagerClock(name: string, seconds: number): { day: number; hour: number } {
  const u = (seconds - villageNoonSeconds()) / GAME_DAY_SECONDS + 0.5 - shiftHours(name) / 24;
  const day = Math.floor(u);
  return { day, hour: (u - day) * 24 };
}

/** Epoch seconds at `hours` since day 0 on the villager's own clock (`villagerClock` the other way round). */
export function villagerSeconds(name: string, hours: number): number {
  return villageNoonSeconds() + ((hours + shiftHours(name)) / 24 - 0.5) * GAME_DAY_SECONDS;
}

/**
 * First solar day the villager spends its evening building: the evening
 * of the day it arrived, or the next one if it arrived after the craft
 * step had begun.
 */
export function firstBuildDay(name: string): number {
  const { day, hour } = villagerClock(name, arrivalPoseSeconds(name));
  return hour <= EVENING_CRAFT_H ? day : day + 1;
}

/** One craft or build step on a villager's own home, in its clock's hours since day 0. */
export interface BuildStep {
  from: number;
  to: number;
  drive: 'craft' | 'build';
  /** 0: footing and frame, 1: walls, 2: roof. */
  stage: number;
}

const _buildSteps = new Map<string, BuildStep[]>();

/**
 * Every step of building the villager's home, in order. A founder crafts
 * and builds one stage on each of its first three evenings. A villager
 * born here works straight through from its birth hour, day or night, so
 * the home is finished before it first lies down.
 */
export function buildSteps(name: string): readonly BuildStep[] {
  const hit = _buildSteps.get(name);
  if (hit) return hit;
  const steps: BuildStep[] = [];
  const stage = (k: number, craft: number, build: number, end: number) => {
    steps.push({ from: craft, to: build, drive: 'craft', stage: k }, { from: build, to: end, drive: 'build', stage: k });
  };
  if (isVillageBorn(name)) {
    const { day, hour } = villagerClock(name, arrivalPoseSeconds(name));
    let at = day * 24 + Math.floor(hour / NEED_STEP_H) * NEED_STEP_H;
    for (let k = 0; k < BUILD_STATIONS.length; k++) {
      stage(k, at, at + BORN_CRAFT_H, at + BORN_CRAFT_H + BORN_BUILD_H);
      at += BORN_CRAFT_H + BORN_BUILD_H;
    }
  } else {
    for (let k = 0; k < BUILD_EVENINGS; k++) {
      const midnight = (firstBuildDay(name) + k) * 24;
      stage(k, midnight + EVENING_CRAFT_H, midnight + EVENING_BUILD_H, midnight + NIGHT_REST_H);
    }
  }
  _buildSteps.set(name, steps);
  return steps;
}

/** The hours of solar `day` the villager owes its unfinished home. */
function dutiesOn(name: string, day: number): Duty[] {
  const midnight = day * 24;
  return buildSteps(name)
    .filter((s) => s.to > midnight && s.from < midnight + 24)
    .map((s) => ({ from: Math.max(0, s.from - midnight), to: Math.min(24, s.to - midnight), drive: s.drive }));
}

/** Where a craft block works: its building stage's station, else a daytime craft. */
function craftWork(name: string, seg: NeedSegment, day: number, block: number): { station: StationId } | { day: DayCraft } {
  if (seg.duty) {
    const at = day * 24 + seg.start;
    const step = buildSteps(name).find((s) => at >= s.from && at < s.to);
    if (step) return { station: BUILD_STATIONS[step.stage] };
  }
  return { day: DAY_CRAFTS[Math.floor(hash01(`${name}:${day}:${block}:craft`) * DAY_CRAFTS.length)] };
}

/** A spot the routine sends a villager to. */
interface Spot extends PathPoint {
  siteId: string | null;
  /** Points the villager passes on its way in, and back on its way out: its door step, the end of its garden bed, the front of the workshop, or through the pub. */
  path?: readonly PathPoint[];
}

function stationSpot(id: StationId, name: string): Spot {
  return {
    ...stationWorkSpot(id, name, hash01(`${name}:${id}:side`)),
    siteId: `${STATION_SITE_PREFIX}${id}`,
    path: [workshopApproach()],
  };
}

/** True once the villager's home is finished at solar hour `start` on `day`. */
function homeDoneAt(name: string, day: number, start: number): boolean {
  const steps = buildSteps(name);
  return day * 24 + start >= steps[steps.length - 1].to;
}

/** Where the villager rests inside its finished home: behind the hearth, reached through the door. */
export function bedSpot(name: string): { tx: number; tz: number } {
  const h = homeSpot(name);
  const { ux, uz } = outwardFrom(h);
  const d = HUT_SETBACK_M + HUT_BED_BACK_M;
  return { tx: h.tx + ux * d, tz: h.tz + uz * d };
}

/** Where the villager eats inside its finished home: beside the hearth, reached through the door. */
export function mealSpot(name: string): { tx: number; tz: number } {
  const h = homeSpot(name);
  const { ux, uz } = outwardFrom(h);
  const side = hash01(`${name}:table`) < 0.5 ? -1 : 1;
  return {
    tx: h.tx + ux * HUT_SETBACK_M - uz * MEAL_SIDE_M * side,
    tz: h.tz + uz * HUT_SETBACK_M + ux * MEAL_SIDE_M * side,
  };
}

function placeFor(drive: NpcDrive): Place {
  switch (drive) {
    case 'drink': return 'pond';
    case 'fish': return 'sea';
    case 'gather': return 'wood';
    case 'craft': return 'stone'; // the actual spot comes from craftWork
    case 'hunt': return 'animal';
    case 'grow': return 'garden';
    case 'socialise': return 'circle';
    default: return 'home';
  }
}

/** The villager's home spot: its door step on a fixed plot (`villageHomeSlots.ts`). */
export function homeSpot(name: string): { tx: number; tz: number } {
  const p = homePlot(name);
  return { tx: p.tx, tz: p.tz };
}

/** Every other day the stroll goes out over the island; half the village is out on any one day. */
function roamsIsland(name: string, day: number): boolean {
  return ((day + (hash01(`${name}:roam`) < 0.5 ? 0 : 1)) & 1) === 0;
}

/**
 * Stop `k` of a stroll over the home island: on round it, one wedge at a
 * time, from a wedge and in a direction of the day's own.
 */
function islandStop(name: string, day: number, block: number, k: number): Spot | null {
  const key = `${name}:${day}:${block}:island`;
  const turn = hash01(`${key}:turn`) < 0.5 ? 1 : -1;
  const wedge = Math.floor(hash01(key) * ISLAND_WEDGES) + turn * k;
  for (let i = 0; i < 16; i++) {
    const p = islandSpot(wedge, hash01(`${key}:${k}:${i}`), hash01(`${key}:${k}:${i}:x`), hash01(`${key}:${k}:${i}:z`));
    if (strollable(p) && isClear(p)) return { ...p, siteId: null };
  }
  return null;
}

/**
 * Stop `k` of a stroll round the village: another square of the plot each
 * time, and a spot in it clear of every home and the workshop.
 */
function strollSpot(name: string, day: number, block: number, k: number): Spot {
  if (roamsIsland(name, day)) {
    const out = islandStop(name, day, block, k);
    if (out) return out;
  }
  const squares = STROLL_GRID * STROLL_GRID;
  // 7 shares no factor with 16, so a long stroll repeats no square.
  const sq = (Math.floor(hash01(`${name}:${day}:${block}:stroll`) * squares) + k * 7) % squares;
  const size = ((VILLAGE_HALF_M - STROLL_INSET_M) * 2) / STROLL_GRID;
  const x0 = VILLAGE_CENTRE.tx + ((sq % STROLL_GRID) - STROLL_GRID / 2) * size;
  const z0 = VILLAGE_CENTRE.tz + (Math.floor(sq / STROLL_GRID) - STROLL_GRID / 2) * size;
  for (let i = 0; i < 16; i++) {
    const key = `${name}:${day}:${block}:${k}:${i}`;
    const p = { tx: x0 + hash01(`${key}:x`) * size, tz: z0 + hash01(`${key}:z`) * size };
    if (isClear(p)) return { ...p, siteId: null };
  }
  return { ...homeSpot(name), siteId: null };
}

interface VillagerDay {
  day: number;
  segments: NeedSegment[];
}

/** What the villager does at the pub on its rota during this activity, or null when it stays in the village. */
function outing(name: string, seg: NeedSegment, day: number): PubRole | null {
  // An evolving life says itself where it is (`seg.pub`).
  if (seg.evolved) return null;
  // Once there it drinks and eats at the pub as well: only bed or closing time takes it home.
  if (seg.duty || seg.drive === 'rest' || seg.start < PUB_PHASES[0] || seg.start >= PUB_CLOSES_H) return null;
  return homeDoneAt(name, day, seg.start) ? pubRole(name, day) : null;
}

/** The stop `hour` falls in, of a stroll, a hunt or an evening at the pub, and when it began. Other activities have one. */
function stopAt(name: string, seg: NeedSegment, day: number, hour: number): { stop: number; from: number } {
  if (seg.drive === 'explore') {
    const stop = Math.floor((hour - seg.start) / STROLL_STOP_H);
    return { stop, from: seg.start + stop * STROLL_STOP_H };
  }
  if (seg.drive === 'hunt') {
    const stop = Math.floor((hour - seg.start) / STALK_H);
    return { stop, from: seg.start + stop * STALK_H };
  }
  if (!outing(name, seg, day)) return { stop: 0, from: seg.start };
  const stop = pubPhase(hour);
  return { stop, from: Math.max(seg.start, PUB_PHASES[stop]) };
}

/** Where an activity leaves the villager: its spot, or the last stop of it. */
function endSpot(name: string, day: VillagerDay, block: number): Spot {
  const seg = day.segments[block];
  const own = seg.block ?? block;
  const end = day.segments[block + 1]?.start ?? 24;
  return spotFor(name, seg, day.day, own, stopAt(name, seg, day.day, end - NEED_STEP_H / 2).stop);
}

/** Which hen a hunter waits for on one stop of its hunt, where, and when she comes by (shared pose seconds). */
function stalkOf(name: string, seg: NeedSegment, day: number, block: number, stop: number): (Stalk & { meetAt: number }) | null {
  const meetAt = villagerSeconds(name, day * 24 + seg.start + stop * STALK_H) + STALK_MEET_S;
  const at = stalkSpot(name, day, block, stop, meetAt);
  return at && { ...at, meetAt };
}

/** The stalk `villager` is on at epoch `seconds`, or null when it isn't hunting. */
export function stalkAt(
  villager: VillagerRef, seconds: number, mode: BuilderRenderMode = getBuilderRenderMode(),
): (Stalk & { meetAt: number; key: string }) | null {
  const { name } = villager;
  const { day, hour } = villagerClock(name, seconds);
  const today = shownDay(villager, day, mode);
  const index = segmentAt(today, hour);
  const seg = today[index];
  if (seg.drive !== 'hunt') return null;
  const block = seg.block ?? index;
  const { stop } = stopAt(name, seg, day, hour);
  const at = stalkOf(name, seg, day, block, stop);
  return at && { ...at, key: `${day}:${block}:${stop}` };
}

/** The real places `name` uses for a job, nearest its home first. Kept, as they never move. */
const _places = new Map<string, VillageFeature[]>();
const PLACES_KEPT = 256;
function placesOf(name: string, kind: VillageFeature['kind']): VillageFeature[] {
  const key = `${kind}:${name}`;
  let near = _places.get(key);
  if (!near) {
    if (_places.size >= PLACES_KEPT) _places.clear();
    // The whole pond, or everyone would crowd one side of it.
    near = nearestFeatures(kind, homeSpot(name), kind === 'pond' ? undefined : FEATURES_NEAR);
    _places.set(key, near);
  }
  return near;
}

/** Its place at the pub during a stop of an activity, or null when it is not there. */
function pubPlace(name: string, seg: NeedSegment, day: number, stop: number): VillagePlan['pub'] {
  if (seg.pub) return seg.pub;
  const role = outing(name, seg, day);
  return role && stop < PUB_PHASES.length - 1 ? { role, phase: stop } : null;
}

function spotFor(name: string, seg: NeedSegment, day: number, block: number, stop: number): Spot {
  const drive = seg.drive;
  if (seg.sharks !== undefined) return beachSpot(name, seg.sharks);
  const pub = pubPlace(name, seg, day, stop);
  if (pub) return { ...pubSpot(pub.role, pub.phase), siteId: PUB_SITE_ID };
  if (drive === 'explore') return strollSpot(name, day, block, stop);
  let place: Place = placeFor(drive);
  if (drive === 'craft') {
    const work = craftWork(name, seg, day, block);
    if ('station' in work) return stationSpot(work.station, name);
    if (work.day === 'sawpit') return stationSpot('sawpit', name);
    if (work.day === 'clay') return { ...digSpot(name), siteId: `${DIG_SITE_PREFIX}${name}` };
    place = work.day;
  }
  if (place === 'home') {
    // Building is at the door; sleep and meals are inside once there is an inside.
    if (drive !== 'build' && homeDoneAt(name, day, seg.start)) {
      return { ...(drive === 'eat' ? mealSpot(name) : bedSpot(name)), siteId: null, path: [homeSpot(name)] };
    }
    return { ...homeSpot(name), siteId: null };
  }
  if (place === 'garden') {
    // Behind the home, between its wall and the vegetable bed.
    const { stand, gate } = gardenSpot(name);
    return { ...stand, siteId: null, path: [gate] };
  }
  if (place === 'circle') {
    const a = hash01(`${name}:circle`) * Math.PI * 2;
    return {
      tx: VILLAGE_CENTRE.tx + Math.cos(a) * CIRCLE_RADIUS_M,
      tz: VILLAGE_CENTRE.tz + Math.sin(a) * CIRCLE_RADIUS_M,
      siteId: null,
    };
  }
  if (place === 'animal') {
    const at = stalkOf(name, seg, day, block, stop);
    return at ? { tx: at.tx, tz: at.tz, siteId: at.siteId } : { ...homeSpot(name), siteId: null };
  }
  if (place === 'sea' || place === 'pond' || place === 'wood') {
    // One of the few nearest its home, another each time.
    const near = placesOf(name, place);
    const feature = near[Math.floor(hash01(`${name}:${day}:${block}:site`) * near.length)];
    if (feature) return { ...featureStand(feature, hash01(`${name}:${feature.id}:stand`)), siteId: feature.id };
  }
  const sites = listWorkSites()
    .filter((s) => s.kind === place && fromVillageCentre(s.tx, s.tz) <= VILLAGE_RANGE_M);
  if (sites.length === 0) return { ...homeSpot(name), siteId: null };
  const site = sites[Math.floor(hash01(`${name}:${day}:${block}:site`) * sites.length)];
  const a = hash01(`${name}:${site.id}:stand`) * Math.PI * 2;
  return {
    ...outsideBar({ tx: site.tx + Math.cos(a) * SITE_SPREAD_M, tz: site.tz + Math.sin(a) * SITE_SPREAD_M }),
    siteId: site.id,
  };
}

let _founders: LifeRoll | null = null;
const _born = new Map<string, LifeRoll>();
/** Village-born lives kept ready: more than a village holds. */
const BORN_KEPT = 64;

/** First whole solar day after the villager's home was finished. */
function settledFrom(name: string): number {
  const steps = buildSteps(name);
  return Math.ceil(steps[steps.length - 1].to / 24);
}

/** The evolving life a villager is part of: the founders share one, because they share the bar. */
function lifeOf(villager: VillagerRef): { roll: LifeRoll; index: number } {
  const index = INITIAL_NPCS.findIndex((n) => n.name === villager.name);
  if (index >= 0) {
    _founders ??= new LifeRoll(
      INITIAL_NPCS.map((n) => ({ name: n.name, seed: seedFromString(n.baseString) })),
      Math.max(...INITIAL_NPCS.map((n) => settledFrom(n.name))),
      true,
      sharkNightsFrom(),
    );
    return { roll: _founders, index };
  }
  let roll = _born.get(villager.name);
  if (!roll) {
    if (_born.size >= BORN_KEPT) _born.clear();
    roll = new LifeRoll([villager], settledFrom(villager.name), false);
    _born.set(villager.name, roll);
  }
  return { roll, index: 0 };
}

/** Solar day of the first night anybody fishes for sharks. */
function sharkNightsFrom(): number {
  return Math.ceil(((SHARK_NIGHTS_FROM_MS - EARTH_EPOCH_MS) / 1000 - villageNoonSeconds()) / GAME_DAY_SECONDS + 0.5);
}

/** How a villager's evolving life stood when solar `day` began, or null before it had a home. */
export function lifeAt(villager: VillagerRef, day: number): LifeState | null {
  const { roll, index } = lifeOf(villager);
  return day >= roll.from ? roll.day(day).states[index] : null;
}

/** The founder who offers to keep the bar on the evening of `day` in Game, or null before any could. */
export function keeperOn(day: number): string | null {
  const { roll } = lifeOf({ name: INITIAL_NPCS[0].name, seed: seedFromString(INITIAL_NPCS[0].baseString) });
  return day >= roll.from ? INITIAL_NPCS[roll.day(day).keeper].name : null;
}

/**
 * Where at the pub the villager's evening has it at epoch `seconds`, or null. On Light and Base that is
 * its rota, whether or not it has a home yet.
 */
export function pubNow(villager: VillagerRef, seconds: number, mode: BuilderRenderMode = getBuilderRenderMode()): VillagePlan['pub'] {
  const { day, hour } = villagerClock(villager.name, seconds);
  if (mode === 'game') {
    const today = villagerDay(villager, day, mode);
    const seg = today[segmentAt(today, hour)];
    if (seg.evolved) return seg.pub ?? null;
  }
  const role = pubRole(villager.name, day);
  const phase = pubPhase(hour);
  return role && phase < PUB_PHASES.length - 1 ? { role, phase } : null;
}

/** The founders together at one place of the evening in Game, by seat: 0 the counter, 1 the gaming table, 2 the arcade. */
export function pubCompany(phase: number, seconds: number): string[] {
  return INITIAL_NPCS
    .map((n) => ({ name: n.name, pub: pubNow({ name: n.name, seed: seedFromString(n.baseString) }, seconds, 'game') }))
    .flatMap(({ name, pub }) => (pub?.role.kind === 'party' && pub.phase === phase ? [{ name, seat: pub.role.seat }] : []))
    .sort((a, b) => a.seat - b.seat)
    .map((x) => x.name);
}

/** The villager's activities on solar `day`, each started by its most pressing need. */
export function villagerDay(villager: VillagerRef, day: number, mode: BuilderRenderMode = getBuilderRenderMode()): NeedSegment[] {
  if (mode === 'game') {
    const { roll, index } = lifeOf(villager);
    if (day >= roll.from) return roll.day(day).segments[index];
  }
  return dayNeeds(villager.name, villager.seed, day, dutiesOn(villager.name, day));
}

/** `name`'s place on the beach on the night of `day` on Light and Base, or null. */
function sharkNight(name: string, day: number): number | null {
  return day >= sharkNightsFrom() && homeDoneAt(name, day, EVENING_CRAFT_H) ? sharkTurn(name, day) : null;
}

/** The day as it is lived: `villagerDay`, with a night at the beach laid over the hours in bed. */
function shownDay(villager: VillagerRef, day: number, mode: BuilderRenderMode): NeedSegment[] {
  const drawn = villagerDay(villager, day, mode);
  if (drawn[0].evolved) return drawn;
  const before = sharkNight(villager.name, day - 1);
  const tonight = sharkNight(villager.name, day);
  if (before === null && tonight === null) return drawn;
  let out = drawn.map((s, block) => ({ ...s, block }));
  const beach = (start: number, sharks: number): (typeof out)[number] => {
    const under = out[segmentAt(out, start)];
    return { start, drive: 'fish', duty: false, needs: under.needs, sharks, block: under.block };
  };
  if (before !== null) {
    const home = out[segmentAt(out, SHARK_NIGHT_ENDS_H)];
    out = [beach(0, before), { ...home, start: SHARK_NIGHT_ENDS_H }, ...out.filter((s) => s.start > SHARK_NIGHT_ENDS_H)];
  }
  if (tonight !== null) out = [...out.filter((s) => s.start < BEDTIME_H), beach(BEDTIME_H, tonight)];
  return out;
}

const samePoint = (a: PathPoint, b: PathPoint) => a.tx === b.tx && a.tz === b.tz && (a.up ?? 0) === (b.up ?? 0);

/** The walk between two spots: out the way it came in, round whatever stands between, and in again. */
function walk(from: Spot, to: Spot): PathPoint[] {
  const out = from.path ?? [];
  const into = to.path ?? [];
  let shared = 0;
  while (shared < out.length && shared < into.length && samePoint(out[shared], into[shared])) shared += 1;
  // The same room: bed to table is straight across the floor, not out and back in.
  if (shared > 0 && shared === out.length && shared === into.length) return [to];
  // The last point both ways in have in common is as far out as it needs to go.
  if (shared > 0) return [...out.slice(shared - 1).reverse(), ...into.slice(shared), to];
  const outside = out[0] ?? from;
  return [...out.slice().reverse(), ...routeAround(outside, into[0] ?? to), ...into.slice(1), ...(into.length > 0 ? [to] : [])];
}

/** What a villager can bring home from a day's work. Meat from a hunt is food; clay and dirt come up together. */
export type GatheredKind = 'water' | 'wood' | 'fish' | 'meat' | 'stone' | 'fiber' | 'clay';

/**
 * What `villager` gathers on solar `day` before solar hour `until`, and for how many hours. Always from the
 * Light day, whatever this device shows: the village's stand sells by it, and every peer has to count alike.
 */
export function gatheredOn(villager: VillagerRef, day: number, until: number): Array<{ kind: GatheredKind; hours: number }> {
  const segments = villagerDay(villager, day, 'light');
  return segments.flatMap((seg, block) => {
    const hours = Math.min(until, segments[block + 1]?.start ?? 24) - seg.start;
    const kind = hours > 0 ? gatheredBy(villager.name, seg, day, block) : null;
    return kind ? [{ kind, hours }] : [];
  });
}

function gatheredBy(name: string, seg: NeedSegment, day: number, block: number): GatheredKind | null {
  switch (seg.drive) {
    case 'drink': return 'water';
    case 'gather': return 'wood';
    case 'fish': return 'fish';
    case 'hunt': return 'meat';
    case 'craft': {
      const work = craftWork(name, seg, day, block);
      return 'day' in work && work.day !== 'sawpit' ? work.day : null;
    }
    default: return null;
  }
}

/**
 * Where `villager` is and what it is doing at epoch `seconds`, walking at
 * `speed` m/s between spots. Pure: same inputs, same answer, any device.
 */
export function villagePlan(
  villager: VillagerRef, seconds: number, speed: number, mode: BuilderRenderMode = getBuilderRenderMode(),
): VillagePlan {
  const { name } = villager;
  const { day, hour } = villagerClock(name, seconds);
  const today = shownDay(villager, day, mode);
  const index = segmentAt(today, hour);
  const seg = today[index];
  const block = seg.block ?? index;
  const drive = seg.drive;
  // A stroll, a hunt and an evening out are strings of stops, each reached from the one before.
  const { stop, from: since } = stopAt(name, seg, day, hour);
  const to = spotFor(name, seg, day, block, stop);

  // Where it was before: the activity before this one, yesterday's last at midnight.
  const prevDay = index === 0 ? day - 1 : day;
  const before = index === 0 ? shownDay(villager, prevDay, mode) : today;
  const prevBlock = index === 0 ? before.length - 1 : index - 1;
  const from = since > seg.start
    ? spotFor(name, seg, day, block, stop - 1)
    : endSpot(name, { day: prevDay, segments: before }, prevBlock);

  const sinceStart = ((hour - since) / 24) * GAME_DAY_SECONDS;
  const points = walk(from, to);
  const walked = speed > 0 ? Math.max(0, sinceStart) * speed : Infinity;
  const at = alongPath(from, points, walked);
  return {
    drive,
    siteId: to.siteId,
    tx: at.tx,
    tz: at.tz,
    up: at.up,
    arrived: walked >= at.length,
    day,
    block,
    needs: seg.needs,
    pub: pubPlace(name, seg, day, stop),
    sharks: seg.sharks ?? null,
    health: seg.health ?? 1,
  };
}

/** Test seam. */
export function _resetVillageScheduleForTest(): void {
  _noonSeconds = null;
  _buildSteps.clear();
  _founders = null;
  _born.clear();
  _places.clear();
}
