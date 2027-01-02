/**
 * Digging and the beach: the earth a dig step cuts through comes up as a
 * good (Dirt from the topsoil, Clay from the mixed earth, Gold from the
 * Gold Vein with a Stone Pick only), and a shovel on beach sand gathers
 * Salt, which is what a Salt Rock costs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetPlayModeForTest } from '@/lib/world/playMode';
import { _resetLifeForTest, bindLifeUser, damageLife } from '@/lib/brain/life/lifeStore';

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
vi.mock('@/lib/brain/groundHeight', () => ({ groundElevationAt: () => 0 }));
vi.mock('@/lib/brain/sea/seaSurface', () => ({ seaLevelAt: () => (surface.cls === 'land' ? 0 : 1) }));
vi.mock('@/lib/world/landPermissions', () => ({ canBuildAtWorldPoint: () => ({ ok: true }), canDigAtNormal: () => ({ ok: true }) }));
vi.mock('@/lib/world/digPit', () => ({
  // Ground a step ahead of a player at [0, 100, 0] facing +x is the next block over.
  digSpotAt: (n: number[]) => ({ cellKey: n[0] > 0.01 ? 'ahead' : 'underfoot', normal: n }),
}));
vi.mock('@/lib/world/saltScoops', () => ({ addSaltScoop: vi.fn() }));
const motion = vi.hoisted(() => ({ forward: null as number[] | null }));
vi.mock('@/lib/brain/uqrcPhysics', () => ({
  getBrainPhysics: () => ({
    getBody: () => ({ pos: [0, 100, 0] }),
    pitOf: () => null,
    getIntent: () => (motion.forward ? { basis: { forward: motion.forward, up: [0, 1, 0] } } : undefined),
    sampleSwingAt: () => ({ intensity: 0.1, curvatureLoad: 0 }),
  }),
}));
vi.mock('@/lib/world/swingFxBus', () => ({ emitImpactFx: vi.fn(), emitSwingFx: vi.fn() }));
const floor = vi.hoisted(() => ({ shellId: 'soil' }));
const pit = vi.hoisted(() => ({ depth: 0, filled: 0, fills: 0, shellDepths: [] as number[], onlyCell: null as string | null }));
vi.mock('@/lib/world/carvedCellsStore', () => ({
  carveCell: () => ({ cellKey: 'c1', depth: 5, shellId: floor.shellId }),
  shellAtDepth: (d: number) => {
    pit.shellDepths.push(d);
    return { id: floor.shellId, label: floor.shellId, n: 1, sharpnessThreshold: 0 };
  },
  getCarvedDepth: (key?: string) => (pit.onlyCell && key !== pit.onlyCell ? 0 : pit.depth),
  // Ground a step ahead of a player at [0, 100, 0] facing +x is the next cell over.
  digCellKeyFor: (n: number[]) => (n[0] > 0.01 ? 'ahead' : 'underfoot'),
  hydrateCarvedCells: () => {},
  fillCell: () => {
    if (pit.depth <= 0) return null;
    pit.fills += 1;
    pit.filled += 1;
    pit.depth = Math.max(0, pit.depth - 0.5);
    return {
      cell: pit.depth > 0 ? { cellKey: 'c1', depth: pit.depth, shellId: 'dirt' } : null,
      filledDirt: pit.filled,
      startedGrassing: pit.filled === 3,
    };
  },
  DIG_STEP_M: 0.5,
  DIRT_TO_GRASS_OVER: 3,
}));
vi.mock('@/lib/world/weather', () => ({ weatherCurvatureBoost: () => 0 }));
vi.mock('@/lib/world/henHunting', () => ({ tryCatchNearbyHen: () => false, tryTakeNestEgg: () => false }));

import { applyToolToTarget, digYieldForShell, fillPitWithDirt, goldToolRefusal } from '@/lib/world/toolActions';
import { _resetHarvestedForTest, getHarvested, recordHarvestForResource } from '@/lib/remix/harvestedInventory';
import { checkAffordable, formatCost, gatheredGoodTotals, GATHERED_GOODS, prefabCost, spendMaterials } from '@/lib/world/materials';
import { getToolTarget, setToolTarget } from '@/lib/world/toolTargetStore';
import { setHeldTool } from '@/lib/world/heldToolStore';
import { _resetSwingFeedbackForTest } from '@/lib/world/swingFeedback';
import { getTradingGood } from '@/lib/world/tradingStand/pricing';
import { heldGood } from '@/lib/world/tradingStand/goods';
import type { ToolTarget } from '@/lib/world/toolTargets';

const SHOVEL = 'tool_shovel_stone';
const PICK = 'tool_pick_stone';
const PROSPECTOR = 'tool_pick_prospector';
const BUCKET = 'tool_bucket_wood';

const ground: ToolTarget = {
  kind: 'shell', id: 'shell:c1', label: 'ground', point: [0, 100, 0],
  localNormal: [0, 1, 0], cellKey: 'c1', depth: 0, shellId: 'soil',
};
const beach: ToolTarget = { kind: 'surface', id: 'surface:beach', label: 'Beach', surfaceKind: 'water', point: [0, 100, 0] };

beforeEach(() => {
  _resetHarvestedForTest();
  _resetLifeForTest();
  _resetPlayModeForTest({ online: true });
  _resetSwingFeedbackForTest();
  setToolTarget(null);
  impact.cut = true;
  impact.calls = 0;
  surface.cls = 'land';
  floor.shellId = 'soil';
  pit.depth = 0;
  pit.filled = 0;
  pit.fills = 0;
  pit.shellDepths = [];
  pit.onlyCell = null;
  motion.forward = null;
  toastFns.message.mockClear();
  toastFns.success.mockClear();
});

describe('filling a pit with Dirt', () => {
  const pitTarget: ToolTarget = { ...ground, depth: 5 };

  it('a shovel puts one Dirt from the bag into the pit', async () => {
    pit.depth = 5;
    recordHarvestForResource('dirt', 2);
    expect(await fillPitWithDirt(SHOVEL, pitTarget)).toBe(true);
    expect(pit.fills).toBe(1);
    expect(getHarvested('good:dirt')).toBe(1);
    expect(toastFns.success.mock.calls.at(-1)?.[1]?.description).toMatch(/1 of 3 Dirt/);
  });

  it('says when grass starts to grow', async () => {
    pit.depth = 5;
    pit.filled = 2;
    recordHarvestForResource('dirt', 1);
    await fillPitWithDirt(SHOVEL, pitTarget);
    expect(toastFns.success.mock.calls.at(-1)?.[1]?.description).toMatch(/Grass will slowly grow/);
  });

  it('needs Dirt in the bag', async () => {
    pit.depth = 5;
    expect(await fillPitWithDirt(SHOVEL, pitTarget)).toBe(false);
    expect(pit.fills).toBe(0);
    expect(toastFns.message.mock.calls.at(-1)?.[1]?.description).toMatch(/no Dirt/);
  });

  it('spends nothing where there is no pit', async () => {
    recordHarvestForResource('dirt', 1);
    expect(await fillPitWithDirt(SHOVEL, ground)).toBe(false);
    expect(getHarvested('good:dirt')).toBe(1);
  });

  it('only a shovel fills', async () => {
    pit.depth = 5;
    recordHarvestForResource('dirt', 1);
    expect(await fillPitWithDirt(PICK, pitTarget)).toBe(false);
    expect(getHarvested('good:dirt')).toBe(1);
  });

  it('digging a picked pit cuts the floor where it is now, after it has grassed up', async () => {
    pit.depth = 2;
    await applyToolToTarget(SHOVEL, { ...ground, depth: 5 });
    expect(pit.shellDepths[0]).toBe(2);
  });

  it('a player standing in a pit fills it even when the ground a step ahead is the next cell', async () => {
    pit.depth = 5;
    pit.onlyCell = 'underfoot';
    motion.forward = [1, 0, 0];
    recordHarvestForResource('dirt', 1);
    expect(await fillPitWithDirt(SHOVEL, null, 'self')).toBe(true);
    expect(pit.fills).toBe(1);
    expect(getHarvested('good:dirt')).toBe(0);
  });

  it('a pit filled level clears the picked spot', async () => {
    pit.depth = 0.5;
    recordHarvestForResource('dirt', 1);
    setToolTarget(pitTarget);
    await fillPitWithDirt(SHOVEL, pitTarget);
    expect(getToolTarget()).toBeNull();
    expect(toastFns.success.mock.calls.at(-1)?.[1]?.description).toMatch(/level/);
  });
});

describe('dig yields by shell', () => {
  it.each([
    ['grass', 'dirt'], ['soil', 'dirt'], ['dirt', 'dirt'], ['mixed_earth', 'clay'],
    ['gold', 'gold'], ['gold_mirror', 'gold'], ['bedrock', null], ['coal', null],
  ] as const)('%s → %s', (shell, good) => {
    expect(digYieldForShell(shell)).toBe(good);
  });

  it('a shovel digging soil collects +1 Dirt', async () => {
    expect(await applyToolToTarget(SHOVEL, ground)).toBe(true);
    expect(getHarvested('good:dirt')).toBe(1);
    expect(gatheredGoodTotals().dirt).toBe(1);
  });

  it('digging the mixed earth collects Clay', async () => {
    floor.shellId = 'mixed_earth';
    await applyToolToTarget(SHOVEL, { ...ground, shellId: 'mixed_earth' });
    expect(getHarvested('good:clay')).toBe(1);
    expect(getHarvested('good:dirt')).toBe(0);
  });

  it('a resisted swing yields nothing', async () => {
    impact.cut = false;
    await applyToolToTarget(SHOVEL, ground);
    expect(getHarvested('good:dirt')).toBe(0);
  });

  it.each([[SHOVEL, 'Stone Shovel'], [PICK, 'Stone Pick']])('the Gold Vein refuses the %s before any swing', async (tool, label) => {
    floor.shellId = 'gold';
    expect(goldToolRefusal(tool, 'gold', label)).toMatch(/Prospector's Pick/);
    expect(await applyToolToTarget(tool, { ...ground, shellId: 'gold' })).toBe(true);
    expect(impact.calls).toBe(0);
    expect(getHarvested('good:gold')).toBe(0);
  });

  it("the Prospector's Pick at the Gold Vein collects +1 Gold", async () => {
    floor.shellId = 'gold';
    expect(goldToolRefusal(PROSPECTOR, 'gold', "Prospector's Pick")).toBeNull();
    await applyToolToTarget(PROSPECTOR, { ...ground, shellId: 'gold' });
    expect(getHarvested('good:gold')).toBe(1);
  });
});

describe('beach sand is salt', () => {
  it('a shovel on the shore gathers +1 Salt', async () => {
    surface.cls = 'shore';
    expect(await applyToolToTarget(SHOVEL, beach)).toBe(true);
    expect(getHarvested('good:salt')).toBe(1);
  });

  it('a bucket on the shore still collects water, not salt', async () => {
    surface.cls = 'shore';
    await applyToolToTarget(BUCKET, beach);
    expect(getHarvested('good:salt')).toBe(0);
  });

  it('a shovel on beach sand picked as ground still gathers Salt, not dirt', async () => {
    surface.cls = 'shore';
    expect(await applyToolToTarget(SHOVEL, ground)).toBe(true);
    expect(getHarvested('good:salt')).toBe(1);
    expect(getHarvested('good:dirt')).toBe(0);
  });

  it('a shovel swung on the beach with nothing picked scoops Salt', async () => {
    surface.cls = 'shore';
    expect(await applyToolToTarget(SHOVEL, null, 'self')).toBe(true);
    expect(getHarvested('good:salt')).toBe(1);
  });

  it('a shovel swung inland with nothing picked gathers no salt', async () => {
    surface.cls = 'land';
    await applyToolToTarget(SHOVEL, null, 'self');
    expect(getHarvested('good:salt')).toBe(0);
  });

  it('a spot picked far behind the player is forgotten, so the shovel digs the sand underfoot', async () => {
    surface.cls = 'shore';
    const far: ToolTarget = { ...beach, id: 'surface:far', point: [0, 100, 40] };
    setToolTarget(far);
    expect(await applyToolToTarget(SHOVEL, far, 'self')).toBe(true);
    expect(getHarvested('good:salt')).toBe(1);
    expect(getToolTarget()).toBeNull();
  });

  it('switching tools forgets the spot picked for the last one', () => {
    setHeldTool({ prefabId: BUCKET, source: {} as never });
    setToolTarget(beach);
    setHeldTool({ prefabId: SHOVEL, source: {} as never });
    expect(getToolTarget()).toBeNull();
    // Picking a spot for the same tool keeps it.
    setToolTarget(beach);
    setHeldTool({ prefabId: SHOVEL, source: {} as never });
    expect(getToolTarget()).toBe(beach);
    setHeldTool(null);
  });

  it('a shovel at water says to dig the beach, not that there is no water', async () => {
    surface.cls = 'ocean';
    expect(await applyToolToTarget(SHOVEL, beach)).toBe(false);
    expect(getHarvested('good:salt')).toBe(0);
  });

  it('a shovel in open ocean gathers no salt', async () => {
    surface.cls = 'ocean';
    await applyToolToTarget(SHOVEL, beach);
    expect(getHarvested('good:salt')).toBe(0);
  });

  it('the Salt Rock costs 1 Salt and spending it draws the salt', () => {
    const cost = prefabCost('consumable_salt_rock');
    expect(cost).toEqual({ salt: 1 });
    expect(formatCost(cost)).toBe('Salt 1');
    expect(checkAffordable(cost).ok).toBe(false);
    recordHarvestForResource('salt', 2);
    expect(checkAffordable(cost).ok).toBe(true);
    expect(spendMaterials(cost)).toBe(true);
    expect(getHarvested('good:salt')).toBe(1);
  });
});

describe('new goods reach the tally and the stand', () => {
  it.each(['dirt', 'clay', 'gold', 'salt'] as const)('%s is a gathered good with a stand price', (id) => {
    expect(GATHERED_GOODS.some((g) => g.id === id)).toBe(true);
    expect(getTradingGood(id)).toBeDefined();
    recordHarvestForResource(id, 3);
    expect(heldGood(id)).toBe(3);
  });
});

describe('a ghost cannot dig', () => {
  it('turns every non-gather tool away before any swing', async () => {
    bindLifeUser('ghost-tester');
    damageLife(5000, 'shark');
    expect(await applyToolToTarget(SHOVEL, ground)).toBe(false);
    expect(impact.calls).toBe(0);
    expect(getHarvested('good:dirt')).toBe(0);
    expect(toastFns.message.mock.calls.at(-1)?.[0]).toBe('You are a ghost');
  });
});
