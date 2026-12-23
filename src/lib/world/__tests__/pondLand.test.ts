import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EARTH_RADIUS, earthLocalToWorld, getEarthPose } from '@/lib/brain/earth';
import { blockStatus, claimBlockWithMarker, defaultClaimDeps } from '../boundaryMarker';
import { canBuildAtCell, cellInRect, claimLandPlot, clearLandPlotsCache, getPlotAtCell, loadLandPlots } from '../landPlots';
import { tangentToSurfaceLocal } from '../landGrid';
import { canBuildAtWorldPoint, canClearAtWorldPoint } from '../landPermissions';
import { blockTouchesPond, isPondPlot, pondPlots } from '../pondLand';
import { layRoadBlock, roadConnects } from '../roads';

// The pond's middle, and the first free block past its bank on the village side.
const POND = { cx: 0, cz: -12 };
const BANK = (() => { let cz = POND.cz; while (blockTouchesPond(0, cz)) cz++; return { cx: 0, cz }; })();

beforeEach(() => { localStorage.clear(); clearLandPlotsCache(); });

describe('the village pond is public land', () => {
  it('covers exactly the blocks the pond touches, each once', () => {
    for (let cz = -20; cz <= -4; cz++) for (let cx = -8; cx <= 8; cx++) {
      const n = pondPlots().filter((p) => cellInRect(cx, cz, p.cellRect)).length;
      expect(n).toBe(blockTouchesPond(cx, cz) ? 1 : 0);
    }
    expect(isPondPlot(getPlotAtCell(POND.cx, POND.cz))).toBe(true);
    expect(getPlotAtCell(BANK.cx, BANK.cz)).toBeNull();
    expect(loadLandPlots('some-project')).toEqual([]);
  });

  it('cannot be claimed or paved, and costs nothing to try', async () => {
    const burn = vi.fn();
    const deps = { ...defaultClaimDeps, burn, getBalance: async () => 100 };
    expect(blockStatus(POND.cx, POND.cz, 'me').status).toBe('commons');
    expect(await claimBlockWithMarker({ ...POND, ownerId: 'me' }, deps)).toMatchObject({ ok: false });
    expect(await layRoadBlock({ ...POND, ownerId: 'me' }, deps)).toMatchObject({ ok: false, reason: expect.stringMatching(/pond/) });
    expect(burn).not.toHaveBeenCalled();
  });

  it('lets a road start on its bank', () => {
    expect(roadConnects(BANK.cx, BANK.cz, 'me', loadLandPlots(), [])).toBe(true);
  });

  it('is not built on, but your own piece there can be taken away', () => {
    expect(canBuildAtCell(POND.cx, POND.cz, 'me').ok).toBe(false);
    const world = (cx: number, cz: number) => {
      const p = tangentToSurfaceLocal((cx + 0.5) * 2.5, (cz + 0.5) * 2.5);
      const k = EARTH_RADIUS / Math.hypot(p[0], p[1], p[2]);
      return earthLocalToWorld([p[0] * k, p[1] * k, p[2] * k], getEarthPose());
    };
    expect(canBuildAtWorldPoint(world(POND.cx, POND.cz), 'me').ok).toBe(false);
    expect(canClearAtWorldPoint(world(POND.cx, POND.cz), 'me').ok).toBe(true);
    // Someone else's private land still refuses both.
    claimLandPlot({ ownerId: 'them', cellRect: { cx0: 0, cz0: 0, cx1: 1, cz1: 1 }, anchorId: 'x', priceSwarm: 0 });
    expect(canClearAtWorldPoint(world(0, 0), 'me').ok).toBe(false);
  });
});
