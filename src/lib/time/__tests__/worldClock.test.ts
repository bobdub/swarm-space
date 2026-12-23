import { afterEach, describe, expect, it } from 'vitest';
import {
  EARTH_EPOCH_MS, GAME_DAY_SECONDS, GAME_HOUR_SECONDS, GAME_YEAR_DAYS, LUNAR_CYCLE_DAYS,
  getEarthPoseAt, getMoonIllumination, setEarthPoseTime,
} from '@/lib/brain/earth';
import { villageNoonSeconds, villageSolarHour } from '@/lib/brain/npc/villageSchedule';
import { GAME_MINUTE_SECONDS, MONTHS_PER_YEAR, MONTH_DAYS, MONTH_NAMES, getWorldClock, worldDateLabel, worldMinuteAt } from '../worldClock';

/** Epoch seconds of `hour` on day `day` (0 = Year 1, Month 1, Day 1). */
const at = (day: number, hour = 0) => villageNoonSeconds() + day * GAME_DAY_SECONDS + (hour - 12) * GAME_HOUR_SECONDS;
const date = (s: number) => {
  const c = getWorldClock(s);
  return [c.year, c.month, c.dayOfMonth, c.dayOfYear, c.time];
};

afterEach(() => setEarthPoseTime(null));

describe('the world clock', () => {
  it('starts on the first day of Year 1, late morning in the village', () => {
    expect(date(0)).toEqual([1, 1, 1, 1, '11:40']);
  });

  it('keeps the same hours as the sun and the villagers', () => {
    expect(getWorldClock(at(40, 12)).time).toBe('12:00');
    for (let i = 0; i < 200; i++) {
      const s = i * 54_321.7;
      const c = getWorldClock(s);
      expect(Math.abs(c.hour + c.minute / 60 - villageSolarHour(s))).toBeLessThan(1 / 60 + 1e-6);
    }
  });

  it('wraps from 23:59 to 00:00 and turns the date with it', () => {
    expect(date(at(4, 24) - 0.01)).toEqual([1, 1, 5, 5, '23:59']);
    expect(date(at(5))).toEqual([1, 1, 6, 6, '00:00']);
  });

  it('starts every day at exactly 00:00 for thirty years', () => {
    for (let d = 0; d < 30 * GAME_YEAR_DAYS; d++) {
      const c = getWorldClock(at(d));
      expect([c.time, (c.year - 1) * GAME_YEAR_DAYS + c.dayOfYear]).toEqual(['00:00', d + 1]);
    }
  });

  it('counts thirteen months of twenty-eight days, then Year Day, then the new year', () => {
    expect(MONTHS_PER_YEAR * MONTH_DAYS + 1).toBe(GAME_YEAR_DAYS);
    expect(date(at(27))).toEqual([1, 1, 28, 28, '00:00']);
    expect(date(at(28))).toEqual([1, 2, 1, 29, '00:00']);
    expect(date(at(363))).toEqual([1, 13, 28, 364, '00:00']);
    expect(date(at(364))).toEqual([1, null, null, 365, '00:00']);
    expect(worldDateLabel(getWorldClock(at(364)))).toBe('Year Day');
    expect(date(at(365) - 0.01)).toEqual([1, null, null, 365, '23:59']);
    expect(date(at(365))).toEqual([2, 1, 1, 1, '00:00']);
  });

  it('names each month, from Felis to Vesperis', () => {
    expect(new Set(MONTH_NAMES).size).toBe(MONTHS_PER_YEAR);
    MONTH_NAMES.forEach((name, m) => {
      expect(worldDateLabel(getWorldClock(at(m * MONTH_DAYS)))).toBe(`1 ${name}`);
      expect(worldDateLabel(getWorldClock(at(m * MONTH_DAYS + 27, 23)))).toBe(`28 ${name}`);
    });
    expect(worldDateLabel(getWorldClock(at(0)))).toBe('1 Felis');
    expect(worldDateLabel(getWorldClock(at(363)))).toBe('28 Vesperis');
  });

  it('moves on one minute every game minute', () => {
    const n = worldMinuteAt(at(100, 6));
    expect(worldMinuteAt(at(100, 6) + GAME_MINUTE_SECONDS - 0.01)).toBe(n);
    expect(worldMinuteAt(at(100, 6) + GAME_MINUTE_SECONDS)).toBe(n + 1);
  });

  it('stays readable before the epoch, on a device whose clock is wrong', () => {
    expect(date(at(-1, 6))).toEqual([0, null, null, 365, '06:00']);
  });

  it('reads the shared clock when given no time', () => {
    setEarthPoseTime(at(500, 15.5));
    expect(date(at(500, 15.5))).toEqual([2, 5, 24, 136, '15:30']);
    expect(getWorldClock()).toEqual(getWorldClock(at(500, 15.5)));
    // A real moment, for checking against another device.
    expect(date((Date.UTC(2026, 11, 23, 18) - EARTH_EPOCH_MS) / 1000)).toEqual([7, 11, 28, 308, '17:40']);
  });
});

describe('the moon on the calendar', () => {
  it('names the phase the Moon in the sky is showing', () => {
    for (let d = 0; d < 400; d++) {
      const s = at(d);
      const lit = getMoonIllumination(getEarthPoseAt(s));
      const { moonAge, moonPhase } = getWorldClock(s);
      // The Moon's path is tilted against the Sun's, so a phase is never quite full or quite dark.
      expect(Math.abs(lit - (1 - Math.cos(moonAge * 2 * Math.PI)) / 2)).toBeLessThan(0.09);
      if (moonPhase === 'Full Moon') expect(lit).toBeGreaterThan(0.85);
      if (moonPhase === 'New Moon') expect(lit).toBeLessThan(0.15);
      if (moonPhase.startsWith('Waxing')) expect(getMoonIllumination(getEarthPoseAt(s + GAME_DAY_SECONDS / 4))).toBeGreaterThan(lit);
      if (moonPhase.startsWith('Waning')) expect(getMoonIllumination(getEarthPoseAt(s + GAME_DAY_SECONDS / 4))).toBeLessThan(lit);
    }
  });

  it('keeps each phase on its day of the month within a year, and one day earlier the next', () => {
    const age = (d: number) => getWorldClock(at(d)).moonAge;
    const gap = (a: number, b: number) => Math.abs(((a - b + 1.5) % 1) - 0.5);
    for (let m = 1; m < MONTHS_PER_YEAR; m++) expect(gap(age(m * MONTH_DAYS), age(0))).toBeLessThan(0.01);
    expect(gap(age(GAME_YEAR_DAYS - 1), age(0))).toBeLessThan(0.01);
    expect(gap(age(GAME_YEAR_DAYS), age(1))).toBeLessThan(0.01);
    expect(MONTH_DAYS).toBe(LUNAR_CYCLE_DAYS);
  });
});
