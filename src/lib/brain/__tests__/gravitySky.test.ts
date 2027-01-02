import { afterEach, describe, expect, it } from 'vitest';
import {
  EARTH_SPIN_PERIOD, GAME_DAY_SECONDS, LUNAR_CYCLE_DAYS, MOON_ORBIT_RADIUS, MOON_RADIUS, SOLAR_ORBIT_PERIOD, WORLD_SCALE,
  followTraveller, getEarthLocalSiteFrame, getEarthPoseAt, getSky, getSunDirectionAt, newSky, quatRotate, type Vec3,
} from '../earth';
import { EARTH, MOON, STEP_S, STRETCH, SUN } from '../gravitySky';
import { dragonHabitat } from '../dragons';
import { PLANETS, PLANET_IDS } from '../planets';
import { recordPoseAt } from '../recordSky';
import { SKY_CHECKPOINT } from '../skyCheckpoint';

const YEAR = SOLAR_ORBIT_PERIOD;
const far = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
afterEach(() => followTraveller([0, 0, 0]));

describe('the sky that gravity moves', () => {
  it('has the Earth go round the Sun, once a year, while the Sun hardly stirs', () => {
    const sky = getSky();
    let turned = 0;
    let last = sky.at(0).at[EARTH];
    for (let i = 1; i <= 365; i++) {
      const { at } = sky.at((i / 365) * YEAR);
      expect(Math.hypot(...at[SUN])).toBeLessThan(sky.earthAway * 0.002);
      expect(Math.hypot(...at[EARTH]) / sky.earthAway).toBeCloseTo(1, 2);
      // The way the Earth spins, seen from its north.
      turned += Math.atan2(last[2] * at[EARTH][0] - last[0] * at[EARTH][2], last[0] * at[EARTH][0] + last[2] * at[EARTH][2]);
      last = at[EARTH];
    }
    expect(turned / (Math.PI * 2)).toBeCloseTo(1, 3);
  });

  it('keeps every orbit for forty years', () => {
    const sky = getSky();
    for (let i = 0; i < 400; i++) {
      const { at } = sky.at((i / 10) * YEAR);
      expect(far(at[EARTH], at[SUN]) / sky.earthAway).toBeCloseTo(1, 2);
      expect(Math.abs(far(at[MOON], at[EARTH]) / MOON_ORBIT_RADIUS - 1)).toBeLessThan(0.01);
      PLANET_IDS.forEach((id, k) => {
        expect(Math.abs(far(at[3 + k], at[SUN]) / (PLANETS[id].out * sky.earthAway) - 1)).toBeLessThan(0.01);
      });
    }
  });

  it('gives seasons nobody set: the Sun swings as far south as it stood north', () => {
    const high = (t: number) => (Math.asin(getSunDirectionAt(t)[1]) * 180) / Math.PI;
    expect(high(0)).toBeCloseTo(23, 1);
    expect(high(YEAR / 4)).toBeCloseTo(0, 0);
    expect(high(YEAR / 2)).toBeCloseTo(-23, 0);
    expect(high(YEAR)).toBeCloseTo(23, 1);
  });

  it('brings the dragons their sunrise, once a year', () => {
    const roost = dragonHabitat();
    const lit: boolean[] = [];
    for (let i = 0; i < 365; i++) {
      const t = 7 * YEAR + i * GAME_DAY_SECONDS;
      lit.push(dot(quatRotate(getEarthPoseAt(t).spinQuat, roost), getSunDirectionAt(t)) > 0);
    }
    expect(lit.filter((x, i) => x && !lit[i - 1]).length).toBe(1);
    expect(Math.abs(lit.filter(Boolean).length - 365 / 2)).toBeLessThan(5);
  });

  it('has a Moon as wide as the real one, new again every few days', () => {
    expect(((2 * MOON_RADIUS) / MOON_ORBIT_RADIUS) * (180 / Math.PI)).toBeCloseTo(0.5, 1);
    const side = (t: number) => {
      const { center, sun, moon } = getEarthPoseAt(t);
      const [m, s] = [minus(moon, center), minus(sun, center)];
      return { across: m[0] * s[2] - m[2] * s[0], before: m[0] * s[0] + m[2] * s[2] > 0 };
    };
    const news: number[] = [];
    for (let t = 0, was = side(0).across; t < YEAR; t += 1000) {
      const { across, before } = side(t);
      if (across * was < 0 && before) news.push(t);
      was = across;
    }
    expect((news.at(-1)! - news[0]) / (news.length - 1) / GAME_DAY_SECONDS).toBeCloseTo(LUNAR_CYCLE_DAYS, 2);
  });

  it('is the same to the last bit from the start and from the checkpoint', () => {
    expect(newSky(false).numbersAt(SKY_CHECKPOINT.stretch)).toEqual([...SKY_CHECKPOINT.n]);
  });

  it('runs on without a jolt across steps, stretches and the epoch', () => {
    const sky = getSky();
    for (const seam of [0, STEP_S * 7, STRETCH * STEP_S, STRETCH * STEP_S * SKY_CHECKPOINT.stretch, -STRETCH * STEP_S]) {
      const [a, b, c] = [-1, 0, 1].map((d) => sky.at(seam + d).at);
      for (const k of [EARTH, MOON, 3]) {
        const speed = far(a[k], c[k]) / 2;
        expect(far(a[k], b[k])).toBeCloseTo(speed, 2);
        expect(far(b[k], c[k])).toBeCloseTo(speed, 2);
      }
    }
  });
});

