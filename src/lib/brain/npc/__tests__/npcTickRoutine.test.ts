import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/uqrc/fieldEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/uqrc/fieldEngine')>()),
  getSharedFieldEngine: () => ({
    getCurvatureForText: () => 0,
    getQScore: () => 0,
    isWarmedUp: () => false,
  }),
}));
vi.mock('../npcPersistence', () => ({
  scheduleNpcStoresSave: () => {},
  flushNpcStoresSave: () => {},
  loadNpcStores: async () => null,
}));
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { EARTH_EPOCH_MS, GAME_DAY_SECONDS, setEarthPoseTime } from '@/lib/brain/earth';
import { listNpcs, _resetRegistryForTest } from '../npcRegistry';
import { npcWalkSpeed, startNpcTickScheduler, _resetTickSchedulerForTest } from '../npcTickScheduler';
import { retainNpcScene, reportNpcViewerDistance, _resetNpcSceneGateForTest } from '../npcSceneGate';
import { villageNoonSeconds, villagePlan, villagerClock, villagerSeconds } from '../villageSchedule';
import { stalkCatch } from '../henCatch';
import { getInventory } from '../npcChemistry';
import { FOOD_PER_HEN } from '@/lib/brain/land/chickens';
import { listNatureEvents, _resetNatureEventsForTest } from '@/lib/world/natureEventsStore';
import { npcIdForName } from '../npcIdentity';
import { setBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';

describe('NPC heartbeat follows the shared routine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Solar 07:42 on day 30: villagers are up and moving between water, meals and work.
    const dawn = villageNoonSeconds() + (30 + (7.7 - 12) / 24) * GAME_DAY_SECONDS;
    vi.setSystemTime(EARTH_EPOCH_MS + Math.round(dawn * 1000));
    _resetRegistryForTest();
    _resetTickSchedulerForTest();
    _resetNpcSceneGateForTest();
    retainNpcScene();
    reportNpcViewerDistance(0);
  });
  afterEach(() => {
    _resetTickSchedulerForTest();
    setEarthPoseTime(null);
    setBuilderRenderMode('light');
    vi.useRealTimers();
  });

  it.each(['light', 'base', 'game'] as const)('seeds villagers with name ids and keeps each on its scheduled spot (%s)', (mode) => {
    setBuilderRenderMode(mode);
    startNpcTickScheduler();
    const roster = listNpcs();
    expect(roster.length).toBe(8);
    for (const npc of roster) expect(npc.id).toBe(npcIdForName(npc.name));

    // Pin the shared clock and step it one beat at a time, so every beat
    // reads a known instant.
    let t = (Date.now() - EARTH_EPOCH_MS) / 1000;
    setEarthPoseTime(t);
    vi.advanceTimersByTime(200); // first beat: snap to the routine
    const check = () => {
      for (const npc of listNpcs()) {
        const p = villagePlan(npc, t, npcWalkSpeed(npc));
        expect(Math.hypot(npc.tx - p.tx, npc.tz - p.tz)).toBeLessThan(1e-9);
        expect(npc.currentDrive).toBe(p.drive);
      }
    };
    check();
    const before = new Map(listNpcs().map((n) => [n.id, [n.tx, n.tz]]));
    for (let beat = 0; beat < 8 * 90; beat++) {
      t += 0.125;
      setEarthPoseTime(t);
      vi.advanceTimersByTime(125);
    }
    check();
    const walked = listNpcs().filter((n) => {
      const [x, z] = before.get(n.id)!;
      return Math.hypot(n.tx - x, n.tz - z) > 1;
    });
    expect(walked.length).toBeGreaterThan(0);
  });

  it('lets a hunter bring home a hen that was there, which is then gone for everyone', () => {
    _resetNatureEventsForTest();
    startNpcTickScheduler();
    const day = villagerClock(listNpcs()[0].name, villageNoonSeconds()).day + 40;
    // The first catch of that day, by whoever makes it.
    const first = listNpcs().flatMap((npc) => {
      for (let h = 6; h < 18; h += 0.25) {
        const end = villagerSeconds(npc.name, day * 24 + h + 0.24);
        const c = stalkCatch(npc, end, npcWalkSpeed(npc));
        if (c) return [{ npc, c }];
      }
      return [];
    }).sort((a, b) => a.c.at - b.c.at)[0];
    vi.setSystemTime(first.c.ms - 1000);
    setEarthPoseTime(first.c.at - 1);
    vi.advanceTimersByTime(200);
    const food = () => getInventory(first.npc.id).food;
    const before = food();
    expect(listNatureEvents()).toEqual([]);
    setEarthPoseTime(first.c.at + 0.5);
    vi.advanceTimersByTime(1500);
    expect(listNatureEvents().map((e) => [e.kind, e.blockId, e.at])).toEqual([['hen-caught', first.c.hen.id, first.c.ms]]);
    expect(food() - before).toBe(FOOD_PER_HEN);
  });
});
