import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EARTH_EPOCH_MS, EARTH_RADIUS, SHARED_VILLAGE_ISLAND_ANCHOR, getEarthLocalSiteFrame } from '@/lib/brain/earth';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { VILLAGE_SITE, beeDayStart, beeGenesis, stepBees } from '@/lib/brain/evolution/beeLife';
import { GAME_DAY_S } from '@/lib/brain/evolution/constants';
import { villageSolarHour } from '@/lib/brain/npc/villageSchedule';
import { HEN_EVENT_TTL_MS, acceptPeerNatureEvent, eventId, listNatureEvents, recordNatureEvent, type NatureEvent } from '@/lib/world/natureEventsStore';
import { HIVE_REACH, TREE_CLEAR_MS } from '../hiveRehome';
import { seedDefaultBiome } from '../natureSeed';
import { HIVE_BODY_ID } from '../natureWorld';
import { solarHourAt } from '../wildClock';
import {
  EMBER_BEE_DAY, EMBER_HIVE_DAY, EMBER_HIVE_SITE, HORIZON_DAY, HORIZON_M, SWARM_GATHER_S, WIND_RANGE_M, beeColonies, beeGround, clearWildHives, syncWildHives, flightOf, hostTrees, resolveWildHive, siteNormal, swarmPlaceAt, wildHiveId,
} from '../wildHives';
import { syncWildLand, wildPatch, wildPatchesNear, clearWildLand, isWildPieceTaken } from '../wildLand';
import { EMBER_HIVE_ID } from '@/lib/brain/emberIsle/emberPlants';
import { EMBER_ISLE_LANDS, isByEmberIsle } from '@/lib/brain/emberIsle/emberIsleSite';

const T0 = EARTH_EPOCH_MS + beeDayStart(30) * 1000;
const colony = 0xabc123;
/** The first wild place the village's bees can reach. */
const site = beeGround.near(VILLAGE_SITE, false).find((s) => wildPatch(s)!.pieces.filter((p) => p.kind === 'tree').length >= 3)!;
const patch = wildPatch(site)!;
const ev = (kind: NatureEvent['kind'], blockId: string, at: number, x = 0, z = 0): NatureEvent =>
  ({ id: eventId(kind, blockId, at), kind, blockId, anchorPeerId: patch.anchorId, at, x, z });
const at = (events: NatureEvent[], now: number, foundedAt = -Infinity) => resolveWildHive(patch, colony, foundedAt, events, now)!;

describe('the days bees keep', () => {
  it('turn at the village midnight', () => {
    for (const d of [0, 1, 500]) {
      const h = villageSolarHour(beeDayStart(d) + 1);
      expect(Math.min(h, 24 - h)).toBeLessThan(0.05);
    }
  });
});

describe("the land of Ember's Brew", () => {
  it('leaves the bees their places on the old islets as they were until the land is opened to them, and then settles like any other', () => {
    const here = new Set(EMBER_ISLE_LANDS.flatMap((l) => wildPatchesNear(l.center, l.radiusM)));
    const places = new Set([...here].flatMap((i) => beeGround.near(i, false)).filter((i) => isByEmberIsle(siteNormal(i))));
    expect(places.size).toBe(14);
    // What the first of them gave before that land was there: one flower's worth.
    expect(beeGround.place(12445).forage).toBeCloseTo(0.9, 5);
    expect(beeGround.place(13086).forage).toBeCloseTo(0.95, 5);
    const open = new Set([...here].flatMap((i) => beeGround.near(i, false, EMBER_BEE_DAY)).filter((i) => isByEmberIsle(siteNormal(i))));
    expect(open.size).toBeGreaterThan(50);
  });

  it('has a kept colony in the skeps, and the other bees are none the wiser before that day', () => {
    const others = (p: ReturnType<typeof beeGenesis>) => p.colonies.filter((c) => c.site !== EMBER_HIVE_SITE);
    const without = { ...beeGround, kept: undefined };
    let p = beeGenesis(beeGround), q = beeGenesis(without);
    while (p.day < EMBER_BEE_DAY - 1) {
      p = stepBees(p, beeGround);
      q = stepBees(q, without);
      expect(others(p)).toEqual(q.colonies);
      expect(p.colonies.length - q.colonies.length).toBe(p.day >= EMBER_HIVE_DAY ? 1 : 0);
    }
    while (p.day < EMBER_BEE_DAY + 40) p = stepBees(p, beeGround);
    expect(p.colonies.some((c) => c.site === EMBER_HIVE_SITE)).toBe(true);
    expect(others(p).filter((c) => isByEmberIsle(siteNormal(c.site))).length).toBeGreaterThan(5);
  });

  it('puts the skeps there as a hive with their queen, and takes them away for an hour when broken', () => {
    const hive = () => getBuilderBlockEngine().getBlock(`hive:${EMBER_HIVE_ID}`);
    const now = Date.now();
    syncWildLand(siteNormal(EMBER_HIVE_SITE));
    while (!syncWildHives(now));
    expect(hive()?.meta).toMatchObject({ look: 'hive', colonyId: beeColonies().find((c) => c.site === EMBER_HIVE_SITE)!.id });
    recordNatureEvent('hive-down', `hive:${EMBER_HIVE_ID}`, hive()!.anchorPeerId, 0, 0, now);
    syncWildHives(now + 1000);
    expect(hive()).toBeUndefined();
    syncWildHives(now + HEN_EVENT_TTL_MS);
    expect(hive()).toBeDefined();
    clearWildHives();
    clearWildLand();
  });
});

