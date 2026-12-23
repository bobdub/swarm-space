import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, getEarthLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { BLANK_BAR_ID, JETTY_ID, USER_HOUSE_ID } from '@/lib/brain/prefabHouseCatalog';
import { getVillageDockSite, travel } from '@/lib/brain/sea/dockSite';
import { WORLD_GRID_ORIGIN_ANCHOR } from '../buildGrid';
import type { LandPlot } from '../landPlots';
import { landFaces, tangentToSurfaceLocal } from '../landGrid';
import {
  BAR_MIN_BLOCKS, HOUSE_MIN_BLOCKS, LANDMARK_SPACING_M, arcMetres, checkStructure, cleanStructureName,
  connectedOwnedBlocks, crowdedOut, footprintCells, villageLandmark, type PlacedStructure, type StructureCheck,
} from '../structureRules';
import {
  fitToGround, gridAlignedYaw, normalToSite, siteToNormal, snapStructureDir, structureFrame, yawFacing,
} from '../structureFrame';
import { floorElevation, pushOutOfBoxes, structureDeck } from '../structureDeck';
import { buildingShape, exteriorPanels, furnitureBoxes, panelYaw, wallBoxes } from '../structureShape';

const HOUSE = buildingShape(USER_HOUSE_ID)!;
const BAR = buildingShape(BLANK_BAR_ID)!;
const ME = 'me';
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
const plot = (cx0: number, cz0: number, w: number, d: number, extra: Partial<LandPlot> = {}): LandPlot => ({
  id: `p${cx0}:${cz0}`, ownerId: ME, cellRect: { cx0, cz0, cx1: cx0 + w, cz1: cz0 + d },
  anchorId: WORLD_GRID_ORIGIN_ANCHOR, priceSwarm: 0, claimedAt: 1, unlocksLandmarks: true, kind: 'private', ...extra,
});

/** A flat, dry spot at least `away` m from the village bar, squared up with the grid. */
function flatSpot(prefabId: string, away = 0): { dir: Vec3; yaw: number } {
  const s = buildingShape(prefabId)!;
  const bar = villageLandmark(BLANK_BAR_ID)!;
  for (let ring = 30; ring < 1500; ring += 20) {
    for (let a = 0; a < 24; a++) {
      const dir0 = unit(tangentToSurfaceLocal(Math.cos(a) * ring, Math.sin(a) * ring));
      if (arcMetres(dir0, bar) < away || groundElevationAt(dir0) < 1) continue;
      const yaw = gridAlignedYaw(dir0, 0);
      const dir = snapStructureDir(dir0, yaw, s);
      if (fitToGround(structureFrame(dir, yaw), s).drop < s.maxDropM) return { dir, yaw };
    }
  }
  throw new Error('no flat spot');
}
const check = (q: Partial<StructureCheck> & Pick<StructureCheck, 'prefabId' | 'dir' | 'yaw'>) =>
  checkStructure({ actorId: ME, others: [], plots: [], ...q });
const reason = (v: ReturnType<typeof check>) => (v.ok === false ? v.reason : 'ok');