describe('the scene it is drawn in', () => {
  it('stands still round the Earth, and goes along with a traveller far out without a jump', () => {
    const t = 7 * YEAR + 1234;
    const home = getEarthPoseAt(t);
    expect(home.center).toEqual([40 * WORLD_SCALE, 0, 15 * WORLD_SCALE]);
    const way = minus(home.planets[0], home.center);
    const l = Math.hypot(...way);
    let last: Vec3 | null = null;
    for (const d of [5_000, 19_999, 20_001, 1e6, l]) {
      const me = way.map((v) => (v / l) * d) as Vec3;
      followTraveller(me);
      const pose = getEarthPoseAt(t);
      const seen = me.map((v, i) => v + pose.center[i]) as Vec3;
      expect(far(seen, home.center)).toBeLessThan(20_001);
      if (last && d > 19_999) expect(far(seen, last)).toBeLessThan(3);
      last = seen;
      // Everything keeps its place from everything else.
      expect(far(pose.planets[0], pose.center)).toBeCloseTo(l, 4);
      expect(far(pose.sun, pose.moon)).toBeCloseTo(far(home.sun, home.moon), 4);
    }
  });
});

describe('the sky that saved buildings are written in', () => {
  it('is the one they were always written in', () => {
    const was = [{"t": 0, "center": [8500, 0, 3187.5], "sun": [15881.421606521324, 3916.5344747421796, 8723.566204890993], "moon": [16150, 0, 3187.5], "spin": [0, 0, 0, 1], "planets": [[28531.371731631505, 2248.168453646164, 32518.42524317649], [25243.88060838188, 214.31216239239848, -24797.142489711805], [-26657.698866974963, 2125.1910707318957, 19823.760714460543]]}, {"t": 1234.5, "center": [6837.616948004659, 0, 5971.360876915702], "sun": [14228.559162461195, 3916.5344747421796, 11494.710145314388], "moon": [14485.38335451997, 33.272741404625265, 5789.5315171980865], "spin": [0, 0.3098874631377258, 0, 0.9507732433078167], "planets": [[26887.798006652185, 2248.5131559682577, 35284.65291039564], [23582.118817472736, 214.0410831751201, -22028.45295821065], [-28308.455659499272, 2123.9223604428144, 22602.76631387884]]}, {"t": 26000000, "center": [615.7640924505157, 0, -9057.096158948993], "sun": [-3891.8380207240552, 3916.5344747421796, -1006.3237023793645], "moon": [8264.692754726802, 23.044442905586443, -9183.029764708013], "spin": [0, 0.712999036694453, 0, 0.7011650117288954], "planets": [[14211.627384092662, 5317.600815496204, -20988.854909546542], [25493.1672848837, 1829.240846069365, -19905.124418221254], [17634.43637725563, 10030.326823863554, -38890.899107875324]]}, {"t": 31520000, "center": [-3676.338300237631, 0, 8300.282703149687], "sun": [3579.7201362025257, 3916.5344747421796, 13999.671260277692], "moon": [-1319.317338566692, 1310.0111643929981, 1141.3146954400918], "spin": [0, 0.8087358392123972, 0, -0.5881720346747367], "planets": [[-19234.738179314394, 4926.47744371127, -404.51240173421866], [-2803.467178317384, 138.7332486494256, -20205.345003479357], [-10506.13362042437, 10557.617410372124, -27152.300033804982]]}] as const;
    for (const w of was) {
      const now = recordPoseAt(w.t);
      for (const [a, b] of [[now.center, w.center], [now.sun, w.sun], [now.moon, w.moon], ...now.planets.map((p, i) => [p, w.planets[i]])]) {
        expect(far(a as Vec3, b as unknown as Vec3)).toBeLessThan(1e-5);
      }
      now.spinQuat.forEach((q, i) => expect(q).toBeCloseTo(w.spin[i], 9));
      expect(EARTH_SPIN_PERIOD).toBeGreaterThan(0);
    }
    expect(getEarthLocalSiteFrame('swarm-shared-village').normal[1]).toBeCloseTo(0.6931, 3);
  });
});
