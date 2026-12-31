/**
 * The Prospector's Pick hit only air on land: ground clicks resolved on a
 * sea-level sphere 6 m under the lifted grass, so the target was always
 * "out of reach" and dropped. Clicks now land on the drawn ground, and a
 * pick swung with nothing picked works the ground in front.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetPlayModeForTest } from '@/lib/world/playMode';

const toastFns = vi.hoisted(() => ({ message: vi.fn(), success: vi.fn(), error: vi.fn() }));
// This made-up planet has no village, so no pond.
vi.mock('@/lib/brain/nature/pondCarve', () => ({ pondLevelAt: () => null, pondGroundAt: () => null, pondDepthAt: () => 0 }));
vi.mock('sonner', () => ({ toast: toastFns }));
vi.mock('@/lib/brain/builderBlockEngine', () => ({
  getBuilderBlockEngine: () => ({ getBlock: () => undefined, removeBlock: vi.fn(), listBlocks: () => [], upgradeBlock: vi.fn() }),
}));
vi.mock('@/lib/brain/toolCatalog', () => ({
  getToolAny: (id: string) => ({ id, mass: 1.5, oreVeins: id === 'tool_pick_prospector' }),
}));
const impact = vi.hoisted(() => ({ cut: true, calls: 0 }));
vi.mock('@/lib/brain/sculpting', () => ({
  applyImpact: () => {
    impact.calls += 1;
    return { cut: impact.cut, effectiveCut: 1, reason: impact.cut ? undefined : 'resisted' };
  },
  emitCellCarved: vi.fn(),
}));
const surface = vi.hoisted(() => ({ cls: 'land' }));
vi.mock('@/lib/brain/surfaceClass', () => ({ sampleSurfaceClass: () => surface.cls }));
vi.mock('@/lib/brain/nature/natureCatalog', () => ({ getNatureSpec: () => undefined }));
vi.mock('@/lib/brain/beach', () => ({ isBeachAt: () => surface.cls === 'shore' }));
vi.mock('@/lib/brain/volcanoOrgan', () => ({ getVolcanoOrgan: () => ({}), SHARED_VOLCANO_ANCHOR_ID: 'volcano' }));
vi.mock('@/lib/brain/earth', async (original) => ({
  ...(await original<typeof import('@/lib/brain/earth')>()),
  EARTH_RADIUS: 100,
  getEarthPose: () => ({ center: [0, 0, 0], spinQuat: [0, 0, 0, 1], invSpinQuat: [0, 0, 0, 1], sun: [90_000, 0, 0], moon: [9000, 0, 0], moonNorth: [0, 1, 0], planets: [[1e7, 0, 0], [2e7, 0, 0], [3e7, 0, 0]], seconds: 0 }),
  quatRotate: (_q: unknown, v: number[]) => v,
  worldPosToLocalNormal: (p: number[]) => { const r = Math.hypot(p[0], p[1], p[2]) || 1; return [p[0] / r, p[1] / r, p[2] / r]; },
}));
const land = vi.hoisted(() => ({ ok: true }));
const body = vi.hoisted(() => ({ pos: [0, 107, 0] as number[] }));
vi.mock('@/lib/world/landPermissions', () => ({ canBuildAtWorldPoint: () => ({ ok: land.ok }), canDigAtNormal: () => ({ ok: land.ok }) }));
vi.mock('@/lib/world/digPit', () => ({ digSpotAt: (n: number[]) => ({ cellKey: 'c1', normal: n }) }));
// The player stands on land lifted 6 m above sea level (radius 100),
// body centre 1 m over the grass, facing +x.
vi.mock('@/lib/brain/uqrcPhysics', () => ({
  getBrainPhysics: () => ({
    pitOf: () => null,
    getBody: () => ({ pos: body.pos }),
    getIntent: () => ({ basis: { forward: [1, 0, 0], up: [0, 1, 0] } }),
    sampleSwingAt: () => ({ intensity: 0.1, curvatureLoad: 0 }),
  }),
}));
vi.mock('@/lib/world/swingFxBus', () => ({ emitImpactFx: vi.fn(), emitSwingFx: vi.fn() }));
const floor = vi.hoisted(() => ({ shellId: 'soil' }));
vi.mock('@/lib/brain/groundHeight', () => ({ groundElevationAt: () => 6 }));
vi.mock('@/lib/brain/sea/seaSurface', () => ({ seaLevelAt: () => 0 }));
vi.mock('@/lib/world/carvedCellsStore', () => ({
  hydrateCarvedCells: () => {},
  digCellKeyFor: () => 'c1',
  getCarvedDepth: () => 0,
  carveCell: () => ({ cellKey: 'c1', depth: 5, shellId: floor.shellId }),
  shellAtDepth: () => ({ id: floor.shellId, label: floor.shellId, n: 1, sharpnessThreshold: 0 }),
  DIG_STEP_M: 0.5,
}));
vi.mock('@/lib/world/weather', () => ({ weatherCurvatureBoost: () => 0 }));
vi.mock('@/lib/world/henHunting', () => ({ tryCatchNearbyHen: () => false, tryTakeNestEgg: () => false }));

import { applyToolToTarget, groundInFrontTarget } from '@/lib/world/toolActions';
import { _resetHarvestedForTest, getHarvested } from '@/lib/remix/harvestedInventory';
import { setToolTarget } from '@/lib/world/toolTargetStore';
import { _resetSwingFeedbackForTest } from '@/lib/world/swingFeedback';
import { groundToolTargetAt, projectToGround, rayHitGround } from '@/lib/world/groundPick';

const SHOVEL = 'tool_shovel_stone';

beforeEach(() => {
  _resetHarvestedForTest();
  _resetPlayModeForTest({ online: true });
  _resetSwingFeedbackForTest();
  setToolTarget(null);
  impact.cut = true;
  impact.calls = 0;
  surface.cls = 'land';
  floor.shellId = 'soil';
  land.ok = true;
  body.pos = [0, 107, 0];
});

describe("a shovel on lifted land", () => {
  it('a clicked ground spot lands on the grass and is dug, not dropped as out of reach', async () => {
    // Click from the eye, 30° down ahead of the player.
    const a = Math.PI / 6;
    const hit = rayHitGround([0, 107.75, 0], [Math.cos(a), -Math.sin(a), 0], 100)!;
    const target = groundToolTargetAt(hit);
    expect(target.kind).toBe('shell');
    expect(await applyToolToTarget(SHOVEL, target, 'me')).toBe(true);
    expect(impact.calls).toBe(1);
    expect(getHarvested('good:dirt')).toBe(1);
  });

  it('the old sea-level click point is what made the swing hit the air', async () => {
    // The catcher sphere's own point, 6 m under the grass.
    const buried = groundToolTargetAt([1, 100, 0]);
    land.ok = false; // no ground in front either, so only the target counts
    await applyToolToTarget(SHOVEL, buried, 'me');
    expect(impact.calls).toBe(0);
  });

  it('swinging with nothing picked digs the ground in front', async () => {
    const t = groundInFrontTarget(SHOVEL, 'me');
    expect(t?.kind).toBe('shell');
    expect(Math.hypot(...(t!.kind === 'shell' ? t!.point : [0, 0, 0]))).toBeCloseTo(106, 5);
    expect(await applyToolToTarget(SHOVEL, null, 'me')).toBe(true);
    expect(impact.calls).toBe(1);
    expect(getHarvested('good:dirt')).toBe(1);
  });

  it('on land the player may not alter, a bare swing stays an air swing', async () => {
    land.ok = false;
    expect(groundInFrontTarget(SHOVEL, 'me')).toBeNull();
    expect(await applyToolToTarget(SHOVEL, null, 'me')).toBe(true);
    expect(impact.calls).toBe(0);
  });

  it('falling high above the land, a bare swing does not dig the ground far below', async () => {
    body.pos = [0, 130, 0];
    expect(groundInFrontTarget(SHOVEL, 'me')).toBeNull();
    await applyToolToTarget(SHOVEL, null, 'me');
    expect(impact.calls).toBe(0);
  });

  it('an axe swung at nothing does not dig', () => {
    expect(groundInFrontTarget('tool_axe_stone', 'me')).toBeNull();
  });

  it('projectToGround puts a point on the grass', () => {
    expect(Math.hypot(...projectToGround([0, 50, 0]))).toBeCloseTo(106, 5);
  });
});
