import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EARTH_RADIUS, earthLocalToWorld, getEarthPose } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { TIDE_MAX_M } from '@/lib/brain/sea/seaSurface';
import { VILLAGE_CENTRE, VILLAGE_RECT } from '@/lib/brain/npc/villageSite';
import { blockStatus, claimBlockWithMarker, defaultClaimDeps } from '../boundaryMarker';
import { canBuildAtCell, claimLandPlot, clearLandPlotsCache, getPlotAtCell, loadLandPlots } from '../landPlots';
import { landHoldings } from '../landFences';
import { WALL_PITCH } from '../buildGrid';
import { tangentDirection, tangentToSurfaceLocal } from '../landGrid';
import { canClearAtWorldPoint } from '../landPermissions';
import { pondPlots } from '../pondLand';
import { layRoadBlock, roadConnects } from '../roads';
import { NPC_VILLAGE_OWNER, isVillagePlot } from '../villageLand';

const MID = { cx: 33, cz: 37 };

beforeEach(() => { localStorage.clear(); clearLandPlotsCache(); });

describe("the NPC village's plot", () => {
  it('is land the tide never covers, clear of the pond', () => {
    for (let cz = VILLAGE_RECT.cz0; cz < VILLAGE_RECT.cz1; cz++) {
      for (let cx = VILLAGE_RECT.cx0; cx < VILLAGE_RECT.cx1; cx++) {
        const mid = tangentDirection((cx + 0.5) * WALL_PITCH, (cz + 0.5) * WALL_PITCH);
        expect(groundElevationAt(mid)).toBeGreaterThan(TIDE_MAX_M);
        expect(isVillagePlot(getPlotAtCell(cx, cz))).toBe(true);
      }
    }
    for (const p of pondPlots()) expect(p.cellRect.cz1).toBeLessThan(VILLAGE_RECT.cz0);
    expect(getPlotAtCell(VILLAGE_RECT.cx0 - 1, MID.cz)).toBeNull();
    expect(loadLandPlots('some-project')).toEqual([]);
  });

  it('cannot be claimed, paved or built on, and costs nothing to try', async () => {
    const burn = vi.fn();
    const deps = { ...defaultClaimDeps, burn, getBalance: async () => 100 };
    expect(blockStatus(MID.cx, MID.cz, 'me').status).toBe('commons');
    expect(await claimBlockWithMarker({ ...MID, ownerId: 'me' }, deps)).toMatchObject({ ok: false, reason: expect.stringMatching(/NPC village/) });
    expect(await layRoadBlock({ ...MID, ownerId: 'me' }, deps)).toMatchObject({ ok: false, reason: expect.stringMatching(/NPC village/) });
    expect(canBuildAtCell(MID.cx, MID.cz, 'me')).toMatchObject({ ok: false, reason: expect.stringMatching(/NPC village/) });
    expect(burn).not.toHaveBeenCalled();
  });

  it('lets a road run up to its fence, and a player take back a piece left there', () => {
    expect(roadConnects(VILLAGE_RECT.cx0 - 1, MID.cz, 'me')).toBe(true);
    const p = tangentToSurfaceLocal(VILLAGE_CENTRE.tx, VILLAGE_CENTRE.tz);
    const k = EARTH_RADIUS / Math.hypot(p[0], p[1], p[2]);
    expect(canClearAtWorldPoint(earthLocalToWorld([p[0] * k, p[1] * k, p[2] * k], getEarthPose()), 'me').ok).toBe(true);
  });

  it('has a fence with a way in on every side and its sign on the side players come from', () => {
    const [h] = landHoldings(loadLandPlots());
    expect(h.ownerId).toBe(NPC_VILLAGE_OWNER);
    expect(h.edges.length).toBe(4 * (VILLAGE_RECT.cx1 - VILLAGE_RECT.cx0));
    expect(h.edges.filter((e) => e.open).length).toBe(4);
    expect(h.edges.find((e) => e.gate)).toMatchObject({ ox: 0, oz: -1 });
  });

  it("leaves a player's own land around it alone", () => {
    claimLandPlot({ ownerId: 'them', cellRect: { cx0: 0, cz0: 0, cx1: 2, cz1: 2 }, anchorId: 'x', priceSwarm: 0 });
    expect(getPlotAtCell(1, 1)?.ownerId).toBe('them');
  });
});
