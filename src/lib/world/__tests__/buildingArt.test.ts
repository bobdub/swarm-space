import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'me', username: 'me' }) }));

import { STRUCTURE_SHELL_RADIUS, getEarthPose } from '@/lib/brain/earth';
import { FISHING_ROD_ID, USER_HOUSE_ID, getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { placePrefabAtHit } from '../placementController';
import { _resetWorldPlacementsForTest, buildGlobalPlacementSnapshot, listPlacements, patchLocalPlacementMeta, recordLocalPlacement, setActiveUniverse } from '../worldPlacementsStore';
import { buildingWallPostId, clearBuildingWall, decorateBuildingWall } from '../wallDecorations';
import { exteriorPanels } from '../structureShape';
import { recordHarvest, getHarvested } from '@/lib/remix/harvestedInventory';
import { costToTake, craftTool, needsCrafting } from '../craftedTools';
import { prefabCost } from '../materials';

beforeEach(() => {
  localStorage.clear();
  _resetWorldPlacementsForTest();
  setActiveUniverse('global');
});

async function house(actorId = 'me') {
  const c = getEarthPose().center;
  return recordLocalPlacement(placePrefabAtHit({
    hitPoint: [c[0], c[1] + STRUCTURE_SHELL_RADIUS, c[2]], prefabId: USER_HOUSE_ID, actorId,
  })!);
}

describe('art on the outside walls', () => {
  it('hangs a post of its own on every wall, sends it to peers, and takes it down', async () => {
    const rec = await house();
    const slots = exteriorPanels(USER_HOUSE_ID).map((p) => p.slot);
    for (const s of slots) expect(await decorateBuildingWall(rec.placementId, s, `post-${s}`)).not.toBeNull();
    const now = () => listPlacements().find((r) => r.placementId === rec.placementId)!;
    for (const s of slots) expect(buildingWallPostId(now(), s)).toBe(`post-${s}`);
    expect(Object.keys(buildGlobalPlacementSnapshot()[0].wallArt!)).toEqual(slots);
    await clearBuildingWall(rec.placementId, 'back');
    expect(buildingWallPostId(now(), 'back')).toBeNull();
    expect(buildingWallPostId(now(), 'left')).toBe('post-left');
  });

  it('refuses a wall that is not there', async () => {
    const rec = await house();
    expect(await decorateBuildingWall(rec.placementId, 'roof', 'p')).toBeNull();
  });

  it('keeps the name with the building', async () => {
    const rec = await house();
    await patchLocalPlacementMeta(rec.placementId, { structureName: 'The Rusty Anchor' });
    expect(buildGlobalPlacementSnapshot()[0].structureName).toBe('The Rusty Anchor');
  });
});

describe('making the Fishing Rod', () => {
  const rod = getPrefab(FISHING_ROD_ID)!;
  it('spends its cost once, then is yours', () => {
    expect(craftTool(rod, 'me')).toMatch(/Needs/);
    expect(needsCrafting(rod.id, 'me')).toBe(true);
    for (const [s, n] of [['C', 200], ['H', 200], ['O', 200], ['N', 200], ['Fe', 200], ['good:dirt', 3]] as const) recordHarvest(s, n);
    expect(costToTake(rod, 'me')).toEqual(prefabCost(rod.id));
    expect(craftTool(rod, 'me')).toBeNull();
    expect(getHarvested('good:dirt')).toBe(2);
    expect(craftTool(rod, 'me')).toBeNull();
    expect(getHarvested('good:dirt')).toBe(2);
    expect(costToTake(rod, 'me')).toEqual({});
    expect(needsCrafting(rod.id, 'someone-else')).toBe(true);
  });
});
