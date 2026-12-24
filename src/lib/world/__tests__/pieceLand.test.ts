import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '@/lib/brain/earth';
import {
  FIRE_PIT_ID, JETTY_ID, TRADING_STAND_ID, USER_HOUSE_ID, listPrefabs, registerCustomPrefab, unregisterCustomPrefab, getPrefab,
} from '@/lib/brain/prefabHouseCatalog';
import { WORLD_GRID_ORIGIN_ANCHOR } from '../buildGrid';
import { tangentToSurfaceLocal } from '../landGrid';
import { requestCastCommit, setCastCommitter, setPendingCast } from '../assetCaster';
import type { LandPlot } from '../landPlots';
import { checkStructure, isLandBoundPiece } from '../structureRules';

const ME = 'me';
const M = 2.5; // one land block
const at = (tx: number, tz: number): Vec3 => {
  const v = tangentToSurfaceLocal(tx, tz);
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const plot = (cx0: number, cz0: number, w: number, d: number, extra: Partial<LandPlot> = {}): LandPlot => ({
  id: `p${cx0}:${cz0}`, ownerId: ME, cellRect: { cx0, cz0, cx1: cx0 + w, cz1: cz0 + d },
  anchorId: WORLD_GRID_ORIGIN_ANCHOR, priceSwarm: 0, claimedAt: 1, unlocksLandmarks: true, kind: 'private', ...extra,
});
const reason = (prefabId: string, dir: Vec3, plots: LandPlot[], yaw = 0) => {
  const v = checkStructure({ prefabId, dir, yaw, actorId: ME, others: [], plots });
  return v.ok === false ? v.reason : 'ok';
};

const PIECES = [
  'foundation_granite', 'floor_concrete', 'wall_limestone', 'wall_oak', 'door_oak', 'window_pane',
  'roof_terracotta', TRADING_STAND_ID,
];
// A 4 × 4 block holding; its middle is a block corner.
const HOME = plot(40, 40, 4, 4);
const MIDDLE = at(42 * M, 42 * M);

describe('built pieces need their builder\'s own land', () => {
  it('covers every piece in the catalogue except carried things, Fire Pits and the big buildings', () => {
    expect(listPrefabs().map((p) => p.id).filter(isLandBoundPiece).sort()).toEqual([...PIECES].sort());
    expect(isLandBoundPiece(USER_HOUSE_ID)).toBe(false);
    expect(isLandBoundPiece(JETTY_ID)).toBe(false);
  });

  it.each(PIECES)('%s: own land only', (id) => {
    expect(reason(id, MIDDLE, [HOME])).toBe('ok');
    expect(reason(id, MIDDLE, [])).toMatch(/own land/);
    expect(reason(id, MIDDLE, [{ ...HOME, ownerId: 'other' }])).toMatch(/another player/);
    expect(reason(id, MIDDLE, [{ ...HOME, kind: 'commons' }])).toMatch(/public land/);
  });

  it('refuses a piece that hangs over the edge, though its middle is on own land', () => {
    const nearEdge = at(44 * M - 0.5, 42 * M);
    expect(reason('foundation_granite', nearEdge, [HOME])).toMatch(/own land/);
    expect(reason('foundation_granite', nearEdge, [HOME, plot(44, 40, 4, 4, { ownerId: 'other' })])).toMatch(/another player/);
  });

  it('lets a thin edge lie over the border onto free ground, not onto a neighbour', () => {
    const dir = at(44 * M - 1.1, 42 * M); // 0.1 m over
    expect(reason('foundation_granite', dir, [HOME])).toBe('ok');
    expect(reason('foundation_granite', dir, [HOME, plot(44, 40, 4, 4, { ownerId: 'other' })])).toMatch(/another player/);
  });

  it('sees the corner of a neighbour\'s block that pokes under one side', () => {
    const plots = [plot(42, 42, 1, 1, { ownerId: 'other' }), plot(38, 38, 9, 9)];
    expect(reason('foundation_granite', at(103.75, 105.925), plots)).toMatch(/another player/);
  });

  it('fits a foundation on a single owned block', () => {
    expect(reason('foundation_granite', at(40.5 * M, 40.5 * M), [plot(40, 40, 1, 1)])).toBe('ok');
  });

  it('covers builds made in the Lab, and leaves tools, salt and Fire Pits alone', () => {
    const lab = { ...getPrefab('wall_oak')!, id: 'mint:test-wall' };
    registerCustomPrefab(lab);
    expect(reason(lab.id, MIDDLE, [])).toMatch(/own land/);
    unregisterCustomPrefab(lab.id);
    for (const id of ['tool_axe_stone', 'tool_boundary_marker', 'tool_bucket_wood', 'consumable_salt_rock', FIRE_PIT_ID]) {
      expect(reason(id, MIDDLE, [])).toBe('ok');
    }
  });
});

describe('placing from the button above the scene', () => {
  it('goes through the ghost\'s own check while there is one', () => {
    const placed = vi.fn();
    setPendingCast({ kind: 'prefab', ghost: { kind: 'ring', color: '#fff' }, hitPoint: [1, 0, 0], onConfirm: placed });
    const check = vi.fn();
    const off = setCastCommitter(check);
    requestCastCommit();
    expect(check).toHaveBeenCalledOnce();
    expect(placed).not.toHaveBeenCalled();
    off();
    requestCastCommit();
    expect(placed).toHaveBeenCalledOnce();
  });
});
