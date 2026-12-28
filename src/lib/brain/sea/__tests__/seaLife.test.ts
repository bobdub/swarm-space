import { describe, it, expect, beforeEach } from 'vitest';
import { groundElevationAt } from '../../groundHeight';
import { GAME_DAY_SECONDS } from '../../earth';
import { solarHourAt } from '../../nature/wildClock';
import { villageNoonSeconds } from '../../npc/villageSchedule';
import { getVillageDockSite, travel } from '../dockSite';
import { BITE_WAIT_SCHOOL_S, BITE_WAIT_DEEP_S, meanBiteWait } from '../fishing';
import {
  SCHOOL_MIN_DEPTH,
  SHARK_INSHORE_DEPTH,
  SHARK_MIN_DEPTH,
  _resetSeaLifeForTest,
  arcMetres,
  getSeaLife,
  inshoreShare,
  nearestDistance,
  schoolNear,
  seaLifeNear,
  seaPoseAt,
} from '../seaLife';

const T0 = (Date.UTC(2026, 10, 20) - Date.UTC(2026, 0, 1)) / 1000;

/** Village solar `hour`, a few days on from T0. */
const at = (hour: number) => villageNoonSeconds() + (Math.ceil(T0 / GAME_DAY_SECONDS) + (hour - 12) / 24) * GAME_DAY_SECONDS;

beforeEach(() => _resetSeaLifeForTest());

describe('sea life', () => {
  it('fills the sea with schools and a few sharks, quickly', () => {
    const t0 = performance.now();
    const all = getSeaLife();
    expect(performance.now() - t0).toBeLessThan(1500);
    const schools = all.filter((c) => c.kind === 'school');
    const sharks = all.filter((c) => c.kind === 'shark');
    expect(schools.length).toBeGreaterThan(150);
    expect(sharks.length).toBeGreaterThan(20);
    expect(sharks.length).toBeLessThan(schools.length / 3);
  });

  it('is the same on every peer: same homes, same place at the same shared time', () => {
    const a = getSeaLife().map((c) => ({ ...c }));
    _resetSeaLifeForTest();
    const b = getSeaLife();
    expect(b.length).toBe(a.length);
    for (let i = 0; i < a.length; i += 17) {
      expect(b[i].id).toBe(a[i].id);
      expect(seaPoseAt(b[i], T0 + 123.4).n).toEqual(seaPoseAt(a[i], T0 + 123.4).n);
    }
  });

  it('keeps every creature in water deep enough for it, all round its loop', () => {
    const all = getSeaLife();
    for (let i = 0; i < all.length; i += 3) {
      const c = all[i];
      for (let t = T0; t < T0 + 600; t += 7.3) {
        const depth = -groundElevationAt(seaPoseAt(c, t).n);
        const need = c.kind === 'school' ? SCHOOL_MIN_DEPTH : inshoreShare(c, t) > 0 ? SHARK_INSHORE_DEPTH : SHARK_MIN_DEPTH;
        // Checked on a grid at seed time: between grid points the floor
        // can rise a little, but never close to the surface.
        expect(depth).toBeGreaterThanOrEqual(need - (need > 2 ? 1 : 0.3));
      }
    }
  });

  it('swims at a fish-like pace with a heading along its path', () => {
    const c = getSeaLife().find((x) => x.kind === 'school')!;
    for (let t = T0; t < T0 + 60; t += 5) {
      const a = seaPoseAt(c, t);
      const b = seaPoseAt(c, t + 0.05);
      const moved = arcMetres(a.n, b.n) / 0.05;
      expect(moved).toBeLessThan(2.5);
      expect(Math.abs(moved - a.speed)).toBeLessThan(0.1);
      if (moved > 0.2) {
        const d: number[] = [b.n[0] - a.n[0], b.n[1] - a.n[1], b.n[2] - a.n[2]];
        const l = Math.hypot(...d);
        const along = (d[0] * a.heading[0] + d[1] * a.heading[1] + d[2] * a.heading[2]) / l;
        expect(along).toBeGreaterThan(0.95);
      }
    }
  });

  it('puts fish a short row from the jetty, and keeps sharks off the shelf', () => {
    const site = getVillageDockSite()!;
    const schools = seaLifeNear(site.boatCenter, 250, 'school').filter((c) => c.id.startsWith('school-v'));
    expect(schools.length).toBeGreaterThanOrEqual(3);
    // By day no shark comes within 80 m of the berth.
    expect(nearestDistance(site.boatCenter, at(12), 'shark', 80)).toBeGreaterThan(80);
    expect(seaLifeNear(site.boatCenter, 600, 'shark').length).toBeGreaterThanOrEqual(1);
  });

  it('a school under the boat makes the fish bite sooner', () => {
    const c = getSeaLife().find((x) => x.kind === 'school')!;
    const at = seaPoseAt(c, T0).n;
    expect(schoolNear(at, T0)).toBe(true);
    expect(meanBiteWait(20, true)).toBe(BITE_WAIT_SCHOOL_S);
    expect(meanBiteWait(20, true)).toBeLessThan(meanBiteWait(20, false));
    expect(meanBiteWait(20, false)).toBe(BITE_WAIT_DEEP_S);
  });
});

