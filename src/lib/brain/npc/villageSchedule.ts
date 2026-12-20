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
 *   night      rest at home
 *   dawn       drink at a spring
 *   morning    first work (personality picks it: gather, hunt, fish,
 *              craft or grow)
 *   midday     eat at home
 *   afternoon  second work (always a food source when the first isn't)
 *   late day   drink at a spring
 *   evening    eat at home
 *   twilight   gather in the village circle, or, until the villager's
 *              home is finished, turn raw stock into a home material at
 *              a craft-yard station and then build at home
 *              (`villageCraftYard.ts`, `villageHomes.ts`)
 *   late night rest at home (inside, once the home is finished)
 *
 * Block edges are shifted by up to ±0.4 h per villager so the village
 * doesn't move in lockstep, and the first and second work swap on odd
 * days. Springs, woods and game come from the deterministic resource
 * sites (`baseResources.ts`), picked by hash rather than by local yield,
 * because yield is per-device state.
 *
 * Between blocks a villager walks in the village's tangent plane at its
 * own speed, leaving at the start of the block, on a route that bends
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
import { arrivalPoseSeconds } from './villageArrival';
import { digSpot, homePlot } from './villageHomeSlots';
import { stationWorkSpot, workshopApproach, type StationId } from './villageCraftYard';
import { HUT_BED_BACK_M, HUT_SETBACK_M } from './villageHomeShape';
import { alongPath, outsideBar, routeAround, type PathPoint } from './villagePaths';
import type { NpcDrive, PersonalitySeed } from './npcTypes';

type Place = 'home' | 'circle' | 'garden' | ResourceKind;

interface Block {
  /** Solar hour the block starts (before the per-villager shift). */
  start: number;
  /** Fixed drive, which personality work slot fills it, or an evening slot. */
  drive: NpcDrive | 'work1' | 'work2' | 'evening1' | 'evening2';
}

/** Solar hour a building evening's craft step starts. */
export const EVENING_CRAFT_H = 18;
/** Solar hour the build step starts, at home. */
export const EVENING_BUILD_H = 19.5;
/** Solar hour the late-night rest starts (end of the build step). */
export const NIGHT_REST_H = 21.5;
/** Building evenings a home takes: footing and frame, walls, roof. */
export const BUILD_EVENINGS = 3;
/**
 * Where a daytime crafter works: gathering rock at the biome's boulders,
 * clay and dirt dug beside its own home, fiber at the grass, or sawing
 * planks at the Sawpit.
 */
type DayCraft = 'stone' | 'clay' | 'fiber' | 'sawpit';
const DAY_CRAFTS: readonly DayCraft[] = ['stone', 'clay', 'fiber', 'sawpit'];
/** Station each building evening crafts at, in order: footing, walls, roof. */
const BUILD_STATIONS: readonly StationId[] = ['stonecutter', 'brickworks', 'thatcher'];
/** `siteId` prefix of a villager's own clay dig beside its home. */
export const DIG_SITE_PREFIX = 'dig:';
/** `siteId` prefix of a craft-yard station. */
export const STATION_SITE_PREFIX = 'station:';

const DAY_PLAN: readonly Block[] = [
  { start: 0, drive: 'rest' },
  { start: 5.5, drive: 'drink' },
  { start: 7, drive: 'work1' },
  { start: 10.5, drive: 'eat' },
  { start: 11.5, drive: 'work2' },
  { start: 15, drive: 'drink' },
  { start: 16.5, drive: 'eat' },
  // Twilight in the circle, or craft then build while the home is unfinished.
  { start: EVENING_CRAFT_H, drive: 'evening1' },
  { start: EVENING_BUILD_H, drive: 'evening2' },
  { start: 21.5, drive: 'rest' },
];

/** Largest per-villager shift of the block edges (solar hours). */
const MAX_SHIFT_H = 0.4;
/** Spread of the standing spots around a site (m), inside ARRIVE_RADIUS. */
const SITE_SPREAD_M = 0.8;
/** Radius of the twilight circle around the village centre (m). */
const CIRCLE_RADIUS_M = 3.5;

const FOOD_WORK: ReadonlySet<NpcDrive> = new Set(['hunt', 'fish']);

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
  /** Index of the block in the day plan. */
  block: number;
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

/**
 * First solar day the villager spends its evening building: the evening
 * of the day it arrived, or the next one if it arrived after the craft
 * step had begun.
 */
export function firstBuildDay(name: string): number {
  const { day, hour } = villagerClock(name, arrivalPoseSeconds(name));
  return hour <= EVENING_CRAFT_H ? day : day + 1;
}

/** Which building evening (0, 1, 2) `day` is for the villager, or null. */
export function buildEveningIndex(name: string, day: number): number | null {
  const k = day - firstBuildDay(name);
  return k >= 0 && k < BUILD_EVENINGS ? k : null;
}

/** Where a craft block works on `day`: a building evening's station, else a daytime craft. */
function craftWork(name: string, day: number, block: number): { station: StationId } | { day: DayCraft } {
  const k = buildEveningIndex(name, day);
  if (k !== null && DAY_PLAN[block]?.drive === 'evening1') return { station: BUILD_STATIONS[k] };
  return { day: DAY_CRAFTS[Math.floor(hash01(`${name}:${day}:${block}:craft`) * DAY_CRAFTS.length)] };
}

/** A spot the routine sends a villager to. */
interface Spot {
  tx: number;
  tz: number;
  siteId: string | null;
  /** Point the villager passes on its way in and out: its door step, or the front of the workshop. */
  via?: PathPoint;
}

function stationSpot(id: StationId, name: string): Spot {
  return {
    ...stationWorkSpot(id, name, hash01(`${name}:${id}:side`)),
    siteId: `${STATION_SITE_PREFIX}${id}`,
    via: workshopApproach(),
  };
}

/** True once the villager's home is finished at the start of `block` on `day`. */
function homeDoneAt(name: string, day: number, block: number): boolean {
  const k = day - firstBuildDay(name);
  return k >= BUILD_EVENINGS || (k === BUILD_EVENINGS - 1 && DAY_PLAN[block].start >= NIGHT_REST_H);
}

/** Where the villager rests inside its finished home: behind the hearth, reached through the door. */
export function bedSpot(name: string): { tx: number; tz: number } {
  const h = homeSpot(name);
  const r = Math.hypot(h.tx, h.tz) || 1;
  const d = HUT_SETBACK_M + HUT_BED_BACK_M;
  return { tx: h.tx + (h.tx / r) * d, tz: h.tz + (h.tz / r) * d };
}

/** The two work drives a personality leans toward, strongest first. */
export function workDrives(seed: PersonalitySeed): [NpcDrive, NpcDrive] {
  const pos = (n: number) => Math.max(0, n);
  const scored: Array<[NpcDrive, number]> = [
    ['gather', 0.5 + 0.4 * pos(seed.empathy)],
    ['hunt', 0.45 + 0.5 * pos(seed.riskTolerance)],
    ['fish', 0.45 + 0.5 * pos(seed.curiosity)],
    ['craft', 0.4 + 0.6 * pos(seed.inventiveHarmony)],
    ['grow', 0.4 + 0.5 * pos(seed.relationalWarmth)],
  ];
  // Stable order on ties: the list order above.
  const ranked = scored
    .map(([d, s], i) => ({ d, s, i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.d);
  const first = ranked[0];
  const second = FOOD_WORK.has(first)
    ? ranked[1]
    : ranked.find((d) => FOOD_WORK.has(d)) ?? 'fish';
  return [first, second];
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

function spotFor(name: string, drive: NpcDrive, day: number, block: number): Spot {
  let place: Place = placeFor(drive);
  if (drive === 'craft') {
    const work = craftWork(name, day, block);
    if ('station' in work) return stationSpot(work.station, name);
    if (work.day === 'sawpit') return stationSpot('sawpit', name);
    if (work.day === 'clay') return { ...digSpot(name), siteId: `${DIG_SITE_PREFIX}${name}` };
    place = work.day;
  }
  if (place === 'home') {
    // Meals and building are at the door; sleep is inside once there is an inside.
    if (drive === 'rest' && homeDoneAt(name, day, block)) return { ...bedSpot(name), siteId: null, via: homeSpot(name) };
    return { ...homeSpot(name), siteId: null };
  }
  if (place === 'garden') {
    // Beside the hut, to one side of the door, not inside it.
    const h = homeSpot(name);
    const r = Math.hypot(h.tx, h.tz) || 1;
    const side = hash01(`${name}:garden`) < 0.5 ? -1 : 1;
    return { tx: h.tx + (-h.tz / r) * 2.6 * side, tz: h.tz + (h.tx / r) * 2.6 * side, siteId: null };
  }
  if (place === 'circle') {
    const a = hash01(`${name}:circle`) * Math.PI * 2;
    return { tx: Math.cos(a) * CIRCLE_RADIUS_M, tz: Math.sin(a) * CIRCLE_RADIUS_M, siteId: null };
  }
  const sites = listResourceSites().filter((s) => s.kind === place);
  if (sites.length === 0) return { ...homeSpot(name), siteId: null };
  const site = sites[Math.floor(hash01(`${name}:${day}:${block}:site`) * sites.length)];
  const a = hash01(`${name}:${site.id}:stand`) * Math.PI * 2;
  return {
    ...outsideBar({ tx: site.tx + Math.cos(a) * SITE_SPREAD_M, tz: site.tz + Math.sin(a) * SITE_SPREAD_M }),
    siteId: site.id,
  };
}

function driveOf(name: string, block: Block, work: [NpcDrive, NpcDrive], day: number): NpcDrive {
  if (block.drive === 'evening1' || block.drive === 'evening2') {
    if (buildEveningIndex(name, day) === null) return 'socialise';
    return block.drive === 'evening1' ? 'craft' : 'build';
  }
  if (block.drive === 'work1' || block.drive === 'work2') {
    const swap = (day & 1) === 1;
    const first = block.drive === 'work1';
    return work[first !== swap ? 0 : 1];
  }
  return block.drive;
}

/**
 * Where `villager` is and what it is doing at epoch `seconds`, walking at
 * `speed` m/s between spots. Pure: same inputs, same answer, any device.
 */
export function villagePlan(villager: VillagerRef, seconds: number, speed: number): VillagePlan {
  const { name, seed } = villager;
  const { day, hour } = villagerClock(name, seconds);
  let block = 0;
  for (let i = DAY_PLAN.length - 1; i >= 0; i--) {
    if (hour >= DAY_PLAN[i].start) { block = i; break; }
  }
  const work = workDrives(seed);
  const drive = driveOf(name, DAY_PLAN[block], work, day);
  const to = spotFor(name, drive, day, block);

  const prevDay = block === 0 ? day - 1 : day;
  const prevBlock = block === 0 ? DAY_PLAN.length - 1 : block - 1;
  const from = spotFor(name, driveOf(name, DAY_PLAN[prevBlock], work, prevDay), prevDay, prevBlock);

  const sinceStart = ((hour - DAY_PLAN[block].start) / 24) * GAME_DAY_SECONDS;
  // Out through the last spot's door, round whatever stands between, in through the next one's.
  const points: PathPoint[] = [];
  if (from.via) points.push(from.via);
  points.push(...routeAround(from.via ?? from, to.via ?? to));
  if (to.via) points.push({ tx: to.tx, tz: to.tz });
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
  };
}

/** Test seam. */
export function _resetVillageScheduleForTest(): void {
  _noonSeconds = null;
}
