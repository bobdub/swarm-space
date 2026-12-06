import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { SavedNpc } from '../npcPersistence';

vi.mock('@/lib/uqrc/fieldEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/uqrc/fieldEngine')>()),
  getSharedFieldEngine: () => ({ getCurvatureForText: () => 0, injectBatch: () => {} }),
}));
let saved: SavedNpc[] | null = null;
vi.mock('../npcPersistence', () => ({
  scheduleNpcRosterSave: () => {},
  flushNpcRosterSave: () => {},
  loadNpcRoster: async () => saved,
}));
vi.mock('../npcTickScheduler', () => ({ startNpcTickScheduler: () => {} }));
vi.mock('../npcSceneGate', () => ({ isNpcSceneActive: () => true }));
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { _resetRegistryForTest } from '../npcRegistry';
import { _resetChemistryForTest } from '../npcChemistry';
import { seedFromString } from '../personalitySeed';
import { _resetReproductionForTest } from '../reproductionScheduler';

function savedVillager(name: string, sex: 'female' | 'male', ageYears: number, food: number, water: number): SavedNpc {
  return {
    id: `old-${name}`, name, sex, seed: seedFromString(`npc:${name}`), anchorPeerId: 'village',
    tx: 0, tz: 0, body: [], skills: {}, ageYears, bornAt: '2026-11-29T00:00:00.000Z',
    inventory: { food, water, wood: 2, fiber: 0, hides: 0 },
  };
}

describe('a saved village keeps what it needs to have children', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    _resetRegistryForTest();
    _resetChemistryForTest();
    _resetReproductionForTest();
  });
  afterEach(() => {
    _resetReproductionForTest();
    vi.useRealTimers();
  });

  it('restores age, birth time and stores on boot, then the grown pair has a child', async () => {
    saved = [
      savedVillager('Aria', 'female', 7.5, 6, 6),
      savedVillager('Beth', 'female', 2, 0, 1),
      savedVillager('Ash', 'male', 9, 5, 5),
      savedVillager('Bren', 'male', 6.2, 4, 4),
    ];
    const { bootNpcWorld } = await import('../bootNpcWorld');
    const reg = await import('../npcRegistry');
    const chem = await import('../npcChemistry');
    await bootNpcWorld('village');

    const byName = new Map(reg.listNpcs().map((n) => [n.name, n]));
    expect(byName.size).toBe(4);
    expect(byName.get('Aria')!.ageYears).toBe(7.5);
    expect(byName.get('Aria')!.bornAt).toBe('2026-11-29T00:00:00.000Z');
    expect(byName.get('Beth')!.ageYears).toBe(2);
    expect(chem.getInventory(byName.get('Aria')!.id)).toMatchObject({ food: 6, water: 6, wood: 2 });

    // Harmony has to hold for 600 brain-seconds: five 30 s checks.
    await vi.advanceTimersByTimeAsync(6 * 30_000);
    const kids = reg.listNpcs().filter((n) => !byName.has(n.name));
    expect(kids.length).toBeGreaterThan(0);
    expect(kids.every((k) => k.ageYears === 0)).toBe(true);
    // Beth (2 y) is too young to be a parent.
    expect(kids.every((k) => !k.name.startsWith('B'))).toBe(true);
  });

  it('a fresh birth still starts at age 0', async () => {
    const { spawnNpc } = await import('../npcEngine');
    const res = spawnNpc({ name: 'Newborn', sex: 'female', anchorPeerId: 'village', seed: 'npc:Newborn' });
    expect(res.ok && res.npc.ageYears).toBe(0);
  });
});