describe('spreading over the real ground', () => {
  let p = beeGenesis(beeGround);
  const founded: ReturnType<typeof flightOf>[] = [];
  const early: number[] = [];
  for (let i = 0; i < 120; i++) {
    p = stepBees(p, beeGround);
    early.push(p.colonies.length);
    for (const c of p.colonies) if (c.founded === p.day) founded.push(flightOf(c));
  }

  it('has a first daughter hive within days, and fills the village island', () => {
    expect(early[2]).toBeGreaterThan(1);
    expect(Math.max(...early.slice(0, 60))).toBeGreaterThan(12);
  });

  it('flies by daylight, within the day the hive is founded, tree to tree', () => {
    expect(founded.length).toBeGreaterThan(20);
    for (const f of founded) {
      const start = beeDayStart(f!.colony.founded);
      expect(f!.gathersAt).toBeGreaterThanOrEqual(start);
      expect(f!.arrivesAt).toBeLessThan(start + GAME_DAY_S);
      expect(f!.leavesAt - f!.gathersAt).toBeCloseTo(SWARM_GATHER_S, 3);
      const hour = solarHourAt(siteNormal(f!.colony.parentSite), f!.leavesAt);
      expect(hour).toBeGreaterThan(9);
      expect(hour).toBeLessThan(15);
      expect(f!.arrivesAt).toBeGreaterThan(f!.leavesAt);
      const a = swarmPlaceAt(f!, f!.leavesAt), b = swarmPlaceAt(f!, f!.arrivesAt);
      a.n.forEach((v, k) => expect(v).toBeCloseTo(f!.from[k], 9));
      b.n.forEach((v, k) => expect(v).toBeCloseTo(f!.to[k], 9));
    }
  });

  it('settles past the horizon of the hive it left from that day on, and moves none of the hives founded before', () => {
    // Somebody standing there (eyes at 3 m) sees neither the new hive nor the 6 m tree it hangs in.
    const seen = (h: number) => EARTH_RADIUS * Math.acos(EARTH_RADIUS / (EARTH_RADIUS + h));
    expect(HORIZON_M).toBeGreaterThan(seen(3) + seen(6));
    const metres = (p1: readonly number[], p2: readonly number[]) => Math.acos(Math.min(1, p1[0] * p2[0] + p1[1] * p2[1] + p1[2] * p2[2])) * EARTH_RADIUS;
    let later = p;
    const after = founded.filter((f) => f!.colony.founded >= HORIZON_DAY);
    while (later.day < 200) {
      later = stepBees(later, beeGround);
      for (const c of later.colonies) if (c.founded === later.day) after.push(flightOf(c));
    }
    expect(after.length).toBeGreaterThan(200);
    // From the tree the one hangs in to the tree the other does, not from patch to patch.
    for (const f of after) expect(metres(f!.from, f!.to)).toBeGreaterThan(HORIZON_M);

    const asBefore = { ...beeGround, reach: undefined };
    let a = beeGenesis(beeGround), b = beeGenesis(asBefore);
    while (a.day < HORIZON_DAY - 1) { a = stepBees(a, beeGround); b = stepBees(b, asBefore); }
    expect(a).toEqual(b);
    const standing = new Map(a.colonies.map((c) => [c.id, c.site]));
    a = stepBees(a, beeGround);
    for (const c of a.colonies) if (c.founded < HORIZON_DAY) expect(standing.get(c.id)).toBe(c.site);
  });

  it('lets the wind carry a swarm to other land', () => {
    const near = new Set(beeGround.near(VILLAGE_SITE, false));
    const far = beeGround.near(VILLAGE_SITE, true);
    expect(WIND_RANGE_M).toBeGreaterThan(1000);
    expect(far.some((s) => !near.has(s))).toBe(true);
  });
});

describe('a swarm from the village', () => {
  it('leaves from where shared events put the hive when it gathers, not from where it hangs now', () => {
    seedDefaultBiome(SHARED_VILLAGE_ISLAND_ANCHOR);
    let p = beeGenesis(beeGround);
    while (!p.colonies.some((c) => c.parentSite === VILLAGE_SITE && c.site !== VILLAGE_SITE)) p = stepBees(p, beeGround);
    const c = p.colonies.find((x) => x.site !== VILLAGE_SITE)!;
    const before = flightOf(c)!;
    const down = (t: number) => recordNatureEvent('hive-down', HIVE_BODY_ID, SHARED_VILLAGE_ISLAND_ANCHOR, 0, 0, EARTH_EPOCH_MS + t * 1000);
    down(before.gathersAt + 10);
    expect(flightOf(c)).toEqual(before);
    down(before.gathersAt - 600);
    expect(flightOf(c)!.from).not.toEqual(before.from);
  });
});

