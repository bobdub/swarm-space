/**
 * What already happened stays as it was. Hives, flocks, sharks and evolved
 * life are worked out from the first day on, on every device, and saved
 * buildings are written against the clock's old sky. None of that may change
 * with the sky overhead. The fingerprints are from before gravity moved it.
 */
import { describe, expect, it } from 'vitest';
import { getHens, henPoseAt } from '../land/chickens';
import { settledColonies } from '../nature/wildHives';
import { solarHourAt } from '../nature/wildClock';
import { getNurseries } from '../evolution/nurseries';
import { getAllPlanetLife } from '../evolution/planetSites';
import { villageNoonSeconds } from '../npc/villageSchedule';
import { getSeaLife, seaPoseAt } from '../sea/seaLife';

const print = (x: unknown): string => {
  let h = 2166136261;
  const s = JSON.stringify(x, (_k, v) => (typeof v === 'number' ? Number(v.toPrecision(9)) : v));
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return `${h.toString(16)}:${s.length}`;
};
const TIMES = [1e6, 2.5e7, 3.15e7];

describe('what already happened', () => {
  it('keeps the noon that village hours count from', () => {
    expect(villageNoonSeconds()).toBeCloseTo(167.2513783, 5);
    expect(print(TIMES.map((t) => solarHourAt([0.6, 0, 0.8], t)))).toMatchInlineSnapshot(`"92bc070d:34"`);
  });
  it('keeps every flock, hive and shark where it was', () => {
    expect(print(TIMES.map((t) => getHens().map((h) => henPoseAt(h, t))))).toMatchInlineSnapshot(`"678f2d97:99222"`);
    expect(print(settledColonies(3.15e7))).toMatchInlineSnapshot(`"741638a5:2"`);
    expect(print(TIMES.map((t) => getSeaLife().map((c) => seaPoseAt(c, t))))).toMatchInlineSnapshot(`"302c1fcb:105675"`);
  });
  it('keeps the places life began in, on every world', () => {
    expect(print(getNurseries().map((n) => n.env))).toMatchInlineSnapshot(`"648be836:1117"`);
    expect(print(getAllPlanetLife().map((n) => n.env))).toMatchInlineSnapshot(`"46919879:28179"`);
  });
});