describe('User House', () => {
  const at = flatSpot(USER_HOUSE_ID);
  const cells = footprintCells(at.dir, at.yaw, HOUSE);
  const cx = Math.min(...cells.map((c) => c.cx)), cz = Math.min(...cells.map((c) => c.cz));

  it('stands on 9 blocks and needs 12 connected ones', () => {
    expect(cells).toHaveLength(9);
    expect(HOUSE_MIN_BLOCKS).toBe(12);
    expect(check({ prefabId: USER_HOUSE_ID, ...at, plots: [plot(cx, cz, 3, 4)] })).toEqual({ ok: true });
    expect(reason(check({ prefabId: USER_HOUSE_ID, ...at, plots: [plot(cx, cz, 3, 3)] }))).toMatch(/12 connected blocks.*has 9/);
  });

  it('counts only blocks that touch edge to edge', () => {
    const plots = [plot(cx, cz, 3, 3), plot(cx + 3, cz + 3, 3, 3)];
    expect(connectedOwnedBlocks(plots, ME, { cx, cz })).toBe(9);
    expect(reason(check({ prefabId: USER_HOUSE_ID, ...at, plots }))).toMatch(/has 9/);
  });

  it('never stands on public, foreign or free ground', () => {
    const roomy = plot(cx, cz, 3, 3);
    for (const plots of [
      [] as LandPlot[],
      [{ ...roomy, cellRect: { cx0: cx, cz0: cz, cx1: cx + 5, cz1: cz + 5 }, ownerId: 'other' }],
      [{ ...roomy, cellRect: { cx0: cx, cz0: cz, cx1: cx + 5, cz1: cz + 5 }, kind: 'commons' as const }],
    ]) expect(reason(check({ prefabId: USER_HOUSE_ID, ...at, plots }))).toMatch(/own land/);
  });

  it('will not go through another house, but may be nudged where it stands', () => {
    const plots = [plot(cx - 4, cz - 4, 12, 12)];
    const others: PlacedStructure[] = [{ placementId: 'h', prefabId: USER_HOUSE_ID, localNormal: at.dir, yaw: at.yaw, createdAt: 1 }];
    expect(reason(check({ prefabId: USER_HOUSE_ID, ...at, plots, others }))).toMatch(/already stands/);
    expect(check({ prefabId: USER_HOUSE_ID, ...at, plots, others, ignoreId: 'h' })).toEqual({ ok: true });
  });

  it('is refused where the village stands', () => {
    const dir = villageLandmark(BLANK_BAR_ID)!;
    const yaw = gridAlignedYaw(dir, 0);
    const own = footprintCells(dir, yaw, HOUSE);
    const plots = [plot(own[0].cx - 5, own[0].cz - 5, 12, 12)];
    expect(reason(check({ prefabId: USER_HOUSE_ID, dir, yaw, plots }))).toMatch(/village building/);
  });

  it('stands on your own land on any side of the planet, on the block lines there', () => {
    const v = landFaces()[0].normal;
    let stood = 0;
    for (const f of landFaces()) {
      for (let k = 0; k < 40; k++) {
        const near = unit([0, 1, 2].map((i) => f.normal[i] + f.right[i] * 0.03 * (k % 7 - 3) + f.forward[i] * 0.03 * (Math.floor(k / 7) - 3)) as Vec3);
        const yaw = gridAlignedYaw(near, 0);
        const dir = snapStructureDir(near, yaw, HOUSE);
        const own = footprintCells(dir, yaw, HOUSE);
        const cx0 = Math.min(...own.map((c) => c.cx)), cz0 = Math.min(...own.map((c) => c.cz));
        const q = { prefabId: USER_HOUSE_ID, dir, yaw, plots: [plot(cx0, cz0, 4, 4)] };
        const v1 = check(q);
        if (v1.ok === false) { expect(v1.reason).toMatch(/steep|sea|water|village|dry/i); continue; }
        expect(own.length).toBeLessThanOrEqual(12);
        expect(reason(check({ ...q, plots: [] }))).toMatch(/your own land/);
        if (dir[0] * v[0] + dir[1] * v[1] + dir[2] * v[2] < 0) stood += 1;
        break;
      }
    }
    expect(stood).toBeGreaterThan(1);
  });
});

describe('Blank Bar', () => {
  it('is 24 × 20 m, 80 blocks, like the village bar', () => {
    expect([BAR.halfW * 2, BAR.halfD * 2]).toEqual([24, 20]);
    const at = flatSpot(BLANK_BAR_ID);
    expect(footprintCells(at.dir, at.yaw, BAR).length).toBeGreaterThanOrEqual(BAR_MIN_BLOCKS);
  });

  it('keeps 800 m from the village bar and from any other', () => {
    const near = flatSpot(BLANK_BAR_ID);
    expect(reason(check({ prefabId: BLANK_BAR_ID, ...near }))).toMatch(/800 m.*village bar/);
    const far = flatSpot(BLANK_BAR_ID, LANDMARK_SPACING_M + 5);
    // Far enough: now it is the land that is missing.
    expect(reason(check({ prefabId: BLANK_BAR_ID, ...far }))).toMatch(/own land/);
    const others: PlacedStructure[] = [{
      placementId: 'b', prefabId: BLANK_BAR_ID, localNormal: travel(far.dir, structureFrame(far.dir, 0).forward, 700), yaw: 0, createdAt: 1,
    }];
    expect(reason(check({ prefabId: BLANK_BAR_ID, ...far, others }))).toMatch(/next bar is 700 m/);
    const cells = footprintCells(far.dir, far.yaw, BAR);
    const xs = cells.map((c) => c.cx), zs = cells.map((c) => c.cz);
    const x0 = Math.min(...xs), z0 = Math.min(...zs);
    const plots = [plot(x0, z0, Math.max(...xs) - x0 + 1, Math.max(...zs) - z0 + 1)];
    expect(check({ prefabId: BLANK_BAR_ID, ...far, plots })).toEqual({ ok: true });
  });

  it('keeps the older of two bars built too close while apart', () => {
    const a = flatSpot(BLANK_BAR_ID).dir;
    const f = structureFrame(a, 0).forward;
    const bar = (placementId: string, createdAt: number, m: number): PlacedStructure =>
      ({ placementId, prefabId: BLANK_BAR_ID, yaw: 0, createdAt, localNormal: travel(a, f, m) });
    const list = [bar('late', 20, 100), bar('early', 10, 0), bar('far', 30, 850)];
    expect([...crowdedOut(list)]).toEqual(['late']);
    expect([...crowdedOut([...list].reverse())]).toEqual(['late']);
  });

  it('cleans the name on its sign', () => {
    expect(cleanStructureName('  The\nRusty\u202e  Anchor ')).toBe('The Rusty Anchor');
    expect(cleanStructureName('x'.repeat(99))).toHaveLength(32);
    expect(cleanStructureName(undefined)).toBe('');
  });
});

