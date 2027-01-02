/**
 * What already happened stays as it was. Hives, flocks, sharks and evolved
 * life are worked out from the first day on, on every device, against the
 * village's own noon and the sky records are written in (`recordSky.ts`).
 * None of them may read the live sky: a change to it would rewrite the past.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EARTH_EPOCH_MS } from '../earth';
import { getNurseries } from '../evolution/nurseries';
import { getAllPlanetLife } from '../evolution/planetSites';
import { GravitySky } from '../gravitySky';
import { getHens, henPoseAt } from '../land/chickens';
import { solarHourAt } from '../nature/wildClock';
import { settledColonies, syncWildHives } from '../nature/wildHives';
import { villageNoonSeconds } from '../npc/villageSchedule';
import { getSeaLife, seaPoseAt } from '../sea/seaLife';

const TIMES = [1e6, 2.5e7, 3.15e7];
afterEach(() => vi.restoreAllMocks());

describe('what already happened', () => {
  it('counts the hours from the noon it always did', () => {
    expect(villageNoonSeconds()).toBeCloseTo(167.2513783, 5);
    expect(TIMES.map((t) => solarHourAt([0.6, 0, 0.8], t).toFixed(6))).toMatchInlineSnapshot(`
      [
        "11.360431",
        "22.027098",
        "12.915986",
      ]
    `);
  });

  it('never looks at the live sky', () => {
    const look = vi.spyOn(GravitySky.prototype, 'at');
    for (const t of TIMES) {
      expect(getHens().map((h) => henPoseAt(h, t)).length).toBeGreaterThan(0);
      expect(getSeaLife().map((c) => seaPoseAt(c, t)).length).toBeGreaterThan(0);
      syncWildHives(EARTH_EPOCH_MS + t * 1000);
      settledColonies(t);
    }
    expect(getNurseries().length).toBeGreaterThan(0);
    expect(getAllPlanetLife().length).toBeGreaterThan(0);
    expect(look).not.toHaveBeenCalled();
  });
});
