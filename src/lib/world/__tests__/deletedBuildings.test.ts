import { beforeEach, describe, expect, it, vi } from 'vitest';
let me = 'me';
let posts: unknown[] = [];
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: me, username: me }) }));
vi.mock('@/lib/store', async (load) => ({ ...(await load<object>()), getAll: async () => posts }));

import { getEarthPose, quatRotate, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { groundToScene } from '@/lib/brain/worldGround';
import { FIRE_PIT_ID, TRADING_STAND_ID, USER_HOUSE_ID } from '@/lib/brain/prefabHouseCatalog';
import { setBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { blockWorldPos, getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { WORLD_GRID_ORIGIN_ANCHOR } from '../buildGrid';
import {
  KEEP_DELETED_MS, canPutBack, deleteBuilding, listDeletedBuildings, putBackBuilding,
} from '../deletedBuildings';
import { setBuildHeir } from '../buildOwnership';
import { tangentToSurfaceLocal } from '../landGrid';
import { replaceLegacyLandPlots } from '../landPlots';
import { placePrefabAtHit, placementLocalDir, standingFrame } from '../placementController';
import { fitToGround, gridAlignedYaw, snapStructureDir, structureFrame } from '../structureFrame';
import { footprintCells, villageLandmark, arcMetres } from '../structureRules';
import { buildingShape, wallArtKey } from '../structureShape';
import {
  _resetWorldPlacementsForTest, acceptPeerPlacement, acceptPeerPlacementDelete, buildGlobalPlacementSnapshot,
  buildGlobalTombstoneSnapshot, listPlacements, patchLocalPlacementMeta, recordLocalPlacement, removeLocalPlacement,
} from '../worldPlacementsStore';

setBuilderRenderMode('game');

const HOUSE = buildingShape(USER_HOUSE_ID)!;
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

/** Flat, dry ground well away from the village. */
const SPOT = (() => {
  for (let ring = 300; ring < 1500; ring += 20) {
    for (let a = 0; a < 24; a++) {
      const near = unit(tangentToSurfaceLocal(Math.cos(a) * ring, Math.sin(a) * ring));
      if (groundElevationAt(near) < 1 || arcMetres(near, villageLandmark('structure_blank_bar')!) < 200) continue;
      const yaw = gridAlignedYaw(near, 0);
      const dir = snapStructureDir(near, yaw, HOUSE);
      if (fitToGround(structureFrame(dir, yaw), HOUSE).drop < 1) return { dir, yaw };
    }
  }
  throw new Error('no flat spot');
})();

const cells = footprintCells(SPOT.dir, SPOT.yaw, HOUSE);
const cx = Math.min(...cells.map((c) => c.cx)), cz = Math.min(...cells.map((c) => c.cz));
const land = (ownerId: string) => replaceLegacyLandPlots([{
  id: 'p', ownerId, cellRect: { cx0: cx, cz0: cz, cx1: cx + 4, cz1: cz + 4 }, anchorId: WORLD_GRID_ORIGIN_ANCHOR,
  priceSwarm: 0, claimedAt: 1, unlocksLandmarks: true, kind: 'private',
}]);

/** As the build prompt raises it: no id given, so it is named after its spot. */
const build = () => recordLocalPlacement(placePrefabAtHit({
  hitPoint: groundToScene(SPOT.dir, 'earth', 0.03), prefabId: USER_HOUSE_ID, actorId: 'me',
  ...standingFrame(USER_HOUSE_ID, SPOT.dir, SPOT.yaw, 'earth'),
})!);
const standsAt = (id: string) => {
  const pose = getEarthPose();
  const block = getBuilderBlockEngine().getBlock(`${USER_HOUSE_ID}:${id}`)!;
  const at = blockWorldPos(block);
  const want = quatRotate(pose.spinQuat, SPOT.dir);
  const got = unit([at[0] - pose.center[0], at[1] - pose.center[1], at[2] - pose.center[2]]);
  return Math.hypot(got[0] - want[0], got[1] - want[1], got[2] - want[2]) * 1700;
};

describe('putting back a deleted building', () => {
  beforeEach(() => {
    localStorage.clear();
    _resetWorldPlacementsForTest();
    me = 'me';
    posts = [];
    land('me');
  });

  it('comes back whole, once', async () => {
    const house = await build();
    await patchLocalPlacementMeta(house.placementId, { wallArt: { back: { postId: 'p1', updatedAt: 5 } } });
    const kept = await deleteBuilding(house.placementId);
    expect(listPlacements()).toEqual([]);
    expect(listDeletedBuildings()).toHaveLength(1);

    expect(await putBackBuilding(kept!)).toEqual({ ok: true });
    const [back] = listPlacements();
    expect(back).toMatchObject({ placementId: house.placementId, yaw: house.yaw, wallArt: { back: { postId: 'p1' } } });
    expect(standsAt(house.placementId)).toBeLessThan(0.05);
    expect(listDeletedBuildings()).toEqual([]);
    expect((await putBackBuilding(kept!)).ok).toBe(false);
    expect(listPlacements()).toHaveLength(1);
  });

  it('is taken back by a peer that saw it deleted, and stays through the old deletion', async () => {
    const house = await build();
    const kept = await deleteBuilding(house.placementId);
    const [tomb] = buildGlobalTombstoneSnapshot();
    await putBackBuilding(kept!);
    const [sent] = buildGlobalPlacementSnapshot();

    _resetWorldPlacementsForTest();
    me = 'peer';
    acceptPeerPlacementDelete(tomb);
    acceptPeerPlacement(sent);
    acceptPeerPlacementDelete(tomb);
    expect(listPlacements().map((r) => r.placementId)).toEqual([house.placementId]);
  });

  it('finds a house that left only its id, with its posts', async () => {
    const house = await build();
    posts = [
      { id: 'old', author: 'me', createdAt: '2026-12-01T00:00:00Z', wallPlacementId: wallArtKey(house.placementId, 'back') },
      { id: 'new', author: 'me', createdAt: '2026-12-02T00:00:00Z', wallPlacementId: wallArtKey(house.placementId, 'back') },
      { id: 'theirs', author: 'x', createdAt: '2026-12-03T00:00:00Z', wallPlacementId: wallArtKey(house.placementId, 'back') },
    ];
    await removeLocalPlacement(house.placementId); // as earlier versions deleted it
    const [found] = listDeletedBuildings();
    expect(found).toMatchObject({ rebuilt: true, record: { placementId: house.placementId } });
    expect(Math.hypot(...placementLocalDir(found.record).map((v, i) => v - SPOT.dir[i])) * 1700).toBeLessThan(0.05);

    expect(await putBackBuilding(found)).toEqual({ ok: true });
    expect(standsAt(house.placementId)).toBeLessThan(0.05);
    expect(listPlacements()[0].wallArt).toEqual({ back: { postId: 'new', updatedAt: Date.parse('2026-12-02T00:00:00Z') } });
  });

  it('stays the buyer\'s when it came with land they bought', async () => {
    const house = await build();
    // As `realEstateMarket` has it: a sale carries only what was built before it.
    const paidAt = house.createdAt;
    setBuildHeir((r) => ((r as typeof house).createdAt <= paidAt ? 'buyer' : r.actorId));
    try {
      me = 'buyer';
      land('buyer');
      await new Promise((done) => setTimeout(done, 5));
      const kept = await deleteBuilding(house.placementId);
      expect(await putBackBuilding(kept!)).toEqual({ ok: true });
      expect(listPlacements()[0].actorId).toBe('buyer');
      expect(await patchLocalPlacementMeta(house.placementId, {})).not.toBeNull();
    } finally { setBuildHeir(null); }
  });

  it('stays gone when the land is no longer theirs', async () => {
    const house = await build();
    const kept = await deleteBuilding(house.placementId);
    land('other');
    expect((await putBackBuilding(kept!)).ok).toBe(false);
    expect(listPlacements()).toEqual([]);
  });

  it("never offers a house on somebody else's land", async () => {
    const house = await build();
    await removeLocalPlacement(house.placementId);
    land('other');
    expect(listDeletedBuildings()).toEqual([]);
  });

  it('is kept 30 days, for its owner only', async () => {
    const house = await build();
    await deleteBuilding(house.placementId);
    me = 'other';
    expect(listDeletedBuildings()).toEqual([]);
    me = 'me';
    vi.useFakeTimers({ now: Date.now() + KEEP_DELETED_MS + 1, toFake: ['Date'] });
    try { expect(listDeletedBuildings()).toEqual([]); } finally { vi.useRealTimers(); }
  });

  it('leaves out stands and fire pits', () => {
    expect([USER_HOUSE_ID, TRADING_STAND_ID, FIRE_PIT_ID].map(canPutBack)).toEqual([true, false, false]);
  });
});
