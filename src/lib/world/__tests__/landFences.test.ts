import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { WORLD_GRID_ORIGIN_ANCHOR } from '../buildGrid';
import { PLOT_CELL, type LandPlot } from '../landPlots';
import {
  edgeBlocked, edgeMid, fencePanelMatrix, landHoldings, normalToTangent, tangentToNormal,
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

  it('round-trips the grid and ignores the far side of the planet', () => {
    const n = tangentToNormal(40, -25);
    const t = normalToTangent(n)!;
    expect(t.tx).toBeCloseTo(40, 0);
    expect(t.tz).toBeCloseTo(-25, 0);
    expect(normalToTangent([-n[0], -n[1], -n[2]])).toBeNull();
  });
});

describe('edgeBlocked', () => {
  it('gives way to a build on the line but not to one in the middle of the plot', () => {
    const [h] = landHoldings([plot('a', 0, 0, 1, 1)]);
    const e = h.edges[0];
    expect(edgeBlocked(e, [edgeMid(e)])).toBe(true);
    expect(edgeBlocked(e, [h.centre])).toBe(false);
  });
});
