/**
 * A bucket on the beach goes for the sea: it scoops where water really
 * stands, finds it within reach by itself, and never fills from dry sand.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const toastFns = vi.hoisted(() => ({ message: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastFns }));
const self = vi.hoisted(() => ({ pos: [0, 0, 0] as [number, number, number], forward: null as number[] | null }));
vi.mock('@/lib/brain/uqrcPhysics', () => ({
  getBrainPhysics: () => ({
    pitOf: () => null,
    getBody: () => ({ pos: self.pos }),
    getIntent: () => (self.forward ? { basis: { forward: self.forward } } : undefined),
    sampleSwingAt: () => ({ intensity: 0.1, curvatureLoad: 0 }),
  }),
}));
vi.mock('@/lib/world/swingFxBus', () => ({ emitImpactFx: vi.fn(), emitSwingFx: vi.fn() }));
vi.mock('@/lib/world/landPermissions', () => ({ canBuildAtWorldPoint: () => ({ ok: true }) }));
const harvest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/world/playerHarvest', () => ({ recordPlayerHarvest: harvest }));
const creature = vi.hoisted(() => ({ near: null as string | null }));
vi.mock('@/lib/world/evolvedHarvest', async (original) => ({
  ...(await original<typeof import('@/lib/world/evolvedHarvest')>()),
  evolvedInReach: () => creature.near,
}));

import { EARTH_RADIUS, getEarthPose, quatRotate, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { getVillageDockSite, travel } from '@/lib/brain/sea/dockSite';
import { waterLevelAt } from '@/lib/brain/waterLevel';
import { groundToolTargetAt, isWaterAt, projectToGround } from '@/lib/world/groundPick';
import { applyToolToTarget, waterInReach } from '@/lib/world/toolActions';

const BUCKET = 'tool_bucket_wood', SHOVEL = 'tool_shovel_stone';
const site = getVillageDockSite()!;
/** A spot on the village beach, `m` metres seaward of the jetty's foot. */
const along = (m: number): Vec3 => travel(site.jettyStart, site.jettyDir, m);
/** Where the sea begins on that line. */
const EDGE = Array.from({ length: 600 }, (_, i) => i / 10).find((m) => waterLevelAt(along(m)) > groundElevationAt(along(m)))!;

function world(n: Vec3, height: number): Vec3 {
  const pose = getEarthPose();
  const r = EARTH_RADIUS + height;
  const w = quatRotate(pose.spinQuat, [n[0] * r, n[1] * r, n[2] * r]);
  return [pose.center[0] + w[0], pose.center[1] + w[1], pose.center[2] + w[2]];
}
function standAt(m: number, height = groundElevationAt(along(m))): void { self.pos = world(along(m), height + 0.9); }
const pickAt = (m: number) => groundToolTargetAt(projectToGround(world(along(m), 1)));
const said = () => JSON.stringify([...toastFns.message.mock.calls, ...toastFns.success.mock.calls]);

beforeEach(() => {
  harvest.mockClear();
  Object.values(toastFns).forEach((f) => f.mockClear());
  creature.near = null;
  self.forward = null;
});

describe('a bucket on the village beach', () => {
  it('tells wet from dry by where the water stands', () => {
    expect(EDGE).toBeGreaterThan(5);
    for (const m of [-12, 0, EDGE - 1]) expect(isWaterAt(along(m))).toBe(false);
    for (const m of [EDGE + 1, 30, 57]) expect(isWaterAt(along(m))).toBe(true);
  });

  it('scoops the sea near its edge, with nothing picked, dry sand picked, or the sea picked', async () => {
    standAt(EDGE - 3);
    for (const target of [null, pickAt(EDGE - 3), pickAt(EDGE + 1)]) {
      harvest.mockClear();
      expect(await applyToolToTarget(BUCKET, target, 'me')).toBe(true);
      expect(harvest.mock.calls).toEqual([['water', 1]]);
    }
  });

  it('aims at water, straight ahead before to the side', () => {
    standAt(40);
    const pose = getEarthPose();
    const here = world(along(40), 0), there = world(along(41), 0);
    self.forward = there.map((v, i) => v - here[i]);
    const aim = waterInReach('me')!;
    if (aim.kind !== 'surface') throw new Error('not water');
    const n = worldPosToLocalNormal(aim.point, pose);
    expect(Math.hypot(...n.map((v, i) => v - along(41)[i])) * EARTH_RADIUS).toBeLessThan(0.05);
  });

  it('the sea wins over a creature the bucket cannot work', async () => {
    creature.near = 'chicken';
    standAt(EDGE - 2);
    await applyToolToTarget(BUCKET, null, 'me');
    expect(harvest).toHaveBeenCalledWith('water', 1);
    expect(said()).not.toMatch(/Knife/);
  });

  it('far from the water it points to the sea and fills nothing', async () => {
    for (const m of [-6, 0]) {
      standAt(m);
      for (const target of [null, pickAt(m)]) {
        toastFns.message.mockClear();
        await applyToolToTarget(BUCKET, target, 'me');
        expect(said()).toMatch(/water's edge/);
      }
    }
    // High above the sea, the water is out of reach too.
    standAt(30, 40);
    expect(waterInReach('me')).toBeNull();
    expect(harvest).not.toHaveBeenCalled();
  });

  it('a shovel still takes salt from the same sand, wet or dry', async () => {
    for (const m of [0, EDGE + 1]) {
      standAt(m);
      harvest.mockClear();
      await applyToolToTarget(SHOVEL, pickAt(m), 'me');
      expect(harvest).toHaveBeenCalledWith('salt', 1);
    }
  });
});
