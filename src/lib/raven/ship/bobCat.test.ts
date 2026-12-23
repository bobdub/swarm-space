import { beforeEach, describe, expect, it } from 'vitest';
import { BobCat, CAT_PLACES, catPath, decodeCat } from './bobCat';
import { BUNK_SPOTS, CREW_SPOTS, POST_SPOTS, SOLIDS, STATIONS, confineInShip, roomAt } from './shipLayout';

const T0 = 50_000;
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
      expect(cat.at(T0 + 1e6).walking).toBe(false);
      expect(cat.at(T0 + 1, true)).toMatchObject({ x: to.x, walking: false });
    }
  });

  it('always leaves her somewhere to go, from anywhere, again and again', () => {
    const cat = new BobCat();
    for (let i = 0; i < 60; i++) {
      const was = cat.place();
      expect(cat.shoo(was.x, was.z, T0 + i * LONG)).not.toBe(was);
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
    expect(again.place()).toBe(bob.place());
  });

  it('believes nothing impossible from the network', () => {
    expect(decodeCat({ a: 0, b: 1, t: 5, z: 9 }, 10)).toEqual({ a: 0, b: 1, t: 5 });
    for (const bad of [null, 'x', {}, { a: 0, b: 0, t: 5 }, { a: 0, b: 99, t: 5 }, { a: 0.5, b: 1, t: 5 }, { a: 0, b: 1, t: 99 }, { a: 0, b: 1, t: NaN }]) expect(decodeCat(bad, 10)).toBeNull();
  });
});
