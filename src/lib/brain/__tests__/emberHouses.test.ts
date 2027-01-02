import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEarthPoseTime, type Vec3 } from '../earth';
import { DRAGON_GENESIS_S } from '../dragons';
import { groundElevationAt } from '../groundHeight';
import { confineToDecks, deckCameraReach, deckCloseUp, deckElevationAt, registerDeckSurface } from '../sea/deckSupport';
import { normalToSite, siteToNormal } from '@/lib/world/structureFrame';
import { EMBER_HOUSES, emberHouseDecks, emberHouseSites, houseSolids, type HouseSite } from '../emberIsle/emberHouses';
import { EMBER_FOLK, placeSpot } from '../emberIsle/emberFolk';
import { emberFolkOf, emberPeopleAt, folkDay } from '../emberIsle/emberLife';
import { EMBER_BEE_FLOWERS, EMBER_HIVE, EMBER_PLACES, EMBER_TRACES, onEmberTrace, planNormal } from '../emberIsle/emberIslePlan';
import { listNpcs } from '../npc/npcRegistry';
import { getTalker, listTalkers } from '../npc/talk/talkers';
import { npcActivity } from '../npc/talk/activity';
import { lifeWords } from '../npc/talk/lifeWords';
import { openingLine } from '../npc/talk/conversation';

const BODY = 0.3;
const site = (id: string) => emberHouseSites().find((s) => s.house.id === id)!;
const normalAt = (s: HouseSite, x: number, z: number) => siteToNormal(s.frame, x, -z);

/** Walk through points in a house's frame, 10 cm at a time, as the physics does: held up by floors, stopped by walls. */
function walk(s: HouseSite, start: [number, number], way: [number, number][]) {
  let n = normalAt(s, ...start);
  let feet = Math.max(groundElevationAt(n), deckElevationAt(n, s.floor + 0.1));
  let [x, z] = start;
  for (const [tx, tz] of way) {
    for (let i = 0; i < 400; i++) {
      const l = Math.hypot(tx - x, tz - z);
      if (l < 0.02) break;
      const step = Math.min(0.1, l);
      const next = normalAt(s, x + ((tx - x) / l) * step, z + ((tz - z) / l) * step);
      n = confineToDecks(next, feet, BODY) ?? next;
      feet = Math.max(groundElevationAt(n), deckElevationAt(n, feet));
      const at = normalToSite(s.frame, n)!;
      const moved = Math.hypot(at.r - x, -at.f - z);
      [x, z] = [at.r, -at.f];
      if (moved < 1e-4) break;
    }
  }
  return { x, z, up: feet - s.floor };
}

describe("the houses of Ember's Brew", () => {
  let offs: (() => void)[] = [];
  beforeAll(() => { offs = emberHouseDecks().map(registerDeckSurface); });
  afterAll(() => offs.forEach((off) => off()));

  it('stands on dry land in every building outline, its floor over the ground', () => {
    expect(EMBER_HOUSES.map((h) => h.id).sort()).toEqual(EMBER_TRACES.filter((t) => t.kind === 'building').map((t) => t.id).sort());
    for (const s of emberHouseSites()) {
      expect(s.low, s.house.id).toBeGreaterThan(0.5);
      expect(s.floor - s.low, s.house.id).toBeLessThan(2);
      for (const x of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
        expect(groundElevationAt(normalAt(s, x * s.house.halfW, z * s.house.halfD))).toBeLessThan(s.floor);
      }
    }
  });

  it('leaves the signposts outside', () => {
    for (const p of EMBER_PLACES) for (const s of emberHouseSites()) {
      const at = normalToSite(s.frame, planNormal(p.at));
      if (at) expect(Math.abs(at.r) < s.house.halfW + 0.3 && Math.abs(at.f) < s.house.halfD + 0.3, `${p.id} in ${s.house.id}`).toBe(false);
    }
  });

  it('lets you in at every door, up its steps, and out again', () => {
    for (const s of emberHouseSites()) for (const step of s.steps) {
      const outside: [number, number] = [step.x, step.z + step.dir * (step.len + 1)];
      const inside: [number, number] = [step.x, step.dir * (s.house.halfD - 0.9)];
      const got = walk(s, outside, [inside]);
      expect(Math.hypot(got.x - inside[0], got.z - inside[1]), `${s.house.id} ${step.x}`).toBeLessThan(0.1);
      expect(Math.abs(got.up)).toBeLessThan(0.05);
      const back = walk(s, inside, [outside]);
      expect(Math.hypot(back.x - outside[0], back.z - outside[1]), `out of ${s.house.id}`).toBeLessThan(0.1);
    }
  });

  it('stops you at the walls, windows and all', () => {
    for (const s of emberHouseSites()) {
      const { halfW: w, halfD: d } = s.house;
      for (const o of s.house.openings.filter((q) => q.sill > 0 && q.level === 0)) {
        const out: [number, number] = o.side === 'left' ? [-w - 2, o.at] : o.side === 'right' ? [w + 2, o.at] : [o.at, o.side === 'front' ? d + 2 : -d - 2];
        // Straight at it: a slant would slide along to the door.
        const got = walk(s, out, [o.side === 'left' || o.side === 'right' ? [0, o.at] : [o.at, 0]]);
        expect(Math.abs(got.x) < w && Math.abs(got.z) < d, `${s.house.id} ${o.side}`).toBe(false);
      }
    }
  });

  it('takes you up every flight of stairs, onto a floor that holds', () => {
    for (const s of emberHouseSites()) for (const stair of s.house.stairs) {
      const base = stair.level * s.house.storeyM;
      const at = (x: number, z: number) => deckElevationAt(normalAt(s, x, z), s.floor + base + 0.1) - s.floor;
      expect(at(stair.x - 0.5, stair.z)).toBeCloseTo(base, 1);
      // Climb from the foot; the walk starts on the ground floor, so take the flights below first.
      const way = s.house.stairs.filter((q) => q.level <= stair.level).flatMap((q): [number, number][] =>
        [[q.x - 0.6, q.z + 1.6], [q.x - 0.6, q.z], [q.x + q.run + 0.5, q.z], [q.x + q.run + 0.5, q.z + 1.6]]);
      const top = walk(s, [0, s.house.halfD - 1], way);
      expect(top.up, `${s.house.id} floor ${stair.level + 1}`).toBeCloseTo((stair.level + 1) * s.house.storeyM, 1);
    }
  });

  it('keeps the camera inside, and sees rooms through your own eyes', () => {
    const s = site('bar-floor');
    const [here, wall] = [normalAt(s, 0, 3), normalAt(s, 0, 9)];
    expect(deckCameraReach(here, wall, s.floor)).toBeLessThan(0.4);
    expect(deckCloseUp(here, wall, s.floor, false)).toBe(true);
    const road = normalAt(s, 0, 16);
    expect(deckCloseUp(road, normalAt(s, 0, 20), groundElevationAt(road), false)).toBe(false);
  });
});

