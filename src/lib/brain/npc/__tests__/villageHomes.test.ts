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
  scheduleNpcRosterSave: () => {},
  flushNpcRosterSave: () => {},
  loadNpcRoster: async () => null,
}));
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { EARTH_EPOCH_MS, GAME_DAY_SECONDS, setEarthPoseTime } from '@/lib/brain/earth';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { listResourceSites, _resetResourceSitesForTest } from '@/lib/world/baseResources';
import { digClay, interact, stationWork } from '@/lib/world/wetWork';
import { craftStations } from '../villageCraftYard';
import {
  BUILD_EVENINGS,
  firstBuildDay,
  homeSpot,
  villageNoonSeconds,
  villagePlan,
  villagerClock,
} from '../villageSchedule';
import { VILLAGE_FOUNDED_MS, arrivalMs } from '../villageArrival';
import { buildStage, homeFinished, homeProgress, hutPlacement } from '../villageHomes';
import { homeBodyId } from '../villageHomeBlocks';
import { HUT_R, HUT_ROOF_R, HUT_SETBACK_M } from '../villageHomeShape';
import { seedFromString } from '../personalitySeed';
import { INITIAL_NPCS } from '../seedCommunity';
import { listNpcs, _resetRegistryForTest } from '../npcRegistry';
import { npcWalkSpeed, startNpcTickScheduler, _resetTickSchedulerForTest } from '../npcTickScheduler';
import { retainNpcScene, reportNpcViewerDistance, _resetNpcSceneGateForTest } from '../npcSceneGate';
import { deposit, getInventory, _resetChemistryForTest } from '../npcChemistry';
import type { Npc } from '../npcTypes';

const SPEED = 4.8;
const villager = (name: string) => ({ name, seed: seedFromString(`npc:${name}`) });

/** Epoch (pose) seconds of `name`'s own solar `hour` on its day `day`. */
function atVillager(name: string, day: number, hour: number): number {
  // villagerClock is linear in seconds: solve from two samples.
  const t0 = villageNoonSeconds();
  const c0 = villagerClock(name, t0);
  const u0 = c0.day + c0.hour / 24;
  return t0 + (day + hour / 24 - u0) * GAME_DAY_SECONDS;
}

