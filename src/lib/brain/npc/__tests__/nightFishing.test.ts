import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/uqrc/fieldEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/uqrc/fieldEngine')>()),
  getSharedFieldEngine: () => ({ getCurvatureForText: () => 0, getQScore: () => 0, isWarmedUp: () => false }),
}));
vi.mock('../npcPersistence', () => ({
  scheduleNpcStoresSave: () => {}, flushNpcStoresSave: () => {}, loadNpcStores: async () => null,
}));
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { setBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { EARTH_EPOCH_MS, GAME_DAY_SECONDS, setEarthPoseTime } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { VILLAGE_SHARK_ROD, VILLAGE_SHARK_ROD_ID, rodHandling } from '@/lib/brain/sea/rodCraft';
import { arcMetres, getSeaLife, seaPoseAt } from '@/lib/brain/sea/seaLife';
import { recordSharkCaught, sharkGone } from '@/lib/brain/sea/sharks';
import { _resetNatureEventsForTest, listNatureEvents } from '@/lib/world/natureEventsStore';
import { villageNormal } from '../homeIsland';
import { getInventory } from '../npcChemistry';
import { listNpcs, _resetRegistryForTest } from '../npcRegistry';
import { retainNpcScene, reportNpcViewerDistance, _resetNpcSceneGateForTest } from '../npcSceneGate';
import { npcWalkSpeed, startNpcTickScheduler, _resetTickSchedulerForTest } from '../npcTickScheduler';
import { toolKindOf } from '../npcTools';
import { SHARK_NIGHTS_FROM_MS, baitSpot, sharkTurn } from '../nightFishing';
import { seedFromString } from '../personalitySeed';
import { INITIAL_NPCS } from '../seedCommunity';
import { landShark, nightCatch, _resetSharkCatchForTest } from '../sharkCatch';
import { npcActivity } from '../talk/activity';
import { NIGHT_REST_H } from '../villageNeeds';
import { pubRole } from '../villagePub';
import { gatheredOn, lifeAt, villagePlan, villagerClock, villagerDay, villagerSeconds } from '../villageSchedule';

const SPEED = 4.8;
const MODES = ['light', 'base', 'game'] as const;
const villagers = INITIAL_NPCS.map((n) => ({ name: n.name, seed: seedFromString(n.baseString) }));
const started = villagerClock('Aria', (SHARK_NIGHTS_FROM_MS - EARTH_EPOCH_MS) / 1000).day;
const first = started + 2;
const plan = (v: (typeof villagers)[number], day: number, h: number, mode: (typeof MODES)[number]) =>
  villagePlan(v, villagerSeconds(v.name, day * 24 + h), SPEED, mode);

beforeEach(() => { _resetNatureEventsForTest(); _resetSharkCatchForTest(); });

describe('nights at the beach', () => {
  it('send two founders a night, by turns, never one who is at the pub', () => {
    const been = new Set<string>();
    for (let d = first; d < first + 8; d++) {
      const out = villagers.filter((v) => sharkTurn(v.name, d) !== null);
      expect(out.map((v) => sharkTurn(v.name, d)).sort()).toEqual([0, 1]);
      for (const v of out) { expect(pubRole(v.name, d)).toBeNull(); been.add(v.name); }
      for (const mode of ['light', 'base'] as const) for (const v of villagers) {
        expect(plan(v, d, 23.5, mode).sharks).toBe(sharkTurn(v.name, d));
        expect(plan(v, d, 25, mode).sharks).toBe(sharkTurn(v.name, d));
        expect(plan(v, d, 27, mode).drive).toBe('rest');
      }
    }
    expect(been.size).toBe(villagers.length);
  });

  it('begin on a set night and leave the ones before, and what the stand sells, alone', () => {
    for (const v of villagers) for (let d = started - 10; d < started; d++) for (const mode of MODES) {
      expect(plan(v, d - 1, NIGHT_REST_H + 1, mode).sharks).toBeNull();
    }
    for (const v of villagers) for (let d = first; d < first + 8; d++) {
      expect(villagerDay(v, d, 'light').some((s) => s.sharks !== undefined)).toBe(false);
      const night = gatheredOn(v, d, 24).reduce((sum, g) => sum + g.hours, 0) - gatheredOn(v, d, 21).reduce((sum, g) => sum + g.hours, 0);
      expect(night).toBe(0);
    }
  });

  it.each(MODES)('are spent at the edge of the sea, and walked to and from without a jump (%s)', (mode) => {
    let nights = 0;
    for (const v of villagers) for (let d = first; d < first + 4; d++) {
      let prev: { tx: number; tz: number } | null = null;
      for (let s = villagerSeconds(v.name, d * 24 + 20); s < villagerSeconds(v.name, d * 24 + 30); s += 2) {
        const p = villagePlan(v, s, SPEED, mode);
        if (prev && Math.hypot(p.tx - prev.tx, p.tz - prev.tz) > SPEED * 2 + 1e-6) throw new Error(`${v.name} jumps on day ${d}`);
        prev = p;
        if (p.sharks === null || !p.arrived) continue;
        nights += 1;
        expect(p.drive).toBe('fish');
        const ground = groundElevationAt(villageNormal(p.tx, p.tz));
        expect(ground).toBeGreaterThan(-0.4);
        expect(ground).toBeLessThan(0.8);
      }
    }
    expect(nights).toBeGreaterThan(100);
  });

  it('are chosen freely on Game, and leave everybody well', () => {
    let trips = 0;
    let hours = 0;
    for (const v of villagers) for (let d = first; d < first + 60; d++) {
      const segs = villagerDay(v, d, 'game');
      segs.forEach((s, i) => {
        if (s.sharks === undefined) return;
        trips += 1;
        hours += (segs[i + 1]?.start ?? 24) - s.start;
        expect(s.start >= 20 || s.start < 4).toBe(true);
      });
      expect(lifeAt(v, d)!.health).toBeGreaterThan(0.5);
    }
    expect(trips).toBeGreaterThan(20);
    expect(hours / trips).toBeGreaterThan(0.5);
  });
});

describe('landing a shark', () => {
  const catches = (mode: (typeof MODES)[number], days: number) => {
    const out: { v: (typeof villagers)[number]; c: NonNullable<ReturnType<typeof nightCatch>> }[] = [];
    for (let d = first; d < first + days; d++) for (const v of villagers) {
      const c = nightCatch(v, villagerSeconds(v.name, d * 24 + 23), SPEED, mode);
      if (c) out.push({ v, c });
    }
    return out;
  };

  it('takes a shark rod and a shark within its reach, and happens on many nights but not all', () => {
    expect(toolKindOf(VILLAGE_SHARK_ROD_ID)).toBe('fish');
    const reach = rodHandling(VILLAGE_SHARK_ROD).sharkRange;
    const all = catches('light', 30);
    expect(all.length).toBeGreaterThan(20);
    expect(all.length).toBeLessThan(60);
    for (const { v, c } of all) {
      const p = villagePlan(v, c.at, SPEED, 'light');
      expect(p.arrived).toBe(true);
      const bait = baitSpot(p.sharks!);
      const shark = getSeaLife().find((x) => x.id === c.sharkId)!;
      expect(arcMetres(villageNormal(bait.tx, bait.tz), seaPoseAt(shark, c.at).n)).toBeLessThanOrEqual(reach);
    }
    expect(catches('game', 60).length).toBeGreaterThan(5);
  });

  it('is one event with one moment, and gone from the sea for everyone', () => {
    const { v, c } = catches('light', 30)[0];
    expect(landShark(v, c.at - 1, SPEED)).toBeNull();
    expect(listNatureEvents()).toHaveLength(0);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(c.ms + 500);
      expect(landShark(v, c.at + 0.5, SPEED)).toEqual(c);
      const told = listNatureEvents();
      expect(told).toHaveLength(1);
      expect(sharkGone(c.sharkId, c.ms + 1000)).toBe(true);
      // Another device, a little later, tells the very same event.
      _resetNatureEventsForTest();
      _resetSharkCatchForTest();
      landShark(v, c.at + 30, SPEED);
      expect(listNatureEvents()).toEqual(told);
    } finally { vi.useRealTimers(); }
  });

  it('loses a shark a player has just caught', () => {
    const { v, c } = catches('light', 30)[0];
    vi.useFakeTimers();
    try {
      vi.setSystemTime(c.ms + 500);
      recordSharkCaught(c.sharkId, c.ms - 60_000);
      expect(landShark(v, c.at + 0.5, SPEED)).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

describe('the heartbeat at night', () => {
  afterEach(() => {
    _resetTickSchedulerForTest();
    setEarthPoseTime(null);
    setBuilderRenderMode('light');
    vi.useRealTimers();
  });

  it('has the villager fish, land its shark, eat of it and say what it is doing', () => {
    vi.useFakeTimers();
    vi.setSystemTime(EARTH_EPOCH_MS + villagerSeconds('Aria', first * 24 + 12) * 1000);
    _resetRegistryForTest();
    _resetTickSchedulerForTest();
    _resetNpcSceneGateForTest();
    retainNpcScene();
    reportNpcViewerDistance(0);
    startNpcTickScheduler();
    // The first catch by any founder, at the speed it really walks.
    const found = Array.from({ length: 12 }, (_, i) => listNpcs()
      .map((n) => ({ n, c: nightCatch(n, villagerSeconds(n.name, (first + i) * 24 + 23), npcWalkSpeed(n)) }))).flat().find((x) => x.c)!;
    const c = found.c!;
    const now = () => listNpcs().find((n) => n.name === found.n.name)!;
    const go = (t: number) => { vi.setSystemTime(EARTH_EPOCH_MS + t * 1000); setEarthPoseTime(t); vi.advanceTimersByTime(250); };

    go(c.at - 20);
    for (let s = -19.75; s < -1; s += 0.25) go(c.at + s);
    expect(now().sharkNight).toBe('fishing');
    expect(npcActivity(now(), c.at - 2).doing).toBe('fishing for sharks');
    const food = getInventory(found.n.id).food;
    for (let s = -1; s < 5; s += 0.25) go(c.at + s);
    expect(now().sharkNight).toBe('landed');
    expect(getInventory(found.n.id).food).toBe(food + 5);
    // Next day it is over.
    go(c.at + GAME_DAY_SECONDS / 2);
    go(c.at + GAME_DAY_SECONDS / 2 + 0.25);
    expect(now().sharkNight).toBeUndefined();
  });
});
