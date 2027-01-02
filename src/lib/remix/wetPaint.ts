/**
 * wetPaint — what happens to the brush when it crosses paint on the paper.
 *
 * Where the brush meets another material it takes up as much of it as it
 * carries, and the two mix (`pigmentMixer`). Past the crossing the brush
 * wipes itself clean, so the mix fades back into the brush's own material.
 * The line underneath stays as it was.
 *
 * A stroke stays one line: `mixes` only says from which point on it has
 * another colour. Lengths are canvas pixels. Used by the player's canvas and
 * by Infinity, so both paint by the same rules.
 */
import type { DrawnStroke } from '@/lib/world/labPicture';
import type { LabMaterialId } from './labMaterials';
import { CALM, mixPaint, recipeKey, toRecipe, type FieldReading, type PaintShares } from './pigmentMixer';

export interface PaintMix { from: number; color: string; recipe: PaintShares }
export interface PaintStroke extends DrawnStroke {
  material: LabMaterialId;
  mixes: PaintMix[];
}

/** How far apart the brush is checked against the paper. */
const STEP = 2;
/** Side of one remembered square of paper. */
const CELL = 2;
/** The mix fades to a third over about this much line. */
const WIPE = 30;
const ROW = 65_536;

export const lineWidth = (pressure: number): number => Math.max(1.5, pressure * 6);

/** What is painted where. */
export class WetPaper {
  private readonly cells = new Map<number, PaintShares>();

  private static key(x: number, y: number): number {
    return (Math.floor(y / CELL) + ROW / 2) * ROW + Math.floor(x / CELL) + ROW / 2;
  }

  at(x: number, y: number): PaintShares | undefined {
    return this.cells.get(WetPaper.key(x, y));
  }

  /** Remember a finished stroke. */
  add(stroke: PaintStroke): void {
    const { points, mixes } = stroke;
    if (points.length < 2) return;
    // As wide as the line, and a little more for the brush that will cross it.
    const r = lineWidth(points[points.length - 1].pressure) / 2 + 1;
    let paint: PaintShares = { [stroke.material]: 1 };
    let next = 0;
    for (let i = 0; i < points.length - 1; i++) {
      while (next < mixes.length && mixes[next].from <= i) paint = mixes[next++].recipe;
      const a = points[i], b = points[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP));
      for (let k = 0; k <= n; k++) {
        const x = a.x + ((b.x - a.x) * k) / n, y = a.y + ((b.y - a.y) * k) / n;
        for (let dx = -r; dx <= r; dx += CELL) for (let dy = -r; dy <= r; dy += CELL) {
          if (dx * dx + dy * dy <= r * r) this.cells.set(WetPaper.key(x + dx, y + dy), paint);
        }
      }
    }
  }

  clear(): void { this.cells.clear(); }
}

/** One stroke being drawn. */
export class Brush {
  readonly stroke: PaintStroke;
  private load: PaintShares;
  private key: string;

  constructor(
    private readonly paper: WetPaper,
    private readonly material: LabMaterialId,
    start: { x: number; y: number; pressure: number },
    private readonly field: FieldReading = CALM,
  ) {
    this.load = { [material]: 1 };
    this.key = recipeKey(this.load);
    this.stroke = { material, color: mixPaint(this.load, field).color, points: [start], mixes: [] };
    this.touch(start.x, start.y, 0);
  }

  moveTo(p: { x: number; y: number; pressure: number }): void {
    const { points } = this.stroke;
    const a = points[points.length - 1];
    const d = Math.hypot(p.x - a.x, p.y - a.y);
    const n = Math.max(1, Math.ceil(d / STEP));
    for (let k = 1; k <= n; k++) {
      const x = a.x + ((p.x - a.x) * k) / n, y = a.y + ((p.y - a.y) * k) / n;
      // A new colour starts at a point of its own, unless this move ends there.
      this.touch(x, y, d / n, k < n ? { x, y, pressure: p.pressure } : undefined);
    }
    points.push(p);
  }

  /** Take up or wipe off paint at one place, and note a change of colour. */
  private touch(x: number, y: number, travelled: number, at?: { x: number; y: number; pressure: number }): void {
    const under = this.paper.at(x, y);
    const own: PaintShares = { [this.material]: 1 };
    if (under) this.load = blend(own, normal(under), 0.5);
    else if (travelled > 0) this.load = blend(this.load, own, 1 - Math.exp(-travelled / WIPE));
    const recipe = toRecipe(this.load);
    const key = recipeKey(recipe);
    if (key === this.key) return;
    this.key = key;
    const { points, mixes } = this.stroke;
    if (at) points.push(at);
    // At the end of a move that point is still to be added; where the stroke starts it is there.
    const from = at || travelled === 0 ? points.length - 1 : points.length;
    const mix = { from, color: mixPaint(recipe, this.field).color, recipe };
    if (mixes.length && mixes[mixes.length - 1].from === from) mixes[mixes.length - 1] = mix;
    else mixes.push(mix);
  }
}

function normal(shares: PaintShares): PaintShares {
  let total = 0;
  for (const v of Object.values(shares)) total += v;
  return Object.fromEntries(Object.entries(shares).map(([id, v]) => [id, v / total]));
}

/** `a` and `b` are shares that add up to one; `t` is how much of `b`. */
function blend(a: PaintShares, b: PaintShares, t: number): PaintShares {
  const out: PaintShares = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<LabMaterialId>) {
    const v = (a[id] ?? 0) * (1 - t) + (b[id] ?? 0) * t;
    if (v > 1e-3) out[id] = v;
  }
  return out;
}

export interface PaintedMix { key: string; recipe: PaintShares; color: string; length: number }

/** The mixed colours on the paper, the longest painted first. Pure materials are left out. */
export function mixesOn(strokes: PaintStroke[]): PaintedMix[] {
  const found = new Map<string, PaintedMix>();
  for (const s of strokes) s.mixes.forEach((m, i) => {
    if (Object.keys(m.recipe).length < 2) return;
    const end = s.mixes[i + 1]?.from ?? s.points.length - 1;
    let length = 0;
    for (let k = m.from; k < end; k++) length += Math.hypot(s.points[k + 1].x - s.points[k].x, s.points[k + 1].y - s.points[k].y);
    if (!(length > 0)) return;
    const key = recipeKey(m.recipe);
    const known = found.get(key);
    if (known) known.length += length;
    else found.set(key, { key, recipe: m.recipe, color: m.color, length });
  });
  return [...found.values()].sort((a, b) => b.length - a.length);
}
