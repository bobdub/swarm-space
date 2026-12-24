import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, getEarthLocalSiteFrame } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { WORLD_GRID_ORIGIN_ANCHOR } from '../buildGrid';
import { landFaceOfTangent, normalToTangent } from '../landGrid';
import { PLOT_CELL, type LandPlot } from '../landPlots';
import {
  edgeBlocked, edgeMid, fencePanelMatrix, landHoldings, placementFootprint, saleSignEdge, tangentToNormal,
} from '../landFences';

const plot = (ownerId: string, cx0: number, cz0: number, cx1: number, cz1: number, kind: LandPlot['kind'] = 'private'): LandPlot => ({
  id: `${ownerId}:${cx0}:${cz0}`, ownerId, cellRect: { cx0, cz0, cx1, cz1 }, anchorId: WORLD_GRID_ORIGIN_ANCHOR,
  priceSwarm: 0, claimedAt: 1, unlocksLandmarks: true, kind,
});

describe('landHoldings', () => {
  it('fences the four sides of one block, with one gate facing the village', () => {
    const [h] = landHoldings([plot('a', 10, 0, 11, 1)]);
    expect(h.blocks).toBe(1);
    expect(h.edges).toHaveLength(4);
    const gates = h.edges.filter((e) => e.gate);
    expect(gates).toHaveLength(1);
    expect([gates[0].ox, gates[0].oz]).toEqual([-1, 0]);
  });

  it('leaves exactly one opening on every side, the gate among them', () => {
    const [h] = landHoldings([plot('a', 10, 10, 15, 14)]);
    const open = h.edges.filter((e) => e.open);
    expect(new Set(open.map((e) => `${e.ox}:${e.oz}`)).size).toBe(4);
    expect(open).toHaveLength(4);
    expect(open.filter((e) => e.gate)).toHaveLength(1);
    // On the 5-block sides the opening is the middle panel.
    expect(open.filter((e) => e.oz).every((e) => e.cx === 12)).toBe(true);
  });

  it('runs one fence round touching plots of the same owner, L-shape included', () => {
    const hs = landHoldings([plot('a', 0, 0, 2, 1), plot('a', 0, 1, 1, 2)]);
    expect(hs).toHaveLength(1);
    expect(hs[0].blocks).toBe(3);
    expect(hs[0].edges).toHaveLength(8);
  });

  it('keeps neighbours apart and separate land separate', () => {
    const hs = landHoldings([plot('a', 0, 0, 1, 1), plot('b', 1, 0, 2, 1), plot('a', 9, 9, 10, 10)]);
    expect(hs.map((h) => h.ownerId).sort()).toEqual(['a', 'a', 'b']);
    expect(hs.every((h) => h.edges.length === 4)).toBe(true);
  });

  it('gives public land no fence, and the first plot over a block owns it', () => {
    expect(landHoldings([plot('dev', 0, 0, 4, 1, 'commons')])).toEqual([]);
    const hs = landHoldings([plot('a', 0, 0, 1, 1), plot('b', 0, 0, 1, 1)]);
    expect(hs.map((h) => h.ownerId)).toEqual(['a']);
  });

  it('puts the gate in the same place whatever order the plots arrive in', () => {
    const plots = [plot('a', 4, 4, 6, 5), plot('a', 4, 5, 5, 6), plot('a', 3, 4, 4, 5)];
    const gate = (l: LandPlot[]) => landHoldings(l)[0].edges.find((e) => e.gate)!.key;
    expect(gate([...plots].reverse())).toBe(gate(plots));
  });
});

