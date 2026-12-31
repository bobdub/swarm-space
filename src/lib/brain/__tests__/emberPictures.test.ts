import { describe, expect, it } from 'vitest';
import { EMBER_HOUSES, stairOpensAt, wallSpan, type EmberHouse, type FurnitureKind } from '../emberIsle/emberHouses';
import { EMBER_PAINTINGS, PAINTING_SHEETS } from '../emberIsle/emberPaintings';
import { CHIMNEY_M, EMBER_PICTURES, FRAME_M, pictureSize, pictureSpot, type Hook } from '../emberIsle/emberPictures';

/** Half its width along its wall, its depth out from it, and its height: what stands or hangs against a wall. */
const STANDS: Partial<Record<FurnitureKind, [number, number, number]>> = {
  shelf: [0.5, 0.35, 1.95], fireplace: [1, 0.8, 1.53], stove: [0.52, 0.8, 3], bed: [0.7, 2.1, 0.95], bales: [0.75, 1.2, 1.3], barrel: [0.36, 0.75, 1], hide: [0.6, 0.1, 1.65],
  bow: [0.6, 0.2, 2.1], recipe: [0.36, 0.05, 2.1], notes: [0.36, 0.05, 2.1], hat: [0.28, 0.45, 2.1], basket: [0.3, 0.6, 0.4], counter: [0.5, 0.7, 1.1], spellbook: [0.3, 0.4, 1.3],
};
const houseOf = (hook: Hook): EmberHouse => EMBER_HOUSES.find((h) => h.id === hook.house)!;
interface Span { a0: number; a1: number; y0: number; y1: number }
const meet = (p: Span, q: Span) => p.a0 < q.a1 - 1e-6 && q.a0 < p.a1 - 1e-6 && p.y0 < q.y1 - 1e-6 && q.y0 < p.y1 - 1e-6;
/** The room a picture takes on its wall, its frame included. */
const span = (hook: Hook): Span => {
  const { width, height } = pictureSize(hook), w = width / 2 + FRAME_M, t = height / 2 + FRAME_M;
  return { a0: hook.at - w, a1: hook.at + w, y0: hook.y - t, y1: hook.y + t };
};

describe("the pictures in the houses of Ember's Brew", () => {
  it('hangs every painting once, in every house', () => {
    expect(EMBER_PICTURES.map((p) => p.work).sort()).toEqual(Object.keys(EMBER_PAINTINGS).sort());
    expect([...new Set(EMBER_PICTURES.map((p) => p.house))].sort()).toEqual(EMBER_HOUSES.map((h) => h.id).sort());
  });

  it('hangs each on its wall, clear of windows, doors, furniture and the other pictures', () => {
    for (const hook of EMBER_PICTURES) {
      const h = houseOf(hook), p = span(hook), s = wallSpan(h, hook.side), level = hook.level ?? 0;
      const half = s.along === 'x' ? s.length / 2 - h.wallT : s.length / 2;
      expect(level, hook.work).toBeLessThan(h.floors);
      expect(Math.max(-p.a0, p.a1), hook.work).toBeLessThan(half);
      expect(p.y0, hook.work).toBeGreaterThan(0.75);
      // A side wall of the top floor goes on up into the gable, open to the roof.
      const gable = s.along === 'z' && level === h.floors - 1 ? h.roofM * (1 - Math.max(-p.a0, p.a1) / h.halfD) : 0;
      expect(p.y1, hook.work).toBeLessThan(h.storeyM + gable - 0.16);
      const met: string[] = [];
      for (const o of h.openings) if (o.side === hook.side && o.level === level && meet(p, { a0: o.at - o.half - 0.09, a1: o.at + o.half + 0.09, y0: o.sill - 0.09, y1: o.top + 0.09 })) met.push('opening');
      const wallAt = hook.side === 'front' || hook.side === 'right' ? s.from : s.to;
      for (const f of h.furniture) {
        const size = STANDS[f.kind];
        if (!size || (f.level ?? 0) !== level) continue;
        const half = f.length ? f.length / 2 + 0.03 : size[0];
        const [along, out] = s.along === 'x' ? [f.x, Math.abs(f.z - wallAt)] : [f.z, Math.abs(f.x - wallAt)];
        const flat = (f.turn ?? 0) % 2 === (s.along === 'x' ? 0 : 1);
        const [w, d] = flat ? [half, size[1] / 2] : [size[1] / 2, half];
        // What stands out in the room hides nothing.
        if (out - d < 0.3 && meet(p, { a0: along - w, a1: along + w, y0: 0, y1: size[2] })) met.push(f.kind);
      }
      for (const q of h.partitions) {
        const [a0, a1, near] = s.along === 'x' ? [q.x0, q.x1, Math.min(Math.abs(q.z0 - wallAt), Math.abs(q.z1 - wallAt))] : [q.z0, q.z1, Math.min(Math.abs(q.x0 - wallAt), Math.abs(q.x1 - wallAt))];
        if (near < 0.3 && meet(p, { a0, a1, y0: 0, y1: h.storeyM })) met.push('partition');
      }
      // The stairs run along the back wall: up through this floor, and open over the last.
      if (hook.side === 'back') for (const q of h.stairs) {
        if (q.level === level && p.a0 < q.x + q.run && q.x < p.a1) met.push('stairs');
        if (q.level === level - 1 && p.a0 < q.x + q.run && stairOpensAt(h, q) < p.a1) met.push('stairwell');
      }
      for (const other of EMBER_PICTURES) if (other !== hook && other.house === hook.house && other.side === hook.side && (other.level ?? 0) === level && meet(p, span(other))) met.push(other.work);
      expect(met, hook.work).toEqual([]);
    }
  });

  it('hangs those over a hearth on its chimney', () => {
    const over = EMBER_PICTURES.filter((p) => p.hearth);
    expect(over.length).toBeGreaterThan(3);
    for (const hook of over) {
      const h = houseOf(hook), spot = pictureSpot(h, hook);
      const hearth = h.furniture.find((f) => f.kind === 'fireplace' && f.z === hook.at && Math.sign(f.x) === Math.sign(spot.x))!;
      expect(Math.abs(spot.x), hook.work).toBeCloseTo(Math.abs(hearth.x) - CHIMNEY_M, 5);
    }
  });

  it('keeps each painting inside its sheet, apart from the others, and names its page', () => {
    for (const { house, work } of EMBER_PICTURES) {
      const { rect: [x, y, w, t], page, title } = EMBER_PAINTINGS[work], [sw, sh] = PAINTING_SHEETS[house];
      expect(x + w <= sw && y + t <= sh, work).toBe(true);
      expect(title.length).toBeGreaterThan(1);
      expect(page).toMatch(/^\d+-[a-z0-9%-]+$/);
      for (const p of EMBER_PICTURES) if (p.house === house && p.work !== work) {
        const [a, b, c, d] = EMBER_PAINTINGS[p.work].rect;
        expect(x + w <= a || a + c <= x || y + t <= b || b + d <= y, `${work} and ${p.work}`).toBe(true);
      }
    }
  });
});
