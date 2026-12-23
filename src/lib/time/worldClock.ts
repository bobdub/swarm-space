/**
 * worldClock — the date and time in the world, for anything that shows them.
 *
 * A pure reading of the shared pose clock (`getEarthPoseTime()`), so every
 * device shows the same date and minute without sending anything.
 *
 * Hours are the village's solar time, the same hours the villagers keep:
 * 12:00 is noon over the village and the date changes at its midnight. The
 * epoch itself falls at 11:40 in the village, so counting hours from the
 * epoch instead would show midnight with the sun overhead.
 *
 * The year is 13 months of 28 days and then Year Day, which belongs to no
 * month: 365 days. The day the epoch falls in is Year 1, Month 1, Day 1.
 * A month is as long as a lunar cycle, so within a year each phase keeps its
 * day of the month; Year Day moves the phases one day earlier every year.
 * The phase is therefore read from the Moon, never from the date.
 */
import {
  GAME_DAY_SECONDS, GAME_HOUR_SECONDS, GAME_YEAR_DAYS, LUNAR_CYCLE_DAYS, getEarthPoseAt, getEarthPoseTime,
} from '@/lib/brain/earth';
import { villageNoonSeconds } from '@/lib/brain/npc/villageSchedule';

export const MONTH_DAYS = LUNAR_CYCLE_DAYS;
export const MONTHS_PER_YEAR = Math.floor(GAME_YEAR_DAYS / MONTH_DAYS);
/** One game minute in real seconds (≈ 8.57 s). */
export const GAME_MINUTE_SECONDS = GAME_HOUR_SECONDS / 60;
const DAY_MINUTES = 24 * 60;
/** Minutes: keeps an exact boundary from rounding down into the minute before. */
const EDGE = 1e-6;

/** The months in order, first to thirteenth. What each stands for is in `docs/features/world-clock.md`. */
export const MONTH_NAMES = [
  'Felis', 'Drakon', 'Phialis', 'Corsair', 'Mortis', 'Olympis', 'Faelune',
  'Aetheris', 'Noctara', 'Solvaris', 'Lunaris', 'Eternis', 'Vesperis',
] as const;

export const MOON_PHASES = [
  'New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous',
  'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent',
] as const;
export type MoonPhaseName = (typeof MOON_PHASES)[number];

export interface WorldClock {
  year: number;
  /** 1–13, or null on Year Day. */
  month: number | null;
  /** 1–28, or null on Year Day. */
  dayOfMonth: number | null;
  /** 1–365; the last is Year Day. */
  dayOfYear: number;
  hour: number;
  minute: number;
  /** 24-hour "HH:MM". */
  time: string;
  /** Through the lunar cycle, 0 to 1: 0 new, 0.25 first quarter, 0.5 full. */
  moonAge: number;
  moonPhase: MoonPhaseName;
}

const mod = (n: number, m: number) => ((n % m) + m) % m;

/** Real seconds since the midnight that began Year 1. */
export function worldSecondsAt(seconds: number = getEarthPoseTime()): number {
  return seconds - villageNoonSeconds() + GAME_HOUR_SECONDS * 12;
}

/** Whole game minutes since the midnight that began Year 1. Changes exactly when a clock face does. */
export function worldMinuteAt(seconds: number = getEarthPoseTime()): number {
  return Math.floor(worldSecondsAt(seconds) / GAME_MINUTE_SECONDS + EDGE);
}

/** Angle of the Moon ahead of the Sun as seen from Earth, as a share of a turn. */
function moonAgeAt(seconds: number): number {
  const { center, sun, moon } = getEarthPoseAt(seconds);
  const turn = (p: readonly number[]) => Math.atan2(center[2] - p[2], p[0] - center[0]) / (Math.PI * 2);
  return mod(turn(moon) - turn(sun), 1);
}

export function getWorldClock(seconds: number = getEarthPoseTime()): WorldClock {
  const minutes = worldMinuteAt(seconds);
  const day = Math.floor(minutes / DAY_MINUTES);
  const ofDay = mod(minutes, DAY_MINUTES);
  const hour = Math.floor(ofDay / 60);
  const minute = ofDay % 60;
  const ofYear = mod(day, GAME_YEAR_DAYS);
  const yearDay = ofYear >= MONTHS_PER_YEAR * MONTH_DAYS;
  const moonAge = moonAgeAt(seconds);
  return {
    year: Math.floor(day / GAME_YEAR_DAYS) + 1,
    month: yearDay ? null : Math.floor(ofYear / MONTH_DAYS) + 1,
    dayOfMonth: yearDay ? null : (ofYear % MONTH_DAYS) + 1,
    dayOfYear: ofYear + 1,
    hour,
    minute,
    time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    moonAge,
    moonPhase: MOON_PHASES[Math.round(moonAge * MOON_PHASES.length) % MOON_PHASES.length],
  };
}

/** "28 Lunaris", or "Year Day". */
export function worldDateLabel(c: WorldClock): string {
  return c.month === null ? 'Year Day' : `${c.dayOfMonth} ${MONTH_NAMES[c.month - 1]}`;
}