describe('Jetty & Boat', () => {
  const dock = getVillageDockSite()!;

  it('keeps 800 m from the village jetty, and needs a shoreline', () => {
    const q = { prefabId: JETTY_ID, yaw: yawFacing(dock.jettyStart, dock.jettyDir) };
    expect(reason(check({ ...q, dir: dock.jettyStart }))).toMatch(/800 m.*village jetty/);
    const inland = flatSpot(USER_HOUSE_ID, 0);
    // Any inland spot over 800 m from the dock.
    let seen = false;
    for (let b = 0; b < 72 && !seen; b++) {
      const f = structureFrame(inland.dir, (b * Math.PI) / 36).forward;
      for (let m = 800; m < 2600 && !seen; m += 100) {
        const dir = travel(inland.dir, f, m);
        if (groundElevationAt(dir) < 5 || arcMetres(dir, dock.jettyStart) < LANDMARK_SPACING_M) continue;
        expect(check({ prefabId: JETTY_ID, dir, yaw: 0 }).ok).toBe(false);
        seen = true;
      }
    }
    expect(seen).toBe(true);
  });

  it('goes up on a far shore, with water deep enough for its boat', () => {
    let found: Vec3 | null = null;
    for (let b = 0; b < 72 && !found; b++) {
      const f = structureFrame(dock.jettyStart, (b * Math.PI) / 36).forward;
      for (let m = 820; m < 3000 && !found; m += 8) {
        const dir = travel(dock.jettyStart, f, m);
        if (Math.abs(groundElevationAt(dir)) > 1) continue;
        if (check({ prefabId: JETTY_ID, dir, yaw: 0 }).ok) found = dir;
      }
    }
    expect(found).not.toBeNull();
    // Another jetty next to it is refused.
    const others: PlacedStructure[] = [{ placementId: 'j', prefabId: JETTY_ID, localNormal: found!, yaw: 0, createdAt: 1 }];
    expect(reason(check({ prefabId: JETTY_ID, dir: travel(found!, structureFrame(found!, 0).right, 60), yaw: 0, others }))).toMatch(/800 m/);
  });
});

describe('the walk-in shells', () => {
  it('turns a point into the site frame and back', () => {
    const fr = structureFrame(unit([0.3, 0.7, 0.2]), 1.1);
    const at = normalToSite(fr, siteToNormal(fr, 4, -7))!;
    expect(at.r).toBeCloseTo(4, 6);
    expect(at.f).toBeCloseTo(-7, 6);
    const d = structureFrame(fr.normal, yawFacing(fr.normal, fr.forward)).forward;
    expect(arcMetres(d, fr.forward) / EARTH_RADIUS).toBeLessThan(1e-6);
  });

  it.each([USER_HOUSE_ID, BLANK_BAR_ID])('%s lets you through the door and nowhere else', (id) => {
    const s = buildingShape(id)!;
    const boxes = [...wallBoxes(s), ...furnitureBoxes(id)];
    // Down the middle from 3 m outside to 3 m in: never pushed.
    for (let f = -s.halfD - 3; f < -s.halfD + 2; f += 0.1) expect(pushOutOfBoxes(boxes, 0, f, 0, 0.3)).toBeNull();
    for (const p of exteriorPanels(id)) expect(pushOutOfBoxes(boxes, p.r, p.f, 0, 0.3), p.slot).not.toBeNull();
  });

  it.each([USER_HOUSE_ID, BLANK_BAR_ID])('%s has a floor inside, a ramp at the door and ground outside', (id) => {
    const { dir, yaw } = flatSpot(id);
    const s = buildingShape(id)!;
    const fr = structureFrame(dir, yaw);
    const fit = fitToGround(fr, s);
    const deck = structureDeck('d', fr, s, fit);
    const el = (r: number, f: number) => deck.elevationAt(siteToNormal(fr, r, f));
    expect(el(0, 0)).toBeCloseTo(fit.floor, 3);
    expect(el(0, -s.halfD - fit.rampLen + 0.01)!).toBeCloseTo(fit.rampFoot, 1);
    expect(el(s.halfW + 1, 0)).toBeNull();
    expect(floorElevation(s, fit, s.doorHalf + 1, -s.halfD - 0.3)).toBeNull();
    // The floor clears the ground everywhere under it.
    for (let r = -s.halfW + 0.01; r < s.halfW; r += 1) for (let f = -s.halfD + 0.01; f < s.halfD; f += 1) {
      expect(el(r, f)!).toBeGreaterThan(groundElevationAt(siteToNormal(fr, r, f)));
    }
  });

  it('has a panel on every outside wall, each facing out', () => {
    for (const id of [USER_HOUSE_ID, BLANK_BAR_ID]) {
      const ps = exteriorPanels(id);
      expect(new Set(ps.map((p) => p.slot)).size).toBe(ps.length);
      for (const [or, of] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(ps.some((p) => p.or === or && p.of === of)).toBe(true);
      for (const p of ps) {
        const y = panelYaw(p); // local +Z in the block frame, whose +x is −r
        expect(-Math.sin(y)).toBeCloseTo(p.or, 6);
        expect(Math.cos(y)).toBeCloseTo(p.of, 6);
      }
    }
    expect(exteriorPanels(JETTY_ID)).toEqual([]);
  });
});