describe('home building on the shared clock', () => {
  it('starts the starters on the founding evening and children after their birth hour', () => {
    expect(arrivalMs('Aria')).toBe(VILLAGE_FOUNDED_MS);
    const slot = Math.floor(VILLAGE_FOUNDED_MS / 3_600_000) + 30;
    expect(arrivalMs(`AB-${slot.toString(36)}`)).toBe((slot + 1) * 3_600_000);
    // A child "born" before the founding still waits for it.
    expect(arrivalMs('AB-1')).toBe(VILLAGE_FOUNDED_MS);
  });

  it('crafts a home material and then builds on each of the first three evenings', () => {
    for (const spec of INITIAL_NPCS) {
      const v = villager(spec.name);
      const first = firstBuildDay(spec.name);
      const materials = ['station:stonecutter', 'station:brickworks', 'station:thatcher'];
      for (let k = 0; k < BUILD_EVENINGS; k++) {
        const craft = villagePlan(v, atVillager(spec.name, first + k, 19), SPEED);
        expect(craft.drive).toBe('craft');
        expect(craft.siteId?.startsWith(materials[k])).toBe(true);
        const build = villagePlan(v, atVillager(spec.name, first + k, 21), SPEED);
        expect(build.drive).toBe('build');
        expect(build.arrived).toBe(true);
        expect(build.tx).toBeCloseTo(homeSpot(spec.name).tx, 9);
        expect(build.tz).toBeCloseTo(homeSpot(spec.name).tz, 9);
      }
      // Home finished: the evening is its own again, and nothing before arrival either.
      for (const day of [first + BUILD_EVENINGS, first - 1]) {
        expect(['craft', 'build']).not.toContain(villagePlan(v, atVillager(spec.name, day, 20), SPEED).drive);
      }
    }
  });

  it('raises the home a stage per evening and finishes it by the third bedtime', () => {
    const name = 'Cleo';
    const first = firstBuildDay(name);
    expect(homeProgress(name, atVillager(name, first, 19))).toBe(0);
    expect(homeProgress(name, atVillager(name, first, 23))).toBeCloseTo(1 / 3, 9);
    expect(buildStage(homeProgress(name, atVillager(name, first + 1, 12)))).toBe(1);
    expect(homeProgress(name, atVillager(name, first + 1, 23))).toBeCloseTo(2 / 3, 9);
    expect(homeFinished(name, atVillager(name, first + 2, 21.4))).toBe(false);
    expect(homeFinished(name, atVillager(name, first + 2, 21.6))).toBe(true);
    let prev = 0;
    for (let s = atVillager(name, first, 0); s < atVillager(name, first + 4, 0); s += 300) {
      const p = homeProgress(name, s);
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
    expect(prev).toBe(1);
  });

  it('stands each hut behind its home spot with the door facing the village centre', () => {
    for (const spec of INITIAL_NPCS) {
      const h = homeSpot(spec.name);
      const hut = hutPlacement(spec.name);
      const door = [hut.tx + Math.sin(hut.yaw) * HUT_R, hut.tz + Math.cos(hut.yaw) * HUT_R];
      expect(Math.hypot(door[0], door[1])).toBeLessThan(Math.hypot(hut.tx, hut.tz));
      // The door step is one stride outside the doorway.
      expect(Math.hypot(door[0] - h.tx, door[1] - h.tz)).toBeCloseTo(HUT_SETBACK_M - HUT_R, 6);
    }
  });
});

describe('crafting makes home materials', () => {
  beforeEach(() => { _resetChemistryForTest(); _resetResourceSitesForTest(); });

  it('gathers rock, clay, dirt and fiber from the world, without new sites', () => {
    const sites = listResourceSites();
    expect(sites.filter((s) => s.kind === 'stone').length).toBe(8); // the biome's boulders
    expect(sites.some((s) => s.kind === 'fiber')).toBe(true);       // its grass
    const npc = { id: 'npc-t', name: 'T', skills: {} } as unknown as Npc;
    const site = (kind: string) => sites.find((s) => s.kind === kind)!;
    expect(interact(npc, 'craft', site('stone'), new Set(['mine'])).ok).toBe(true);
    expect(interact(npc, 'craft', site('fiber')).ok).toBe(true);
    expect(digClay(npc).ok).toBe(true);
    expect(getInventory(npc.id)).toMatchObject({ rock: 2, fiber: 1, clay: 1, dirt: 1 });
    // Crafting no longer chops wood.
    expect(interact(npc, 'craft', site('wood')).ok).toBe(false);
  });

  it('turns that stock into stone, bricks, thatch and planks at the stations', () => {
    const npc = { id: 'npc-s', name: 'S', skills: {} } as unknown as Npc;
    expect(stationWork(npc, 'stonecutter').ok).toBe(false); // nothing to work yet
    deposit(npc.id, 'rock', 1);
    deposit(npc.id, 'clay', 1);
    deposit(npc.id, 'dirt', 1);
    deposit(npc.id, 'fiber', 2);
    deposit(npc.id, 'wood', 3);
    for (const id of ['stonecutter', 'brickworks', 'thatcher', 'sawpit'] as const) {
      expect(stationWork(npc, id).ok).toBe(true);
    }
    expect(getInventory(npc.id)).toMatchObject({
      stone: 1, bricks: 1, thatch: 1, planks: 1, rock: 0, clay: 0, dirt: 0, fiber: 0, wood: 1,
    });
  });

  it('gives the one workshop four bays, clear of every home', () => {
    const labels = craftStations().map((s) => s.label);
    expect(labels).toEqual(['Sawpit', 'Stonecutter', 'Brickworks', 'Thatcher']);
    for (const spec of INITIAL_NPCS) {
      const hut = hutPlacement(spec.name);
      for (const st of craftStations()) expect(Math.hypot(st.tx - hut.tx, st.tz - hut.tz)).toBeGreaterThan(3);
    }
  });
});

describe('villagers sleep inside finished homes', () => {
  let t = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    // Solar 02:00 the night after the third building evening.
    const name = 'Aria';
    t = atVillager(name, firstBuildDay(name) + BUILD_EVENINGS, 2);
    vi.setSystemTime(EARTH_EPOCH_MS + Math.round(t * 1000));
    _resetRegistryForTest();
    _resetTickSchedulerForTest();
    _resetNpcSceneGateForTest();
    retainNpcScene();
    reportNpcViewerDistance(0);
  });
  afterEach(() => {
    _resetTickSchedulerForTest();
    setEarthPoseTime(null);
    vi.useRealTimers();
  });

  it('rests every villager inside its finished home with the hearth lit', () => {
    startNpcTickScheduler();
    setEarthPoseTime(t);
    vi.advanceTimersByTime(250);
    const engine = getBuilderBlockEngine();
    const roster = listNpcs();
    expect(roster.length).toBe(8);
    for (const npc of roster) {
      expect(villagePlan(npc, t, npcWalkSpeed(npc)).drive).toBe('rest');
      expect(npc.indoors).toBe(true);
      const home = engine.getBlock(homeBodyId(npc.id));
      expect(home?.meta.progress).toBe(1);
      expect(home?.meta.occupied).toBe(true);
    }

    // Morning: a hearth stays lit only while its owner is inside, asleep or at a meal.
    const morning = atVillager('Aria', firstBuildDay('Aria') + BUILD_EVENINGS, 9);
    setEarthPoseTime(morning);
    vi.setSystemTime(EARTH_EPOCH_MS + Math.round(morning * 1000));
    vi.advanceTimersByTime(1250);
    let out = 0;
    for (const npc of listNpcs()) {
      const p = villagePlan(npc, morning, npcWalkSpeed(npc));
      const inside = (p.drive === 'rest' || p.drive === 'eat') && p.arrived;
      if (!inside) out += 1;
      expect(npc.indoors).toBe(inside);
      expect(engine.getBlock(homeBodyId(npc.id))?.meta.occupied).toBe(inside);
    }
    expect(out).toBeGreaterThan(4);
  });
});

