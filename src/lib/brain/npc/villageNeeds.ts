/**
 * villageNeeds — what a villager needs, and so what it does, from the
 * shared clock alone.
 *
 * Each villager carries three needs in [0, 1]: thirst, hunger and
 * fatigue. They are stepped through the villager's solar day in the
 * UQRC update form
 *
 *   u(t+1) = u(t) + 𝒪(u(t)) + 𝒟 u(t) + forcing
 *
 * where the drift 𝒟 is metabolism (faster while working, slower asleep,
 * scaled per villager), 𝒪 holds the smoothing ν·Δu that couples the
 * three needs (a parched villager tires sooner) and the relief the
 * current activity brings (water at a spring, a meal at home, sleep),
 * and the forcing is the sun: darkness presses toward sleep, twilight
 * toward the village circle, daylight toward work.
 *
 * After every step the villager does whatever its needs make most
 * worthwhile (personality weighs the work), and stays with it until the
 * need is met. So nobody eats because it is "meal time": each one drinks
 * when thirsty, eats when hungry, sleeps when tired and dark, and works
 * for food when its stores of energy run low.
 *
 * This is a pure function of (name, personality, solar day). It does NOT
 * read the live field engine: that field differs on every device, and
 * villagers must stand on the same spot for everyone. The day starts
 * from a fixed sleeping state at the villager's midnight, so any day can
 * be worked out without the days before it. The Game pick carries the state
 * on from day to day instead (`villageLife.ts`), with these same rates.
 */
import { hash01 } from './npcIdentity';
import type { NpcDrive, PersonalitySeed } from './npcTypes';
import type { PubRole } from './villagePub';

/** Solar hours per step. */
export const NEED_STEP_H = 0.25;
const STEPS = Math.round(24 / NEED_STEP_H);

/** Solar hour a building evening's craft step starts. */
export const EVENING_CRAFT_H = 18;
/** Solar hour the build step starts, at home. */
export const EVENING_BUILD_H = 19.5;
/** Solar hour the late-night rest starts (end of the build step). */
export const NIGHT_REST_H = 21.5;
/**
 * Solar hour the village turns in: early enough before NIGHT_REST_H that
 * the longest walk home is over, and everyone is in bed, by full dark.
 */
export const BEDTIME_H = 21.25;
/** After this solar hour nobody sets off for a spring; it can wait for morning. */
export const LAST_OUTING_H = 20.5;
/** Solar hour the sun is up enough to wake by. */
export const DAWN_H = 5.5;

export interface NeedState {
  /** 0 = sated, 1 = critical. */
  thirst: number;
  hunger: number;
  fatigue: number;
}

export interface NeedSegment {
  /** Solar hour (villager clock) the activity starts. */
  start: number;
  drive: NpcDrive;
  /** True for a craft or build step on the villager's own unfinished home. */
  duty: boolean;
  /** Needs when the activity started. */
  needs: NeedState;
  /** From an evolving life (`villageLife.ts`): `pub` alone then says whether it is at the pub. */
  evolved?: true;
  /** Its place at the pub, for an evolving life. */
  pub?: { role: PubRole; phase: number };
  /** Out for sharks: its place on the beach (`nightFishing.ts`). */
  sharks?: number;
  /** Where it stands in the day the routine drew up, when nights out have moved it along the list. */
  block?: number;
  /** Health when the activity started, for an evolving life. */
  health?: number;
}

/** A stretch of the day (solar hours) owed to the villager's own unfinished home. */
export interface Duty {
  from: number;
  to: number;
  drive: 'craft' | 'build';
}

// Drift per solar hour, for a villager of average metabolism.
const THIRST_RATE = 0.075;
const HUNGER_RATE = 0.055;
const FATIGUE_AWAKE = 0.022;
const FATIGUE_WORK = 0.038;
const WORK_THIRST = 1.6;
const WORK_HUNGER = 1.4;
const SLEEP_THIRST = 0.4;
const SLEEP_HUNGER = 0.5;
// Relief per solar hour once the villager has reached the spot.
const DRINK_RELIEF = 1.6;
const EAT_RELIEF = 1.1;
const REST_RELIEF = 0.16;
const SOCIAL_RELIEF = 0.02;
/** ν of the smoothing term: each need drifts toward the mean of the three. */
const NU = 0.02;

