import { afterEach, describe, expect, it } from 'vitest';
import { CONSTELLATIONS, chartPointDirection, constellationCentre } from '../constellations';
import { GAME_DAY_SECONDS, getEarthPoseAt } from '../earth';
import { skyCadenceAt } from '../skyCadence';
import {
  FIND_HOLD_S,
  FIND_QUIET_S,
  altAz,
  figureAtDirection,
  figureReaches,
  compassWord,
  gazeOffsetDeg,
  gazeProgress,
  localSky,
  nightIndexAt,
  nightSightings,
  secondsUntilNextNight,
  nightsUntilUp,
  sightingHint,
  sightingPath,
  sightingsForNight,
  isUpTonight,
  stepGaze,
  villageNoonOffset,
  villagePlace,
} from '../starHunt';
import { foundTonight, getStarHunt, logFind, logPointedFigure, logSighting, resetStarHuntForTests, setSkyView } from '../starHuntStore';

describe('star hunt: tonight’s sky', () => {
  it('counts nights noon to noon, so the chart never changes in the dark', () => {
    const noon = villageNoonOffset();
    const n = 40;
    const start = noon + n * GAME_DAY_SECONDS;
    expect(nightIndexAt(start + 1)).toBe(n);
    expect(nightIndexAt(start + GAME_DAY_SECONDS - 1)).toBe(n);
    // The boards sleep until the next night instead of polling.
    expect(secondsUntilNextNight(start + 100)).toBeCloseTo(GAME_DAY_SECONDS - 100, 6);
    expect(nightIndexAt(start + 100 + secondsUntilNextNight(start + 100))).toBe(n + 1);
    // Midnight sits inside the window, never on its edge.
    const place = villagePlace();
    const mid = getEarthPoseAt(start + GAME_DAY_SECONDS / 2);
    expect(skyCadenceAt(localSky(place, mid).pos, mid).starOpacity).toBeGreaterThan(0.5);
  });

  it('gives every figure tonight\'s hint, the same for everyone', () => {
    for (let n = 0; n < 400; n += 13) {
      const a = sightingsForNight(n);
      expect(a.map((s) => s.chart.id)).toEqual(CONSTELLATIONS.map((c) => c.id));
      expect(sightingsForNight(n)).toBe(a);
      // There is always something to hunt.
      expect(a.filter(isUpTonight).length).toBeGreaterThanOrEqual(1);
      for (const s of a) {
        const hint = sightingHint(s);
        const path = sightingPath(s);
        expect(hint).not.toMatch(/\d/);
        if (isUpTonight(s)) {
          expect(hint).toMatch(/north|south|east|west|overhead/);
          expect(hint).toMatch(/at dusk|in the evening|around midnight|after midnight|before dawn/);
          expect(path).toMatch(/^(Rises in the|Up in the) .*, (sets in the|still up in the) /);
        } else {
          expect(hint).toBe('Up only by day this season');
          expect(path).toMatch(/^Back after dark (tomorrow night|in about \d+ nights)$/);
        }
      }
    }
  });

  it('tells the truth about the sky: the hint matches where the figure really is', () => {
    const place = villagePlace();
    const centres = new Map(CONSTELLATIONS.map((c) => [c.id, constellationCentre(c)]));
    for (let n = 0; n < 365; n += 7) {
      const start = villageNoonOffset() + n * GAME_DAY_SECONDS;
      // Re-sample the night finely and independently of the hint code.
      const fine = new Map<string, { up: number; best: number; bestAz: number }>();
      for (let i = 0; i < 480; i++) {
        const pose = getEarthPoseAt(start + (i / 480) * GAME_DAY_SECONDS);
        const sky = localSky(place, pose);
        if (skyCadenceAt(sky.pos, pose).starOpacity < 0.45) continue;
        for (const [id, c] of centres) {
          const { alt, az } = altAz(c, sky);
          const f = fine.get(id) ?? { up: 0, best: -90, bestAz: 0 };
          if (alt >= 10) f.up++;
          if (alt > f.best) { f.best = alt; f.bestAz = az; }
          fine.set(id, f);
        }
      }
      for (const s of sightingsForNight(n)) {
        const f = fine.get(s.chart.id)!;
        if (isUpTonight(s)) {
          // Said to be up: it really is findable after dark, and roughly where the hint says.
          expect(f.up).toBeGreaterThan(0);
          expect(Math.abs(f.best - s.bestAlt)).toBeLessThan(6);
          if (s.bestAlt < 70) {
            const dAz = Math.abs((((f.bestAz - s.bestAz) % 360) + 540) % 360 - 180);
            expect(dAz).toBeLessThan(30);
          }
        } else {
          // Said to be down: no more than a brief glimpse low in the sky.
          expect(f.up).toBeLessThan(30);
        }
      }
    }
  });

  it('says how many nights until a figure that is down comes back, and it does', () => {
    for (const n of [0, 100, 2373]) {
      const ahead = nightsUntilUp(n);
      for (const s of sightingsForNight(n)) {
        const k = ahead[s.chart.id];
        expect(k).not.toBeNull();
        if (isUpTonight(s)) expect(k).toBe(0);
        else {
          expect(k!).toBeGreaterThan(0);
          const later = nightSightings(n + k!).find((x) => x.chart.id === s.chart.id)!;
          expect(isUpTonight(later)).toBe(true);
          const before = nightSightings(n + k! - 1).find((x) => x.chart.id === s.chart.id)!;
          expect(isUpTonight(before)).toBe(false);
        }
      }
    }
  });

  it('over a year every figure is up on some nights', () => {
    const up = new Set<string>();
    for (let n = 0; n < 365; n++) sightingsForNight(n).filter(isUpTonight).forEach((s) => up.add(s.chart.id));
    expect(up.size).toBe(CONSTELLATIONS.length);
  });

  it('compass and altitude agree with the local horizon', () => {
    expect(compassWord(0)).toBe('north');
    expect(compassWord(90)).toBe('east');
    expect(compassWord(181)).toBe('south');
    expect(compassWord(-90)).toBe('west');
    const pose = getEarthPoseAt(1234);
    const sky = localSky(villagePlace(), pose);
    expect(altAz(sky.up, sky).alt).toBeCloseTo(90, 5);
    expect(altAz(sky.north, sky).az).toBeCloseTo(0, 5);
    expect(altAz(sky.east, sky).az).toBeCloseTo(90, 5);
  });
});