describe('a wild hive', () => {
  const [first, second] = hostTrees(patch, colony);

  it('hangs one branch out from a standing tree of its patch', () => {
    const h = at([], T0);
    expect(h.treeId).toBe(`tree:${first.id}`);
    expect(Math.hypot(h.trunkRight, h.trunkForward)).toBeCloseTo(HIVE_REACH, 6);
    expect([h.x + h.trunkRight, h.z + h.trunkForward].map((v, i) => v - [first.x, first.z][i]).every((v) => Math.abs(v) < 1e-9)).toBe(true);
    expect(h.builtAt).toBeUndefined();
  });

  it('moves to the next tree once its own is felled and cleared, and back when that has grown again', () => {
    const e = [ev('fell', `tree:${first.id}`, T0)];
    expect(at(e, T0 + 1000).treeId).toBe(`tree:${first.id}`);
    const moved = at(e, T0 + TREE_CLEAR_MS + 1);
    expect(moved).toMatchObject({ treeId: `tree:${second.id}`, builtAt: T0 + TREE_CLEAR_MS, left: { at: T0 + TREE_CLEAR_MS } });
    expect(at(e, T0 + HEN_EVENT_TTL_MS)).toMatchObject({ treeId: `tree:${first.id}`, builtAt: T0 + HEN_EVENT_TTL_MS });
  });

  it('moves when it is broken, and is the same whatever order the news arrives in', () => {
    const id = `hive:${wildHiveId(colony)}`;
    const a = at([], T0);
    const broken = ev('hive-down', id, T0, a.x, a.z);
    const b = at([broken], T0 + 1);
    expect(b).toMatchObject({ treeId: `tree:${second.id}`, builtAt: T0 });
    const again = ev('hive-down', id, T0 + 60_000, b.x, b.z);
    const c = at([broken, again], T0 + 60_001);
    expect(c.treeId).not.toBe(b.treeId);
    expect(at([again, broken], T0 + 60_001)).toEqual(c);
  });

  it('does not hang in a tree felled before the bees came and not yet grown again', () => {
    const e = [ev('fell', `tree:${first.id}`, T0)];
    const founded = T0 + TREE_CLEAR_MS + 60_000;
    expect(at(e, founded + 1000, founded)).toMatchObject({ treeId: `tree:${second.id}`, builtAt: founded });
  });

  it('is gone while no tree is left, and ignores what happened before the bees came', () => {
    const all = hostTrees(patch, colony).map((t, i) => ev('fell', `tree:${t.id}`, T0 + i));
    expect(resolveWildHive(patch, colony, -Infinity, all, T0 + TREE_CLEAR_MS + 100)).toBeNull();
    expect(at([ev('hive-down', `hive:${wildHiveId(colony)}`, T0, at([], T0).x, at([], T0).z)], T0 + 5000, T0 + 2000).treeId).toBe(`tree:${first.id}`);
  });

  it('is forgotten as broken after an hour, unlike the village hive', () => {
    const old = ev('hive-down', `hive:${wildHiveId(colony)}`, T0);
    expect(acceptPeerNatureEvent(old, T0 + HEN_EVENT_TTL_MS + 1)).toBe(false);
    expect(acceptPeerNatureEvent(old, T0 + 1)).toBe(true);
    expect(listNatureEvents(patch.anchorId)).toHaveLength(1);
  });
});

describe('hive blocks', () => {
  beforeEach(() => { syncWildLand(siteNormal(site), T0); });
  afterEach(() => clearWildLand());

  it('are not remembered as a piece this player took when the bees move on', () => {
    const engine = getBuilderBlockEngine();
    engine.placeBlock({ id: 'bee-test', kind: 'hive', anchorPeerId: patch.anchorId, rightOffset: 0, forwardOffset: 0, meta: { wild: true } });
    engine.removeBlock('hive:bee-test');
    expect(isWildPieceTaken('hive:bee-test', 'stone', Date.now())).toBe(false);
  });
});

it('starts from the village frame', () => {
  expect(siteNormal(VILLAGE_SITE)).toEqual(getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal);
});

it('does not count the extra flowers, so the history of the bees stands', () => {
  const patch = wildPatch(site)!;
  expect(patch.blooms.length).toBeGreaterThan(0);
  const flowers = patch.pieces.filter((p) => p.kind === 'flower').length;
  expect(beeGround.place(site).forage).toBeCloseTo(0.85 + 0.05 * flowers);
  expect(new Set([...patch.pieces, ...patch.blooms].map((p) => p.id)).size).toBe(patch.pieces.length + patch.blooms.length);
});
