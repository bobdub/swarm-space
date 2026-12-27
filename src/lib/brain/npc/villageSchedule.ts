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
 * at a spring when thirsty, eats at home when hungry, works (personality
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
 * its own, so the village doesn't move in lockstep. Springs, woods and
 * game come from the deterministic resource sites (`baseResources.ts`),
 * picked by hash rather than by local yield, because yield is per-device
 * state.
 *
 * Between activities a villager walks in the village's tangent plane at its
 * own speed, leaving when the activity starts, on a route that bends
 * round every home, the workshop and the bar (`villagePaths.ts`). It
 * enters its own home through the door and reaches the workshop from
 * the front, so it never walks through a wall.
 */
import {
  GAME_DAY_SECONDS,
  SHARED_VILLAGE_ISLAND_ANCHOR,
  getEarthLocalSiteFrame,
  getEarthPoseAt,
  getSunDirection,
  quatRotate,
  type Vec3,
} from '@/lib/brain/earth';
import { listResourceSites, type ResourceKind } from '@/lib/world/baseResources';
import { hash01 } from './npcIdentity';
import { arrivalPoseSeconds, isVillageBorn } from './villageArrival';
import { digSpot, gardenSpot, homePlot } from './villageHomeSlots';
import { stationWorkSpot, workshopApproach, type StationId } from './villageCraftYard';
import { HUT_BED_BACK_M, HUT_SETBACK_M } from './villageHomeShape';
import { alongPath, isClear, outsideBar, routeAround, type PathPoint } from './villagePaths';
import {
  VILLAGE_CENTRE, VILLAGE_HALF_M, VILLAGE_RANGE_M, fromVillageCentre, outwardFrom,
} from './villageSite';
import { ISLAND_WEDGES, islandSpot, strollable } from './homeIsland';
import type { NpcDrive, PersonalitySeed } from './npcTypes';
import {
  EVENING_CRAFT_H, EVENING_BUILD_H, NEED_STEP_H, NIGHT_REST_H,
  dayNeeds, segmentAt, workDrives, type Duty, type NeedSegment, type NeedState,
} from './villageNeeds';

export { EVENING_CRAFT_H, EVENING_BUILD_H, NIGHT_REST_H, workDrives };

type Place = 'home' | 'circle' | 'garden' | ResourceKind;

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
/** Spread of the standing spots around a site (m), inside ARRIVE_RADIUS. */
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
  /** True once the walk to this block's spot is over. */
  arrived: boolean;
  /** Solar day number (shared). */
  day: number;
  /** Index of the activity in the villager's day. */
  block: number;
  /** Thirst, hunger and fatigue when this activity started (0 sated, 1 critical). */
  needs: NeedState;
}

// ── Solar time over the village ────────────────────────────────────────

let _noonSeconds: number | null = null;

function sunElevationAt(seconds: number, localNormal: Vec3): number {
  const pose = getEarthPoseAt(seconds);
  const n = quatRotate(pose.spinQuat, localNormal);
  const s = getSunDirection(pose);
  return n[0] * s[0] + n[1] * s[1] + n[2] * s[2];
}

/**
 * Epoch seconds of one solar noon over the village. The solar day is
 * exactly GAME_DAY_SECONDS by construction (`EARTH_SPIN_PERIOD`), so one
 * noon fixes them all. Found once by sampling the first game day and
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
interface Spot {
  tx: number;
  tz: number;
  siteId: string | null;
  /** Point the villager passes on its way in and out: its door step, the end of its garden bed, or the front of the workshop. */
  via?: PathPoint;
}

