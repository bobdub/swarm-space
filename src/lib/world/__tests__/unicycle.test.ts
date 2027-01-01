import { beforeEach, describe, expect, it, vi } from 'vitest';
const session = vi.hoisted(() => ({ id: 'me' }));
vi.mock('@/lib/auth', async (real) => ({ ...(await real<typeof import('@/lib/auth')>()), getCurrentUser: () => session }));
import { UNICYCLE_ID } from '@/lib/brain/unicycle';
import { getPrefab, isCarriedPrefab, listPrefabsBySection } from '@/lib/brain/prefabHouseCatalog';
import { goesStraightToHand } from '@/lib/brain/toolCatalog';
import { toolKindOf } from '@/lib/brain/npc/npcTools';
import { costToTake, craftTool } from '@/lib/world/craftedTools';
import { MATERIALS, prefabCost } from '@/lib/world/materials';
import { fetchUnicycle } from '@/lib/world/unicycleParking';
import { _resetWorldPlacementsForTest, listPlacements, recordLocalPlacement } from '@/lib/world/worldPlacementsStore';
import { getHarvested, recordHarvestForResource } from '@/lib/remix/harvestedInventory';

const unicycle = getPrefab(UNICYCLE_ID)!;

describe('building a unicycle', () => {
  beforeEach(() => { localStorage.clear(); });

  it('is in the Tools tab, for wood, stone and fibre', () => {
    expect(listPrefabsBySection('tools')).toContain(unicycle);
    expect(isCarriedPrefab(unicycle)).toBe(true);
    expect(goesStraightToHand(UNICYCLE_ID)).toBe(true);
    const cost = prefabCost(UNICYCLE_ID);
    expect(Object.keys(cost).sort()).toEqual(['fibre', 'stone', 'wood']);
    for (const m of MATERIALS) expect(cost[m.id] ?? 0).toBeLessThan(10);
    expect(unicycle.mass).toBeGreaterThan(5);
    expect(unicycle.mass).toBeLessThan(12);
  });

  it('is made once from what was gathered, then is the player’s for good', () => {
    expect(craftTool(unicycle, 'me')).toMatch(/^Needs/);
    for (let i = 0; i < 60; i++) for (const m of ['wood', 'stone', 'fibre'] as const) recordHarvestForResource(m, 1);
    const wood = getHarvested('C');
    expect(craftTool(unicycle, 'me')).toBeNull();
    expect(getHarvested('C')).toBeLessThan(wood);
    const after = getHarvested('C');
    expect(craftTool(unicycle, 'me')).toBeNull();
    expect(getHarvested('C')).toBe(after);
    expect(costToTake(unicycle, 'me')).toEqual({});
  });

  it('leaves one standing at most, and never touches anyone else’s', async () => {
    _resetWorldPlacementsForTest();
    const stand = (placementId: string, actorId: string, prefabId = UNICYCLE_ID) => recordLocalPlacement({
      placementId, prefabId, actorId, anchorId: 'earth', hitPoint: [0, 0, 0], placedAtPoseTime: 0, localNormal: [0, 1, 0], yaw: 0, createdAt: Date.now(),
    } as never);
    await stand('old', 'me'); await stand('new', 'me'); await stand('theirs', 'you'); await stand('axe', 'me', 'tool_axe_stone');
    await fetchUnicycle('me', 'new');
    expect(listPlacements().map((r) => r.placementId).sort()).toEqual(['axe', 'new', 'theirs']);
    await fetchUnicycle('me');
    expect(listPlacements().map((r) => r.placementId).sort()).toEqual(['axe', 'theirs']);
  });

  it('is ridden by the villager who finds it', () => {
    expect(toolKindOf(UNICYCLE_ID)).toBe('ride');
  });
});