describe('home plots', () => {
  it('has a plot for a full village, clear of the biome, sites and each other', async () => {
    const { homePlots, homePlot } = await import('../villageHomeSlots');
    const { NPC_CAP } = await import('../npcTypes');
    const { seedDefaultBiome } = await import('@/lib/brain/nature/natureSeed');
    const plots = homePlots();
    expect(plots.length).toBeGreaterThanOrEqual(NPC_CAP);
    const huts = plots.map((p) => {
      const r = Math.hypot(p.tx, p.tz);
      return { x: p.tx * (1 + HUT_SETBACK_M / r), z: p.tz * (1 + HUT_SETBACK_M / r) };
    });
    for (let i = 0; i < huts.length; i++) {
      for (let j = i + 1; j < huts.length; j++) {
        expect(Math.hypot(huts[i].x - huts[j].x, huts[i].z - huts[j].z)).toBeGreaterThan(HUT_ROOF_R * 2 + 1);
      }
    }
    const anchor = 'swarm-shared-village';
    seedDefaultBiome(anchor);
    const solid = getBuilderBlockEngine().listBlocks((b) => b.anchorPeerId === anchor
      && ['tree', 'stone', 'hive', 'water'].includes(b.kind));
    expect(solid.length).toBeGreaterThan(10);
    for (const h of huts) {
      for (const b of solid) {
        expect(Math.hypot(h.x - b.rightOffset, h.z - b.forwardOffset)).toBeGreaterThan(2.2);
      }
    }
    // The eight starters each have their own plot.
    const spots = new Set(INITIAL_NPCS.map((s) => JSON.stringify(homePlot(s.name))));
    expect(spots.size).toBe(INITIAL_NPCS.length);
  });
});