function stationSpot(id: StationId, name: string): Spot {
  return {
    ...stationWorkSpot(id, name, hash01(`${name}:${id}:side`)),
    siteId: `${STATION_SITE_PREFIX}${id}`,
    via: workshopApproach(),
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
    case 'drink':
    case 'fish': return 'water';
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

/** Where an activity leaves the villager: its spot, or the last stop of a stroll. */
function endSpot(name: string, day: VillagerDay, block: number): Spot {
  const seg = day.segments[block];
  if (seg.drive !== 'explore') return spotFor(name, seg, day.day, block);
  const end = day.segments[block + 1]?.start ?? 24;
  return strollSpot(name, day.day, block, Math.max(0, Math.round((end - seg.start) / STROLL_STOP_H) - 1));
}

function spotFor(name: string, seg: NeedSegment, day: number, block: number, stop = 0): Spot {
  const drive = seg.drive;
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
      return { ...(drive === 'eat' ? mealSpot(name) : bedSpot(name)), siteId: null, via: homeSpot(name) };
    }
    return { ...homeSpot(name), siteId: null };
  }
  if (place === 'garden') {
    // Behind the home, between its wall and the vegetable bed.
    const { stand, gate } = gardenSpot(name);
    return { ...stand, siteId: null, via: gate };
  }
  if (place === 'circle') {
    const a = hash01(`${name}:circle`) * Math.PI * 2;
    return {
      tx: VILLAGE_CENTRE.tx + Math.cos(a) * CIRCLE_RADIUS_M,
      tz: VILLAGE_CENTRE.tz + Math.sin(a) * CIRCLE_RADIUS_M,
      siteId: null,
    };
  }
  const sites = listResourceSites()
    .filter((s) => s.kind === place && fromVillageCentre(s.tx, s.tz) <= VILLAGE_RANGE_M);
  if (sites.length === 0) return { ...homeSpot(name), siteId: null };
  const site = sites[Math.floor(hash01(`${name}:${day}:${block}:site`) * sites.length)];
  const a = hash01(`${name}:${site.id}:stand`) * Math.PI * 2;
  return {
    ...outsideBar({ tx: site.tx + Math.cos(a) * SITE_SPREAD_M, tz: site.tz + Math.sin(a) * SITE_SPREAD_M }),
    siteId: site.id,
  };
}

/** The villager's activities on solar `day`, each started by its most pressing need. */
export function villagerDay(villager: VillagerRef, day: number): NeedSegment[] {
  return dayNeeds(villager.name, villager.seed, day, dutiesOn(villager.name, day));
}

/**
 * Where `villager` is and what it is doing at epoch `seconds`, walking at
 * `speed` m/s between spots. Pure: same inputs, same answer, any device.
 */
export function villagePlan(villager: VillagerRef, seconds: number, speed: number): VillagePlan {
  const { name } = villager;
  const { day, hour } = villagerClock(name, seconds);
  const today = villagerDay(villager, day);
  const block = segmentAt(today, hour);
  const seg = today[block];
  const drive = seg.drive;
  // A stroll is a string of stops, each reached from the one before.
  const stop = drive === 'explore' ? Math.floor((hour - seg.start) / STROLL_STOP_H) : 0;
  const to = spotFor(name, seg, day, block, stop);

  // Where it was before: the activity before this one, yesterday's last at midnight.
  const prevDay = block === 0 ? day - 1 : day;
  const before = block === 0 ? villagerDay(villager, prevDay) : today;
  const prevBlock = block === 0 ? before.length - 1 : block - 1;
  const from = stop > 0
    ? spotFor(name, seg, day, block, stop - 1)
    : endSpot(name, { day: prevDay, segments: before }, prevBlock);

  const sinceStart = ((hour - seg.start - stop * STROLL_STOP_H) / 24) * GAME_DAY_SECONDS;
  // Out through the last spot's door, round whatever stands between, in through the next one's.
  const points: PathPoint[] = [];
  const sameRoom = !!from.via && !!to.via && from.via.tx === to.via.tx && from.via.tz === to.via.tz;
  if (sameRoom) {
    // Bed to table inside its own home: straight across the floor, not out and back in.
    points.push({ tx: to.tx, tz: to.tz });
  } else {
    if (from.via) points.push(from.via);
    points.push(...routeAround(from.via ?? from, to.via ?? to));
    if (to.via) points.push({ tx: to.tx, tz: to.tz });
  }
  const walked = speed > 0 ? Math.max(0, sinceStart) * speed : Infinity;
  const at = alongPath(from, points, walked);
  return {
    drive,
    siteId: to.siteId,
    tx: at.tx,
    tz: at.tz,
    arrived: walked >= at.length,
    day,
    block,
    needs: seg.needs,
  };
}

/** Test seam. */
export function _resetVillageScheduleForTest(): void {
  _noonSeconds = null;
  _buildSteps.clear();
}