describe('star hunt: finding by gaze', () => {
  afterEach(() => resetStarHuntForTests());

  it('needs a steady hold, and looking away starts over', () => {
    let g = { held: 0, found: false };
    g = stepGaze(g, true, FIND_HOLD_S / 2);
    expect(g.found).toBe(false);
    g = stepGaze(g, false, 0.2);
    expect(g.held).toBe(0);
    g = stepGaze(g, true, FIND_HOLD_S / 2);
    g = stepGaze(g, true, FIND_HOLD_S / 2);
    expect(g.found).toBe(true);
  });

  it('shows no ring until you are already holding on the figure', () => {
    expect(gazeProgress(FIND_QUIET_S * 0.9)).toBe(0);
    expect(gazeProgress(FIND_HOLD_S)).toBe(1);
  });

  it('measures the gaze against the figure’s centre of light', () => {
    const c = constellationCentre(CONSTELLATIONS[0]);
    expect(gazeOffsetDeg(c, c)).toBeCloseTo(0, 5);
    expect(gazeOffsetDeg([-c[0], -c[1], -c[2]], c)).toBeCloseTo(180, 5);
  });

  it('logs each figure once a night and keeps a tally', () => {
    expect(getStarHunt().log).toEqual({});
    expect(logFind('cat', 5)?.count).toBe(1);
    expect(logFind('cat', 5)).toBeNull();
    expect(foundTonight('cat', 5)).toBe(true);
    expect(logFind('cat', 9)).toEqual({ firstNight: 5, lastNight: 9, count: 2 });
  });

  it('logs a named sighting only when that figure is in view, outside, after dark', () => {
    const view = { night: 7, dark: true, indoors: false, inView: 'cat', tooLow: null };
    setSkyView({ ...view, indoors: true });
    expect(logSighting('cat')).toBe('indoors');
    setSkyView({ ...view, dark: false });
    expect(logSighting('cat')).toBe('daylight');
    setSkyView(view);
    expect(logSighting('dragon')).toBe('not-in-view');
    setSkyView({ ...view, inView: null, tooLow: 'dragon' });
    expect(logSighting('dragon')).toBe('too-low');
    setSkyView(view);
    expect(logSighting('cat')).toBe('logged');
    expect(foundTonight('cat', 7)).toBe(true);
    expect(logSighting('cat')).toBe('already');
    expect(getStarHunt().log.dragon).toBeUndefined();
  });

  it('logs a clicked figure under the same rules as the star log', () => {
    const at = { night: 3, dark: true, indoors: false, highEnough: true };
    expect(logPointedFigure('cat', { ...at, indoors: true })).toBe('indoors');
    expect(logPointedFigure('cat', { ...at, dark: false })).toBe('daylight');
    expect(logPointedFigure('cat', { ...at, highEnough: false })).toBe('too-low');
    expect(getStarHunt().log.cat).toBeUndefined();
    expect(logPointedFigure('cat', at)).toBe('logged');
    expect(logPointedFigure('cat', at)).toBe('already');
    expect(getStarHunt().log.cat).toEqual({ firstNight: 3, lastNight: 3, count: 1 });
  });
});

describe('star hunt: clicking a figure in the sky', () => {
  const reaches = figureReaches();

  it('lands on a figure when the click is on any of its stars', () => {
    for (const chart of CONSTELLATIONS) {
      for (const star of chart.stars) {
        expect(figureAtDirection(chartPointDirection(chart, star.x, star.y), reaches)).toBe(chart.id);
      }
      expect(figureAtDirection(constellationCentre(chart), reaches)).toBe(chart.id);
    }
  });

  it('lands on nothing just past a figure, and each figure has a tight reach', () => {
    for (const r of reaches) {
      expect(r.reachDeg).toBeLessThan(20);
      // Step off the centre along any perpendicular, a little past the reach.
      const [x, y, z] = r.centre;
      const side = Math.abs(y) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const px = y * side[2] - z * side[1];
      const py = z * side[0] - x * side[2];
      const pz = x * side[1] - y * side[0];
      const pl = Math.hypot(px, py, pz);
      const ang = (r.reachDeg + 2) * Math.PI / 180;
      const d: [number, number, number] = [
        x * Math.cos(ang) + (px / pl) * Math.sin(ang),
        y * Math.cos(ang) + (py / pl) * Math.sin(ang),
        z * Math.cos(ang) + (pz / pl) * Math.sin(ang),
      ];
      expect(figureAtDirection(d, reaches)).toBeNull();
    }
  });
});
