import { beforeEach, describe, expect, it } from 'vitest';
import { BobCat, CAT_PLACES, catPath, decodeCat, placeOfDay } from './bobCat';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { dayOf } from './daylight';
import { BUNK_SPOTS, CREW_SPOTS, POST_SPOTS, SOLIDS, STATIONS, confineInShip, roomAt } from './shipLayout';

/** A little after a dawn. */
const T0 = dayOf(50_000).dawn + 60;
/** Long enough to trot anywhere aboard. */
const LONG = 30;
beforeEach(() => localStorage.clear());

describe('Bob’s places', () => {
  it('begin where she has always lain, and are aboard, on something, within reach and out of everyone’s way', () => {
    const { x, y, z } = CREW_SPOTS.find((c) => c.id === 'bob')!;
    expect(CAT_PLACES[0]).toMatchObject({ x, y, z });
    for (const p of CAT_PLACES) {
      expect(roomAt(p.x, p.z), p.name).not.toBeNull();
      const under = SOLIDS.filter((s) => p.x > s.x0 && p.x < s.x1 && p.z > s.z0 && p.z < s.z1);
      if (p.y > 0.1) expect(under.some((s) => s.top === p.y), p.name).toBe(true);
      else expect(under, p.name).toHaveLength(0);
      const [x, z] = p.way[0];
      expect(Math.hypot(p.x - x, p.z - z), p.name).toBeLessThan(1.5);
      if (p === CAT_PLACES[0]) continue;
      for (const s of [...STATIONS, ...POST_SPOTS, ...BUNK_SPOTS]) expect(Math.hypot(p.x - s.x, p.z - s.z), `${p.name}, ${s.id}`).toBeGreaterThan(1.3);
    }
  });

  it('are joined by ways that go through the doors, never through a wall', () => {
    for (let a = 0; a < CAT_PLACES.length; a++) for (let b = 0; b < CAT_PLACES.length; b++) {
      if (a === b) continue;
      const { points } = catPath(a, b);
      for (let i = 1; i + 2 < points.length; i++) for (let k = 0; k <= 1; k += 0.02) {
        const x = points[i][0] + (points[i + 1][0] - points[i][0]) * k;
        const z = points[i][2] + (points[i + 1][2] - points[i][2]) * k;
        expect(confineInShip(x, z, 0, 0.12, 0), `${a} to ${b} at ${x.toFixed(2)}, ${z.toFixed(2)}`).toBeNull();
      }
    }
  });
});

describe('her choice of the day', () => {
  it('is another place every dawn, and each of them often enough', () => {
    const seen = CAT_PLACES.map(() => 0);
    for (let n = -10; n < 600; n++) {
      const p = placeOfDay(n);
      seen[p]++;
      expect(p, `day ${n}`).not.toBe(placeOfDay(n - 1));
    }
    for (const times of seen) expect(times).toBeGreaterThan(50);
  });

  it('is where she walks at dawn, from wherever the night left her, the same for everyone', () => {
    const { n, dawn } = dayOf(T0);
    const [ann, bob] = [new BobCat(), new BobCat()];
    expect(ann.place(T0)).toBe(CAT_PLACES[placeOfDay(n)]);
    ann.shoo(0, 0, T0);
    bob.hear(ann.wire(), T0);
    const next = dawn + GAME_DAY_SECONDS;
    const night = ann.at(next - 0.01);
    for (const t of [0.01, 1, 3, LONG]) expect(ann.at(next + t)).toEqual(bob.at(next + t));
    const up = ann.at(next + 0.01);
    expect(Math.hypot(up.x - night.x, up.y - night.y, up.z - night.z)).toBeLessThan(0.2);
    const today = CAT_PLACES[placeOfDay(n + 1)];
    expect(ann.at(next + LONG)).toMatchObject({ x: today.x, z: today.z, walking: false });
    // Shooed again, she goes from there.
    expect(ann.shoo(today.x, today.z, next + LONG)).not.toBe(today);
  });
});

describe('shooing her', () => {
  it('sends her off at once to another place away from you, and she stays there', () => {
    for (let pick = 0; pick < 1; pick += 0.1) {
      const cat = new BobCat();
      const from = cat.at(T0);
      expect(from.walking).toBe(false);
      const to = cat.shoo(from.x, from.z + 1, T0, pick)!;
      expect(Math.hypot(to.x - from.x, to.z - from.z)).toBeGreaterThan(3);
      let last = cat.at(T0);
      for (let t = 0; t < LONG; t += 0.05) {
        const at = cat.at(T0 + t);
        expect(Math.hypot(at.x - last.x, at.y - last.y, at.z - last.z)).toBeLessThan(0.35);
        last = at;
      }
      expect(cat.shoo(0, 0, T0 + 0.5)).toBeNull();
      expect(cat.at(T0 + LONG)).toMatchObject({ x: to.x, y: to.y, z: to.z, walking: false });
      expect(cat.at(T0 + GAME_DAY_SECONDS - 120)).toMatchObject({ x: to.x, walking: false }); // until the next dawn
      expect(cat.at(T0 + 1, true)).toMatchObject({ x: to.x, walking: false });
    }
  });

  it('always leaves her somewhere to go, from anywhere, again and again', () => {
    const cat = new BobCat();
    for (let i = 0; i < 60; i++) {
      const now = T0 + i * LONG;
      const was = cat.place(now);
      expect(cat.shoo(was.x, was.z, now)).not.toBe(was);
    }
  });

  it('is seen the same by everyone, whatever order the news comes in, and outlasts a reload', () => {
    const [ann, bob, cat] = [new BobCat(), new BobCat(), new BobCat()];
    ann.shoo(-1, -15, T0);
    const old = JSON.parse(JSON.stringify(ann.wire()));
    bob.hear(old, T0 + 1);
    expect(bob.at(T0 + 2)).toEqual(ann.at(T0 + 2));
    bob.shoo(0, 0, T0 + LONG);
    const news = [old, bob.wire()];
    for (const n of news) ann.hear(n, T0 + LONG);
    for (const n of news.reverse()) cat.hear(n, T0 + LONG);
    expect(ann.wire()).toEqual(bob.wire());
    expect(cat.wire()).toEqual(bob.wire());
    const again = new BobCat();
    again.recall(T0 + LONG);
    expect(again.place(T0 + LONG)).toBe(bob.place(T0 + LONG));
  });

  it('believes nothing impossible from the network', () => {
    expect(decodeCat({ a: 0, b: 1, t: 5, z: 9 }, 10)).toEqual({ a: 0, b: 1, t: 5 });
    for (const bad of [null, 'x', {}, { a: 0, b: 0, t: 5 }, { a: 0, b: 99, t: 5 }, { a: 0.5, b: 1, t: 5 }, { a: 0, b: 1, t: 99 }, { a: 0, b: 1, t: NaN }]) expect(decodeCat(bad, 10)).toBeNull();
  });
});
