import { beforeEach, describe, expect, it } from 'vitest';
import { EARTH_RADIUS, getEarthLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { WORLD_GRID_ORIGIN_ANCHOR } from '../buildGrid';
import {
  LAND_FACE_COUNT, blockExists, blocksAcrossJoin, chordMetres, joinLinks, landFaceAt, landFaceOfTangent,
  landFaces, normalToTangent, tangentDirection, tangentToSurfaceLocal,
} from '../landGrid';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import { LAND_CLAIM_TYPE, recordLocalLandClaims, signLandClaim } from '../landClaimsStore';
import { landHoldings } from '../landFences';
import { PLOT_CELL, clearLandPlotsCache, replaceLegacyLandPlots, tangentToCell, type LandPlot } from '../landPlots';
import { MAX_RELOCATE_RING, isWaterBlock, nearestFreeLandBlock } from '../boundaryMarker';

const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
/** Even spots all over the planet. */
const spots = (count: number): Vec3[] => Array.from({ length: count }, (_, i) => {
  const y = 1 - (2 * i + 1) / count, r = Math.sqrt(1 - y * y), a = i * 2.399963;
  return [r * Math.cos(a), y, r * Math.sin(a)];
});
const cellAt = (n: Vec3) => { const t = normalToTangent(n); return tangentToCell(t.tx, t.tz); };
const plot = (ownerId: string, cells: { cx: number; cz: number }[], claimedAt = 1): LandPlot[] => cells.map((c) => ({
  id: `${ownerId}:${c.cx}:${c.cz}`, ownerId, cellRect: { cx0: c.cx, cz0: c.cz, cx1: c.cx + 1, cz1: c.cz + 1 },
  anchorId: WORLD_GRID_ORIGIN_ANCHOR, priceSwarm: 3, claimedAt, unlocksLandmarks: true, kind: 'private',
}));
/** A block on face 0 whose +cx neighbour is on another face. */
function blockAtJoin() {
  for (let cx = 300; cx < 500; cx++) {
    const across = blocksAcrossJoin(cx, 3, 1, 0);
    if (landFaceAt(unit(tangentToSurfaceLocal(cx * PLOT_CELL, 3.5 * PLOT_CELL))) === 0 && across.length) return { cell: { cx, cz: 3 }, across };
  }
  throw new Error('no join found');
}

beforeEach(() => { localStorage.clear(); clearLandPlotsCache(); });

describe('land grid', () => {
  it('numbers every spot on the planet, and finds it again', () => {
    for (const n of spots(20_000)) {
      const t = normalToTangent(n);
      expect(chordMetres(unit(tangentToSurfaceLocal(t.tx, t.tz)), n)).toBeLessThan(0.02);
      const c = tangentToCell(t.tx, t.tz);
      expect(landFaceOfTangent(t.tx)).toBeGreaterThanOrEqual(0);
      expect(landFaceOfTangent(t.tx)).toBeLessThan(LAND_FACE_COUNT);
      expect(blockExists(c.cx, c.cz)).toBe(true);
    }
  });

  it('gives no two places the same block', () => {
    const seen = new Map<string, Vec3>();
    for (const n of spots(40_000)) {
      const c = cellAt(n), k = `${c.cx}:${c.cz}`, prev = seen.get(k);
      if (prev) expect(chordMetres(prev, n)).toBeLessThan(6);
      seen.set(k, n);
    }
  });

  it('keeps blocks close to square everywhere', () => {
    for (const n of spots(3000)) {
      const { cx, cz } = cellAt(n);
      const at = (x: number, z: number) => tangentDirection((cx + x) * PLOT_CELL, (cz + z) * PLOT_CELL);
      for (const side of [chordMetres(at(0, 0), at(1, 0)), chordMetres(at(0, 0), at(0, 1))]) {
        expect(side).toBeGreaterThan(2.45);
        expect(side).toBeLessThan(3.25);
      }
    }
  });

  it('leaves the village where it always was', () => {
    const f = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
    const at = normalToTangent(unit([0, 1, 2].map((i) => f.normal[i] * EARTH_RADIUS + f.right[i] * 101 + f.forward[i] * 33) as Vec3));
    expect(at.tx).toBeCloseTo(101, 0);
    expect(at.tz).toBeCloseTo(33, 0);
    expect(landFaces()[0]).toEqual(f);
  });

  it('refuses numbers no ground has', () => {
    expect(blockExists(680, 0)).toBe(true); // the village sheet keeps its numbers
    expect(blockExists(2000 + 600, 0)).toBe(false);
    expect(blockExists(120_000, 0)).toBe(false);
    expect(blockExists(-2000, 0)).toBe(false);
    expect(isWaterBlock(120_000, 0)).toBe(true);
  });

  it('has dry land to claim on every side of the planet', () => {
    const v = landFaces()[0].normal;
    const dry = spots(2000).filter((n) => { const c = cellAt(n); return !isWaterBlock(c.cx, c.cz); });
    expect(dry.some((n) => n[0] * v[0] + n[1] * v[1] + n[2] * v[2] < -0.5)).toBe(true);
    expect(new Set(dry.map((n) => landFaceAt(n))).size).toBeGreaterThan(5);
  });
});

describe('land claimed far out on the old sheet', () => {
  // 1,500 m out: past the end of face 0, where the old grid still had numbers.
  const old = { cx: 540, cz: 20 };
  const there = tangentDirection((old.cx + 0.5) * PLOT_CELL, (old.cz + 0.5) * PLOT_CELL);

  it('is on another face now, but a claim there keeps its ground', () => {
    expect(landFaceAt(there)).not.toBe(0);
    expect(cellAt(there)).not.toEqual(old);
    replaceLegacyLandPlots(plot('a', [old]));
    expect(cellAt(there)).toEqual(old);
  });

  it('gives way to a block claimed there before it', () => {
    const c = cellAt(there);
    replaceLegacyLandPlots([...plot('a', [old], 20), ...plot('b', [c], 10)]);
    expect(cellAt(there)).toEqual(c);
  });
});

describe('two signed claims over one far spot', () => {
  it('compares the two blocks, not an older block folded in beside one', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const priv = arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
    const pub = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
    const ownerId = await computeUserId(pub);
    const there = tangentDirection(540.5 * PLOT_CELL, 20.5 * PLOT_CELL);
    const c = cellAt(there);
    const sign = (cx: number, cz: number, claimedAt: number) => signLandClaim(
      { type: LAND_CLAIM_TYPE, cx, cz, ownerId, claimedAt, priceSwarm: 3 }, priv, pub,
    );
    recordLocalLandClaims([await sign(540, 20, 20), await sign(c.cx, c.cz, 30)], Date.now());
    expect(cellAt(there)).toEqual({ cx: 540, cz: 20 });
    recordLocalLandClaims([await sign(c.cx + 1, c.cz, 10)], Date.now());
    expect(cellAt(there)).toEqual({ cx: 540, cz: 20 });
  });
});

