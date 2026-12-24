/**
 * Filling a freshly dug pit: the hole is drawn around the spot that was
 * dug, which can sit near the edge of its dig cell, so a player standing
 * in the drawn hole can be over the next cell. And "in front of the
 * player" follows the way they look, not the unturned surface basis.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const toastFns = vi.hoisted(() => ({ message: vi.fn(), success: vi.fn(), error: vi.fn() }));
// This made-up planet has no village, so no pond.
vi.mock('@/lib/brain/nature/pondCarve', () => ({ pondLevelAt: () => null, pondGroundAt: () => null, pondDepthAt: () => 0 }));
vi.mock('sonner', () => ({ toast: toastFns }));
vi.mock('@/lib/brain/builderBlockEngine', () => ({
  getBuilderBlockEngine: () => ({ getBlock: () => undefined, removeBlock: vi.fn(), listBlocks: () => [], upgradeBlock: vi.fn() }),
}));
vi.mock('@/lib/brain/surfaceClass', () => ({ sampleSurfaceClass: () => 'land' }));
vi.mock('@/lib/brain/beach', () => ({ isBeachAt: () => false, BEACH_TOP_M: 2 }));
vi.mock('@/lib/brain/volcanoOrgan', () => ({ getVolcanoOrgan: () => ({}), SHARED_VOLCANO_ANCHOR_ID: 'volcano' }));
vi.mock('@/lib/brain/groundHeight', () => ({ groundElevationAt: () => 0 }));
vi.mock('@/lib/brain/sea/seaSurface', () => ({ seaLevelAt: () => -1 }));
vi.mock('@/lib/world/landPermissions', () => ({ canBuildAtWorldPoint: () => ({ ok: true }), canDigAtNormal: () => ({ ok: true }) }));
const player = vi.hoisted(() => ({
  pos: [0, 0, 0] as number[],
  intent: undefined as undefined | { fwd: number; right: number; yaw: number; basis: { up: number[]; forward: number[]; right: number[] } },
}));
vi.mock('@/lib/brain/uqrcPhysics', () => ({
  getBrainPhysics: () => ({
    getBody: () => ({ pos: player.pos }),
    pitOf: () => null,
    getIntent: () => player.intent,
    sampleSwingAt: () => ({ intensity: 0.1, curvatureLoad: 0 }),
  }),
}));
vi.mock('@/lib/world/swingFxBus', () => ({ emitImpactFx: vi.fn(), emitSwingFx: vi.fn() }));

import { EARTH_RADIUS, getEarthPose, quatRotate, type Vec3 } from '@/lib/brain/earth';
import { _resetCarvedCellsForTest, carveCell, DIG_CELL_M, digCellKeyFor, getCarvedDepth } from '@/lib/world/carvedCellsStore';
import { fillPitWithDirt, pitToFill } from '@/lib/world/toolActions';
import { _resetHarvestedForTest, recordHarvestForResource } from '@/lib/remix/harvestedInventory';
import { _resetPlayModeForTest } from '@/lib/world/playMode';
import { _resetSwingFeedbackForTest } from '@/lib/world/swingFeedback';

const SHOVEL = 'tool_shovel_stone';
const D = DIG_CELL_M / EARTH_RADIUS;

/** Earth-local unit normal at polar angle theta, longitude phi. */
function localAt(theta: number, phi = 0): Vec3 {
  return [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
}

/** World point `lift` metres above sea level over a local normal. */
function worldAt(n: Vec3, lift = 1): Vec3 {
  const pose = getEarthPose();
  const w = quatRotate(pose.spinQuat, n);
  const r = EARTH_RADIUS + lift;
  return [pose.center[0] + w[0] * r, pose.center[1] + w[1] * r, pose.center[2] + w[2] * r];
}

beforeEach(() => {
  _resetCarvedCellsForTest();
  _resetHarvestedForTest();
  _resetPlayModeForTest({ online: true });
  _resetSwingFeedbackForTest();
  player.intent = undefined;
  toastFns.message.mockClear();
  toastFns.success.mockClear();
});

describe('filling a freshly dug pit', () => {
  it('fills the pit a player stands in when the hole sits at the edge of its dig cell', async () => {
    const theta = 400.5 * D;
    // Dug just short of the cell edge: the hole is drawn around this spot.
    const dug = localAt(theta - 0.05 * D);
    const pit = carveCell(dug)!;
    // The player stands in the drawn hole, just over the cell edge.
    const feet = localAt(theta + 0.25 * D);
    expect(digCellKeyFor(feet)).not.toBe(pit.cellKey);
    player.pos = worldAt(feet);

    recordHarvestForResource('dirt', 1);
    const before = getCarvedDepth(pit.cellKey);
    expect(pitToFill(SHOVEL, null, 'self')?.cellKey).toBe(pit.cellKey);
    expect(await fillPitWithDirt(SHOVEL, null, 'self')).toBe(true);
    expect(getCarvedDepth(pit.cellKey)).toBeLessThan(before);
  });

  it('still finds no pit when the nearest one is well away', async () => {
    carveCell(localAt(400 * D));
    player.pos = worldAt(localAt(404 * D));
    recordHarvestForResource('dirt', 1);
    expect(await fillPitWithDirt(SHOVEL, null, 'self')).toBe(false);
    expect(toastFns.message.mock.calls.at(-1)?.[1]?.description).toMatch(/no pit here/);
  });

  it('the ground in front follows the way the player looks', () => {
    const theta = 400.3 * D;
    const ring = Math.sin(theta);
    const phi0 = (0.3 * D) / ring;
    const here = localAt(theta, phi0);
    player.pos = worldAt(here);
    // Unturned surface basis: forward toward +theta, right toward +phi.
    const forward: Vec3 = [Math.cos(theta) * Math.cos(phi0), -Math.sin(theta), Math.cos(theta) * Math.sin(phi0)];
    const right: Vec3 = [-Math.sin(phi0), 0, Math.cos(phi0)];
    // yaw = −π/2 turns the camera to face the basis right.
    const spin = (v: Vec3) => quatRotate(getEarthPose().spinQuat, v);
    player.intent = { fwd: 0, right: 0, yaw: -Math.PI / 2, basis: { up: spin(here), forward: spin(forward), right: spin(right) } };
    // A pit a step to the right, where the player looks, and a decoy a
    // step along the unturned forward, where the old code looked.
    const looked = carveCell(localAt(theta, (1 * D) / ring))!;
    const decoy = carveCell(localAt(401 * D, phi0))!;
    expect(looked.cellKey).not.toBe(decoy.cellKey);
    expect(pitToFill(SHOVEL, null, 'self')?.cellKey).toBe(looked.cellKey);
  });
});