describe('fencePanelMatrix', () => {
  it('stands every side on the drawn ground, facing out of the land', () => {
    const [h] = landHoldings([plot('a', 12, -7, 13, -6)]);
    const centre = tangentToNormal(h.centre.tx, h.centre.tz);
    for (const e of h.edges) {
      const m = fencePanelMatrix(e);
      const x = m.slice(0, 3), y = m.slice(4, 7), z = m.slice(8, 11), a = m.slice(12, 15);
      for (const p of [a, a.map((v, i) => v + x[i] * PLOT_CELL)]) {
        const r = Math.hypot(p[0], p[1], p[2]);
        const n = p.map((v) => v / r) as [number, number, number];
        expect(r).toBeCloseTo(EARTH_RADIUS + groundElevationAt(n), 2);
      }
      const dot = (u: number[], v: number[]) => u.reduce((s, c, i) => s + c * v[i], 0);
      const mid = a.map((v, i) => v + (x[i] * PLOT_CELL) / 2);
      const out = mid.map((v, i) => v - centre[i] * Math.hypot(...mid));
      expect(dot(out, z)).toBeGreaterThan(1);
      expect(dot(y, centre)).toBeGreaterThan(0.99);
      // Right-handed, or the pickets would render inside out.
      const cross = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
      expect(dot(cross, z)).toBeGreaterThan(0.9);
    }
  });

  it('round-trips the grid, and numbers the far side apart', () => {
    const n = tangentToNormal(40, -25);
    const t = normalToTangent(n);
    expect(t.tx).toBeCloseTo(40, 0);
    expect(t.tz).toBeCloseTo(-25, 0);
    expect(landFaceOfTangent(normalToTangent([-n[0], -n[1], -n[2]]).tx)).toBe(11);
  });
});

describe('edgeBlocked', () => {
  const [h] = landHoldings([plot('a', 0, 0, 1, 1)]);
  const side = (ox: number, oz: number) => h.edges.find((e) => e.ox === ox && e.oz === oz)!;
  // A w × d build centred at (tx, tz), turned `deg` degrees on the grid.
  const build = (tx: number, tz: number, w: number, d: number, deg = 0) => ({
    tx, tz, ux: Math.cos((deg * Math.PI) / 180), uz: Math.sin((deg * Math.PI) / 180), halfWidth: w / 2, halfDepth: d / 2,
  });
  const blocked = (b: ReturnType<typeof build>) => h.edges.filter((e) => edgeBlocked(e, [b])).map((e) => `${e.ox}:${e.oz}`);

  it('gives way to a wide build reaching the line from 1 m inside', () => {
    expect(edgeBlocked(side(1, 0), [build(PLOT_CELL - 1, PLOT_CELL / 2, 2.4, 2.4)])).toBe(true);
  });

  it('keeps every panel round a small build in the middle', () => {
    expect(blocked(build(PLOT_CELL / 2, PLOT_CELL / 2, 1, 1))).toEqual([]);
  });

  it('removes only its own panel for a wall on the line', () => {
    expect(blocked(build(PLOT_CELL, PLOT_CELL / 2, 0.2, PLOT_CELL))).toEqual(['1:0']);
  });

  it('follows the way the build is turned', () => {
    const plank = (deg: number) => build(PLOT_CELL / 2, PLOT_CELL / 2, 2.4, 0.2, deg);
    expect(blocked(plank(0)).sort()).toEqual(['-1:0', '1:0']);
    expect(blocked(plank(90)).sort()).toEqual(['0:-1', '0:1']);
    expect(blocked(plank(45))).toEqual([]);
  });

  it('reads a placement\'s size and turn onto the grid', () => {
    const f = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
    const at = (yaw: number) => placementFootprint({ localNormal: f.normal, localForward: f.forward, yaw }, { width: 4, depth: 1 })!;
    expect(at(0)).toMatchObject({ halfWidth: 2, halfDepth: 0.5 });
    expect(Math.abs(at(0).ux)).toBeCloseTo(1);
    expect(Math.abs(at(Math.PI / 2).uz)).toBeCloseTo(1);
  });
});

describe('saleSignEdge', () => {
  const land = [{ cx: 10, cz: 0 }, { cx: 11, cz: 0 }];
  const over = (cx: number, cz: number) => ({ tx: cx * PLOT_CELL, tz: cz * PLOT_CELL, ux: 1, uz: 0, halfWidth: 0.6, halfDepth: 0.6 });

  it('puts the sign on the outer side nearest the village, whatever order the blocks come in', () => {
    expect(saleSignEdge(land)).toMatchObject({ cx: 10, cz: 0, ox: -1, oz: 0 });
    expect(saleSignEdge([...land].reverse()).key).toBe(saleSignEdge(land).key);
  });

  it('moves along when a building covers that side, and still gives one when all are covered', () => {
    const e = saleSignEdge(land, [over(10, 0.5)]);
    expect([e.ox, e.oz]).not.toEqual([-1, 0]);
    expect(saleSignEdge(land, [{ ...over(11, 0.5), halfWidth: 9, halfDepth: 9 }])).toMatchObject({ cx: 10, ox: -1 });
  });
});