describe("the people of Ember's Brew", () => {
  const T = DRAGON_GENESIS_S + 5000;

  it('has Jill behind the bar, serving', () => {
    const jill = EMBER_FOLK.find((f) => f.npc.name === 'Jill')!;
    const bar = site('bar-floor');
    const at = normalToSite(bar.frame, placeSpot(jill, T).normal)!;
    const counter = bar.house.furniture.find((f) => f.kind === 'counter')!;
    expect(jill.act).toBe('serve');
    expect(-at.f).toBeLessThan(counter.z - 0.35);
    expect(Math.abs(at.r - counter.x)).toBeLessThan(counter.length! / 2);
  });

  it('stands everyone on a floor or the ground, clear of walls and furniture', () => {
    for (const f of EMBER_FOLK) {
      const spot = placeSpot(f, T);
      expect(Math.hypot(...spot.facing)).toBeCloseTo(1, 5);
      expect(Math.abs(spot.facing.reduce((sum, v, i) => sum + v * spot.normal[i], 0))).toBeLessThan(1e-6);
      expect(groundElevationAt(spot.normal), f.npc.name).toBeGreaterThan(0.3);
      expect(spot.elevation).toBeGreaterThanOrEqual(groundElevationAt(spot.normal) - 1e-6);
      for (const s of emberHouseSites()) {
        const at = normalToSite(s.frame, spot.normal);
        if (!at) continue;
        const up = spot.elevation - s.floor;
        const hit = houseSolids(s.house).find((b) => up > b.base - 0.5 && up < b.top && at.r > b.r0 && at.r < b.r1 && at.f > b.f0 && at.f < b.f1);
        expect(hit, `${f.npc.name} in ${s.house.id}`).toBeUndefined();
      }
    }
  });

  it('walks Poe and Rose along the road side by side, without a jump', () => {
    const [poe, rose] = ['Poe', 'Rose'].map((name) => EMBER_FOLK.find((f) => f.npc.name === name)!);
    const gap = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1700;
    let ways = 0;
    for (let t = T; t < T + 300; t += 0.5) {
      const [a, b] = [placeSpot(poe, t), placeSpot(poe, t + 0.5)];
      expect(gap(a.normal, b.normal)).toBeLessThan(0.75);
      expect(gap(a.normal, placeSpot(rose, t).normal)).toBeLessThan(1.1);
      expect(onEmberTrace(a.normal, 0)).toBe(true);
      if (a.pace > 0) ways++;
    }
    expect(ways).toBeGreaterThan(400);
  });

  it('can be talked to, and tells its name and what it is doing', () => {
    for (const { npc } of EMBER_FOLK) {
      expect(getTalker(npc.id)?.name).toBe(npc.name);
      const line = openingLine(npc.name, npcActivity(npc, T), { npc: 0, player: 0, at: 0, spokeAt: 0, spokeWhile: '' })!;
      expect(line).toContain(npc.name);
      expect(lifeWords(npc, T)).toBeNull();
    }
    // By day Jill is behind her bar.
    const jill = EMBER_FOLK[0], work = folkDay(jill, 5).filter((s) => s.where === 'place').map((s) => s.from + 1500);
    expect(work.some((t) => npcActivity(jill.npc, t).doing.includes('Potions of Ale'))).toBe(true);
    expect(listTalkers()).toHaveLength(listNpcs().length + emberPeopleAt(getEarthPoseTime()).length);
  });

  it("stays out of the home village's registry", () => {
    expect(new Set(EMBER_FOLK.map((f) => f.npc.id)).size).toBe(EMBER_FOLK.length);
    expect(listNpcs().some((n) => emberFolkOf(n.id))).toBe(false);
  });

  it('has its bees by the trail, not on it, with flowers near', () => {
    const [hx, hy] = EMBER_HIVE;
    const trail = EMBER_TRACES.find((t) => t.id === 'sons-trail')!.points;
    expect(hx).toBeGreaterThan(trail[0][0]);
    expect(hx).toBeLessThan(trail[trail.length - 1][0]);
    expect(groundElevationAt(planNormal(EMBER_HIVE))).toBeGreaterThan(0.5);
    for (const [x, y] of EMBER_BEE_FLOWERS) expect(Math.hypot(x - hx, y - hy)).toBeLessThan(25);
  });
});
