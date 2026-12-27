import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/uqrc/fieldEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/uqrc/fieldEngine')>()),
  getSharedFieldEngine: () => ({ getCurvatureForText: () => 0, getQScore: () => 0, isWarmedUp: () => false }),
}));
let stores: Record<string, Record<string, number>> | null = null;
vi.mock('../npcPersistence', () => ({
  scheduleNpcStoresSave: () => {},
  flushNpcStoresSave: () => {},
  loadNpcStores: async () => stores,
}));

import { EARTH_EPOCH_MS } from '@/lib/brain/earth';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { homePlotIndex, homePlots } from '../villageHomeSlots';
import { HOME_BLOCK_KIND, syncVillageHomes, _resetVillageHomesForTest } from '../villageHomeBlocks';
import { VILLAGE_FOUNDED_MS, arrivalMs, isVillageBorn } from '../villageArrival';
import { ageYearsAt, villagersAt } from '../villageRoster';
import { syncVillageRoster } from '../villageRosterSync';
import { listNpcs, _resetRegistryForTest } from '../npcRegistry';
import { spawnNpc } from '../npcEngine';
import { _resetChemistryForTest } from '../npcChemistry';
import { vectorDistance } from '../personalitySeed';
import { INITIAL_NPCS } from '../seedCommunity';
import { NPC_CAP, PERSONALITY_UNIQUENESS_EPS } from '../npcTypes';

const DAY = 24 * 3_600_000;
const NOW = Date.UTC(2026, 11, 27, 21, 0, 0);
const FOUNDERS = INITIAL_NPCS.map((n) => n.name);

describe('the shared roster', () => {
  it('has the founders and a child for each day since', () => {
    const names = villagersAt(NOW).map((v) => v.name);
    expect(names.slice(0, 8)).toEqual(FOUNDERS);
    // Pinned on purpose: a change here gives every player another village.
    expect(names.slice(8)).toMatchInlineSnapshot(`
      [
        "CA-apc0",
        "EA-apco",
        "EC-apdc",
        "EB-ape0",
        "BE-apeo",
        "AE-apfc",
        "CC-apg0",
      ]
    `);
  });

  it('gives the same village whichever moment a device asks about first', async () => {
    const forward = villagersAt(NOW + 40 * DAY);
    vi.resetModules();
    const other = await import('../villageRoster');
    other.villagersAt(NOW + 300 * DAY);
    expect(other.villagersAt(NOW + 40 * DAY)).toEqual(forward);
    expect(other.villagersAt(NOW)).toEqual(villagersAt(NOW));
  });

  it('grows by a hut a day until it is full, then renews itself, for years', () => {
    let before = new Set(FOUNDERS);
    for (let d = 0; d < 1200; d++) {
      const ms = VILLAGE_FOUNDED_MS + d * DAY + 3_600_000;
      const here = villagersAt(ms);
      const names = here.map((v) => v.name);
      expect(names.slice(0, 8)).toEqual(FOUNDERS);
      expect(here.length).toBeLessThanOrEqual(NPC_CAP);
      expect(here.length).toBeGreaterThanOrEqual(Math.min(8 + d, 22));
      if (d > 0) expect(names.filter((n) => !before.has(n)).length).toBe(1);
      expect(new Set(names).size).toBe(names.length);
      const plots = here.map((v) => v.homePlot);
      expect(new Set(plots).size).toBe(plots.length);
      expect(Math.max(...plots)).toBeLessThan(homePlots().length);
      const child = here[here.length - 1];
      for (const v of here) if (v !== child) expect(vectorDistance(v.seed, child.seed)).toBeGreaterThanOrEqual(PERSONALITY_UNIQUENESS_EPS);
      if (d > 0) {
        expect(isVillageBorn(child.name)).toBe(true);
        // Its home is started in the hour it is born.
        expect(arrivalMs(child.name)).toBe(child.bornMs);
        const then = villagersAt(child.bornMs);
        const kin = child.parents.map((p) => then.find((v) => v.name === p)!);
        expect(kin.map((p) => p.sex)).toEqual(['female', 'male']);
        for (const p of kin) expect(ageYearsAt(p, child.bornMs)).toBeGreaterThanOrEqual(6);
      }
      before = new Set(names);
    }
  });
});

describe('every device shows the shared roster', () => {
  const houses = () => getBuilderBlockEngine().listBlocks((b) => b.kind === HOME_BLOCK_KIND);
  const seconds = (ms: number) => (ms - EARTH_EPOCH_MS) / 1000;
  /** What a player sees: who is there, and where their homes stand. */
  const village = (ms: number) => {
    syncVillageRoster('village', ms);
    syncVillageHomes(listNpcs(), seconds(ms));
    return {
      names: listNpcs().map((n) => n.name).sort(),
      homes: houses().map((b) => `${b.meta.npcName}@${b.rightOffset},${b.forwardOffset}`).sort(),
    };
  };
  const reset = () => {
    for (const b of houses()) getBuilderBlockEngine().removeBlock(b.bodyId);
    _resetRegistryForTest();
    _resetVillageHomesForTest();
    _resetChemistryForTest();
  };
  beforeEach(reset);
  afterEach(reset);

  it('ends up the same whether the player just arrived, stayed for weeks or brought other villagers', () => {
    const later = NOW + 30 * DAY;
    const fresh = village(later);
    expect(fresh.homes.length).toBe(fresh.names.length);
    expect(fresh.homes.length).toBeGreaterThan(20);

    reset();
    for (let ms = VILLAGE_FOUNDED_MS; ms < later; ms += 7 * 3_600_000) village(ms);
    expect(village(later)).toEqual(fresh);

    // Villagers only this device ever had, one of them on somebody's plot.
    reset();
    spawnNpc({ name: 'AB-255s', sex: 'male', anchorPeerId: 'village', seed: 'x', homePlot: homePlotIndex(fresh.names.find(isVillageBorn)!) });
    spawnNpc({ name: 'CC-255t', sex: 'female', anchorPeerId: 'village', seed: 'y' });
    expect(village(later)).toEqual(fresh);
  });

  it('restores what each villager had gathered, and nobody who is not in the roster', async () => {
    // The modules the boot loads, which are other copies once a test has reset them.
    const earth = await import('@/lib/brain/earth');
    const registry = await import('../npcRegistry');
    const chemistry = await import('../npcChemistry');
    const { bootNpcWorld } = await import('../bootNpcWorld');
    const { stopNpcTickScheduler } = await import('../npcTickScheduler');
    earth.setEarthPoseTime(seconds(NOW));
    stores = { Aria: { food: 6, water: 5 }, 'AB-255s': { food: 9 } };
    await bootNpcWorld('village');
    stopNpcTickScheduler();
    earth.setEarthPoseTime(null);
    const here = registry.listNpcs();
    expect(here.map((n) => n.name)).toEqual(villagersAt(NOW).map((v) => v.name));
    expect(chemistry.getInventory(here.find((n) => n.name === 'Aria')!.id)).toMatchObject({ food: 6, water: 5 });
  });
});
