import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'bob-cat', username: 'bob' }) }));

import {
  STRUCTURE_SHELL_RADIUS, endEarthFrame, getEarthPose, quatRotate, setEarthPoseTime, type Vec3,
} from '@/lib/brain/earth';
import { sampleSurfaceLift } from '@/lib/brain/surfaceProfile';
import { TRADING_STAND_ID } from '@/lib/brain/prefabHouseCatalog';
import { blockWorldPos, getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { tangentToSurfaceLocal } from '@/lib/world/landGrid';
import { movedPlacementHandle, placePrefabAtHit, placementWorldPoint } from '@/lib/world/placementController';
import {
  _resetWorldPlacementsForTest, listPlacements, recordLocalPlacement, setActiveUniverse, updateLocalPlacement,
} from '@/lib/world/worldPlacementsStore';
import { setBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';

// Light, the default, raises no buildings.
setBuilderRenderMode('game');

const at = (seconds: number) => { endEarthFrame(); setEarthPoseTime(seconds); };
const unit = (v: Vec3): Vec3 => { const n = Math.hypot(...v); return [v[0] / n, v[1] / n, v[2] / n]; };
const groundPoint = (dir: Vec3): Vec3 => {
  const pose = getEarthPose();
  const r = STRUCTURE_SHELL_RADIUS + sampleSurfaceLift(dir);
  const w = quatRotate(pose.spinQuat, dir);
  return [pose.center[0] + w[0] * r, pose.center[1] + w[1] * r, pose.center[2] + w[2] * r];
};
const gap = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Metres along the ground between two world points, whatever their height. */
const drift = (a: Vec3, b: Vec3) => {
  const c = getEarthPose().center;
  const dir = (p: Vec3) => unit([p[0] - c[0], p[1] - c[1], p[2] - c[2]]);
  return gap(dir(a), dir(b)) * STRUCTURE_SHELL_RADIUS;
};

// Two spots on village land, 40 m apart.
const HOME = unit(tangentToSurfaceLocal(10, 10));
const HER_LAND = unit(tangentToSurfaceLocal(50, 10));
const BUILT = 1000;

describe('moving a Trading Stand', () => {
  beforeEach(() => {
    localStorage.clear();
    _resetWorldPlacementsForTest();
    setActiveUniverse('global');
    at(BUILT);
  });
  afterEach(() => { endEarthFrame(); setEarthPoseTime(null); });

  const build = () => recordLocalPlacement(
    placePrefabAtHit({ hitPoint: groundPoint(HOME), prefabId: TRADING_STAND_ID, actorId: 'bob-cat' })!,
  );

  // Hours later Earth has turned and travelled along its orbit.
  it.each([700, 5_000, 90_000])('lands where the ghost was, %i s after it was built', async (later) => {
    const rec = await build();
    at(BUILT + later);
    const ghost = groundPoint(HER_LAND);
    expect(await updateLocalPlacement(movedPlacementHandle(rec, ghost, 0.5, 0))).not.toBeNull();

    const block = getBuilderBlockEngine().getBlock(`${TRADING_STAND_ID}:${rec.placementId}`)!;
    expect(drift(blockWorldPos(block), ghost)).toBeLessThan(0.05);
    expect(block.yaw).toBe(0.5);

    // It stays on that ground as Earth keeps turning, and can be moved again.
    at(BUILT + later + 3_333);
    const moved = listPlacements()[0];
    expect(moved.placementId).toBe(rec.placementId);
    expect(drift(blockWorldPos(block), groundPoint(HER_LAND))).toBeLessThan(0.05);
    expect(gap(placementWorldPoint(moved), groundPoint(HER_LAND))).toBeLessThan(0.05);
  });

  it('knows where the stand is now, with or without a saved frame', async () => {
    const rec = await build();
    at(BUILT + 5_000);
    expect(gap(rec.hitPoint, groundPoint(HOME))).toBeGreaterThan(1);
    expect(gap(placementWorldPoint(rec), groundPoint(HOME))).toBeLessThan(0.05);
    expect(gap(placementWorldPoint({ ...rec, localNormal: undefined }), groundPoint(HOME))).toBeLessThan(0.05);
  });
});
