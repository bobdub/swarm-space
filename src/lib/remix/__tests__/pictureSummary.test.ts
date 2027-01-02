import { describe, expect, it } from 'vitest';
import type { LabPicture, PictureStroke } from '@/lib/world/labPicture';
import { LAB_MATERIALS } from '../labMaterials';
import { mixPaint } from '../pigmentMixer';
import { recipeOfColor, summarizePicture } from '../pictureSummary';

const WATER = '#38bdf8', GOLD = '#eab308';
const pic = (...strokes: PictureStroke[]): LabPicture => ({ w: 1000, h: 1000, bg: '#f3ead6', strokes });

describe('a picture in numbers', () => {
  it('says where the ink is, which way it runs and where it crosses', () => {
    const s = summarizePicture(pic({ c: WATER, s: 20, p: [0, 188, 1000, 188] }, { c: GOLD, s: 20, p: [188, 0, 188, 1000] }));
    expect(s.cells).toHaveLength(64);
    const across = s.cells[8 + 6], down = s.cells[6 * 8 + 1], met = s.cells[8 + 1], bare = s.cells[63];
    expect(across.ink).toBeGreaterThan(0.1);
    expect(across.dir).toBeCloseTo(0);
    expect(across.flow).toBeCloseTo(1);
    expect(across.color).toBe(WATER);
    expect(down.dir).toBeCloseTo(Math.PI / 2);
    expect(met.crossings).toBe(1);
    expect(met.flow).toBeCloseTo(0);
    expect(met.color).not.toBe(WATER);
    expect(met.color).not.toBe(GOLD);
    expect(bare).toMatchObject({ ink: 0, color: null, crossings: 0 });
    expect(s.crossings).toBe(1);
    expect(s.ink + s.paper).toBeCloseTo(1);
    expect(s.materials.water + s.materials.gold).toBeCloseTo(1);
    expect(s.colors).toBeGreaterThan(1.9);
    expect(s.length).toBeCloseTo(1);
  });

  it('puts the pieces of a mixed line back together', () => {
    const s = summarizePicture(pic(
      { c: GOLD, s: 10, p: [100, 100, 500, 100] },
      { c: mixPaint({ gold: 1, water: 1 }).color, s: 10, p: [500, 100, 500, 500] },
    ));
    expect(s.lines).toBe(1);
    expect(s.turns[4]).toBe(1);
  });

  it('measures symmetry and crowding', () => {
    const even = summarizePicture(pic({ c: WATER, s: 20, p: [200, 100, 200, 900] }, { c: WATER, s: 20, p: [800, 100, 800, 900] }));
    const corner = summarizePicture(pic({ c: WATER, s: 20, p: [20, 20, 100, 100] }));
    expect(even.symmetryLR).toBeGreaterThan(0.95);
    expect(corner.symmetryLR).toBeLessThan(0.1);
    expect(corner.clustering).toBeGreaterThan(even.clustering);
  });

  it('finds the recipe a colour came from, also when the field lit it', () => {
    for (const m of LAB_MATERIALS) {
      expect(recipeOfColor(m.color)).toEqual({ [m.id]: 1 });
      expect(recipeOfColor(mixPaint({ [m.id]: 1 }, { q: 0.5, curvature: 0.5 }).color)).toHaveProperty(m.id);
    }
    expect(recipeOfColor(mixPaint({ water: 1, gold: 1 }).color)).toEqual({ water: 1, gold: 1 });
  });

  it('survives an empty picture and a peer\'s wild numbers', () => {
    const empty = summarizePicture(pic());
    expect(empty).toMatchObject({ ink: 0, lines: 0, colors: 0, paper: 1 });
    const wild = summarizePicture(pic({ c: WATER, s: 1e300, p: [1e300, -1e300, 5, 5, 5, 5] }));
    const numbers = [wild.ink, wild.length, wild.width, wild.spacing, wild.clustering, ...wild.turns, ...wild.cells.flatMap((c) => [c.ink, c.dir, c.flow])];
    expect(numbers.every((n) => Number.isFinite(n))).toBe(true);
  });
});