describe('across a join', () => {
  it('links the blocks that touch, both ways', () => {
    const { cell, across } = blockAtJoin();
    const links = joinLinks([cell, across[0]]);
    expect(links.get(`${cell.cx}:${cell.cz}`)).toEqual([`${across[0].cx}:${across[0].cz}`]);
    expect(links.get(`${across[0].cx}:${across[0].cz}`)).toEqual([`${cell.cx}:${cell.cz}`]);
    expect(blocksAcrossJoin(5, 5, 1, 0)).toEqual([]);
  });

  it('is one holding, with one gate and no fence between', () => {
    const { cell, across } = blockAtJoin();
    const held = landHoldings(plot('a', [cell, across[0]]));
    expect(held).toHaveLength(1);
    expect(held[0].blocks).toBe(2);
    expect(held[0].edges.filter((e) => e.gate)).toHaveLength(1);
    expect(held[0].edges.some((e) => e.cx === cell.cx && e.cz === cell.cz && e.ox === 1)).toBe(false);
  });

  it('moves a lost block only to whole blocks', () => {
    const { cell } = blockAtJoin();
    const to = nearestFreeLandBlock(cell.cx, cell.cz, () => false)!;
    expect(landFaceAt(unit(tangentToSurfaceLocal((to.cx + 0.5) * PLOT_CELL, (to.cz + 0.5) * PLOT_CELL)))).toBe(0);
    expect(Math.abs(to.cx - cell.cx)).toBeLessThanOrEqual(MAX_RELOCATE_RING);
  });
});