/** A need counts as met below this. */
const SATED = 0.08;
/** A need above this interrupts work in progress. */
const URGENT = 0.62;
/** Hunger above this sends a worker after food rather than its favourite work. */
const HUNGRY_FOR_WORK = 0.3;
/** Shortest and longest stretch of one piece of work (steps). */
const WORK_MIN_STEPS = Math.round(1.5 / NEED_STEP_H);
const WORK_MAX_STEPS = Math.round(3 / NEED_STEP_H);

/** Longest stretch of gardening: 1 to 2 solar hours, time to pick, replant and tend one bed. */
const gardenMaxSteps = (name: string, day: number) =>
  Math.round((1 + hash01(`${name}:${day}:gardening`)) / NEED_STEP_H);

export const FOOD_WORK: ReadonlySet<NpcDrive> = new Set(['hunt', 'fish']);
/** Daytime pursuits: work, and strolling, which tires a villager as much. */
export const WORK: ReadonlySet<NpcDrive> = new Set(['gather', 'hunt', 'fish', 'craft', 'grow', 'build', 'explore']);

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const pos = (n: number) => Math.max(0, n);

/** The two work drives a personality leans toward, strongest first; one always brings food. */
export function workDrives(seed: PersonalitySeed): [NpcDrive, NpcDrive] {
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

/** How fast this villager burns through water and food (0.85 – 1.15). */
export function metabolism(name: string): number {
  return 0.85 + 0.3 * hash01(`${name}:metabolism`);
}

/** Solar hour this villager wakes: early birds at dawn, late risers up to an hour after. */
export function wakeHour(name: string): number {
  return DAWN_H + hash01(`${name}:riser`);
}
const isTwilight = (hour: number) => hour >= EVENING_CRAFT_H && hour < BEDTIME_H;

/** One step of the needs under `drive`; `settled` is false on the step spent walking there. */
export function stepNeeds(u: NeedState, drive: NpcDrive, settled: boolean, m: number): NeedState {
  const dt = NEED_STEP_H;
  const working = WORK.has(drive);
  const asleep = drive === 'rest';
  // 𝒟 u: metabolism.
  let thirst = u.thirst + THIRST_RATE * m * (working ? WORK_THIRST : asleep ? SLEEP_THIRST : 1) * dt;
  let hunger = u.hunger + HUNGER_RATE * m * (working ? WORK_HUNGER : asleep ? SLEEP_HUNGER : 1) * dt;
  let fatigue = u.fatigue + (asleep ? 0 : working ? FATIGUE_WORK : FATIGUE_AWAKE) * dt;
  // ν Δu: the three needs pull on one another.
  const mean = (u.thirst + u.hunger + u.fatigue) / 3;
  thirst += NU * (mean - u.thirst) * dt;
  hunger += NU * (mean - u.hunger) * dt;
  fatigue += NU * (mean - u.fatigue) * dt;
  // Relief, once there.
  if (settled) {
    if (drive === 'drink') thirst -= DRINK_RELIEF * dt;
    if (drive === 'eat') hunger -= EAT_RELIEF * dt;
    if (drive === 'socialise') fatigue -= SOCIAL_RELIEF * dt;
  }
  if (asleep) fatigue -= REST_RELIEF * dt;
  return { thirst: clamp01(thirst), hunger: clamp01(hunger), fatigue: clamp01(fatigue) };
}

interface Choice { drive: NpcDrive; duty: boolean }

const _cache = new Map<string, NeedSegment[]>();
const CACHE_MAX = 512;

/**
 * The villager's solar day as a list of activities, each started by the
 * need that had become most pressing. `duties` are the hours it owes its
 * unfinished home, on whole steps; they come before every need.
 */
export function dayNeeds(name: string, seed: PersonalitySeed, day: number, duties: readonly Duty[]): NeedSegment[] {
  const key = `${name}|${day}|${duties.map((d) => `${d.drive}${d.from}-${d.to}`).join()}`;
  const hit = _cache.get(key);
  if (hit) return hit;

  const m = metabolism(name);
  const [fav, other] = workDrives(seed);
  const foodWork = FOOD_WORK.has(fav) ? fav : other;
  const workPull = 0.44 + 0.08 * hash01(`${name}:diligence`);
  const wake = wakeHour(name);
  const isDark = (hour: number) => hour >= BEDTIME_H || hour < wake;
  const socialPull = 0.5 + 0.3 * pos(seed.relationalWarmth);

  let u: NeedState = {
    thirst: 0.14 + 0.22 * hash01(`${name}:${day}:thirst`),
    hunger: 0.14 + 0.22 * hash01(`${name}:${day}:hunger`),
    fatigue: 0.5,
  };
  const segments: NeedSegment[] = [];
  const owed = duties.map((d) => ({ ...d, choice: { drive: d.drive, duty: true } as Choice }));
  let current: Choice = { drive: 'rest', duty: false };
  let held = 0;      // steps spent on the current activity
  let workBouts = 0; // pieces of work started today
  let strolled = false; // has had its stroll today

  // An unfinished home comes first; its garden is laid once it stands.
  let tended = duties.length > 0;
  const gardenSteps = gardenMaxSteps(name, day);
  const gardenTurn = hash01(`${name}:gardener`) < 0.5 ? 0 : 1;

  const pickWork = (): NpcDrive => {
    // Once a day, its own garden (`villageGarden.ts`): some see to it first thing, some after their first job.
    if (!tended && workBouts >= gardenTurn) { tended = true; return 'grow'; }
    workBouts += 1;
    // Hungry: go after food. Otherwise the favourite, taking turns with the other.
    if (u.hunger >= HUNGRY_FOR_WORK) return foodWork;
    // Fed, with some work behind it: once a day, a stroll (`villageSchedule.ts` says where).
    if (workBouts > 1 && !strolled) { strolled = true; workBouts -= 1; return 'explore'; }
    return ((workBouts + day) & 1) === 1 ? fav : other;
  };

  const choose = (hour: number): Choice => {
    const duty = owed.find((d) => hour >= d.from && hour < d.to);
    if (duty) return duty.choice;
    const dark = isDark(hour);
    // Too late to set off for a spring: it would still be out at bedtime.
    const drink = dark || hour > LAST_OUTING_H ? 0 : u.thirst * 1.2;
    const eat = u.hunger * 1.15;
    const rest = u.fatigue * 0.95 + (dark ? 1 : 0);
    const social = isTwilight(hour) ? socialPull : 0;
    const work = !dark && !isTwilight(hour) ? workPull : 0;

    // Stay with what is being done until the need behind it is met.
    const c = current.drive;
    if (!current.duty) {
      if (c === 'drink' && u.thirst > SATED && !dark) return current;
      if (c === 'eat' && u.hunger > SATED) return current;
      if (c === 'rest' && (dark || u.fatigue > 0.3) && drink < rest && eat < rest) return current;
      if (WORK.has(c) && work > 0 && held < (c === 'grow' ? gardenSteps : WORK_MAX_STEPS)
        && (held < WORK_MIN_STEPS || (drink < work && eat < work))
        && u.thirst < URGENT && u.hunger < URGENT) return current;
      if (c === 'socialise' && social > 0 && drink < social + 0.15 && eat < social + 0.15) return current;
    }

    let best: NpcDrive = 'rest';
    let bestScore = rest;
    if (drink > bestScore) { best = 'drink'; bestScore = drink; }
    if (eat > bestScore) { best = 'eat'; bestScore = eat; }
    if (social > bestScore) { best = 'socialise'; bestScore = social; }
    if (work > bestScore) return { drive: pickWork(), duty: false };
    return { drive: best, duty: false };
  };

  for (let i = 0; i < STEPS; i++) {
    const hour = i * NEED_STEP_H;
    const next = choose(hour);
    const fresh = segments.length === 0 || next !== current;
    if (fresh) {
      segments.push({ start: hour, drive: next.drive, duty: next.duty, needs: { ...u } });
      held = 0;
    }
    current = next;
    // The first step of an activity is the walk there; sleep counts from the start.
    u = stepNeeds(u, current.drive, held > 0, m);
    held += 1;
  }

  if (_cache.size >= CACHE_MAX) _cache.clear();
  _cache.set(key, segments);
  return segments;
}

/** Index of the activity under way at `hour`. */
export function segmentAt(segments: NeedSegment[], hour: number): number {
  for (let i = segments.length - 1; i >= 0; i--) if (hour >= segments[i].start) return i;
  return 0;
}

/** Test seam. */
export function _resetVillageNeedsForTest(): void {
  _cache.clear();
}