describe('sharks at night', () => {
  const sharks = () => getSeaLife().filter((c) => c.kind === 'shark');

  it('come in to the shore after dusk and are back in deep water by day', () => {
    const near = sharks().filter((c) => c.inshore);
    expect(near.length).toBeGreaterThan(sharks().length * 0.8);
    for (const c of near) {
      // Each keeps the solar time of its own stretch of sea.
      const noon = Array.from({ length: 97 }, (_, i) => at(i / 4)).find((t) => Math.abs(solarHourAt(c.home, t) - 12) < 0.2)!;
      const midnight = noon + GAME_DAY_SECONDS / 2;
      expect(inshoreShare(c, noon)).toBe(0);
      expect(inshoreShare(c, midnight)).toBe(1);
      expect(arcMetres(c.home, seaPoseAt(c, noon).n)).toBeLessThan(80);
      expect(arcMetres(travel(c.home, c.inshore!.way, c.inshore!.metres), seaPoseAt(c, midnight).n)).toBeLessThan(35);
    }
  });

  it('always swim in water that floats them, on the way in and out as well', () => {
    for (const c of sharks()) for (let h = 17; h < 32; h += 0.11) {
      expect(-groundElevationAt(seaPoseAt(c, at(h)).n)).toBeGreaterThan(SHARK_INSHORE_DEPTH - 0.3);
    }
  });

  it('swim there without a jump, nose first, at a shark\'s pace', () => {
    const c = sharks().find((x) => (x.inshore?.metres ?? 0) > 400)!;
    let turning = 0;
    for (let h = 16; h < 33; h += 0.05) {
      const a = seaPoseAt(c, at(h));
      const b = seaPoseAt(c, at(h) + 0.05);
      const moved = arcMetres(a.n, b.n) / 0.05;
      expect(moved).toBeLessThan(3.5);
      expect(Math.abs(moved - a.speed)).toBeLessThan(0.15);
      if (moved < 0.3) continue;
      const d = [0, 1, 2].map((i) => b.n[i] - a.n[i]);
      const along = [0, 1, 2].reduce((sum, i) => sum + d[i] * a.heading[i], 0) / Math.hypot(...d);
      expect(along).toBeGreaterThan(0.95);
      turning += 1;
    }
    expect(turning).toBeGreaterThan(200);
  });

  it('are found near the shore by whoever stands there', () => {
    for (const c of sharks().filter((x) => x.inshore)) {
      for (const h of [19, 23, 29]) {
        expect(seaLifeNear(seaPoseAt(c, at(h)).n, 5, 'shark')).toContain(c);
      }
    }
  });
});
