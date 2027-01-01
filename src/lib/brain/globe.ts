/**
 * globe — the ground of a small round world as one mesh for everything: it is
 * drawn with its triangles (`globeGeometry.ts`) and the physics stands on the
 * very same ones. The Moon and the planets are made of it. Directions are
 * those of the world's own frame, so its ground turns with it.
 *
 * Land that settlers reshaped (`lib/world/terraform.ts`) is laid over it a cell
 * at a time: a cell with reshaped ground in it is cut finer (`FINE`), and those
 * finer triangles are what is drawn and stood on there. `naturalAt` is the
 * ground as it was made, for what must never move with somebody's digging.
 */
import type { EarthPose, Vec3 } from './earth';
import { BODY_LIFT_M, type Footing, type Frame } from './footing';
import { confineToDecks, deckCameraReach, deckCloseUp, deckElevationAt } from './sea/deckSupport';
import type { LandWorldId } from './worldGround';

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** The same run of numbers (0..1) for a seed on every device. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Globe {
  /** Mean radius (m): heights are over it. */
  radius: number;
  /** Cells round it, and from pole to pole. */
  round: number;
  rows: number;
  /** Direction and height (m) of a corner of the mesh. */
  corner(col: number, row: number): Vec3;
  cornerHeight(col: number, row: number): number;
  /** Height (m) of the drawn ground in the direction `n`. */
  groundAt(n: Vec3): number;
  /** Height (m) there before anybody reshaped it. */
  naturalAt(n: Vec3): number;
  /** The cells that ground between these directions, a few metres apart, lies in. Not for ground at the poles. */
  cellsOver(ns: readonly Vec3[]): number[];
  /** Lay reshaped ground over these cells, or with null give them back as they were. `shape` gives the height for a direction and its natural height. */
  reshape(cells: Iterable<number>, shape: ((n: Vec3, natural: number) => number) | null): void;
  /** The cells reshaped ground lies in. */
  reshaped(): Iterable<number>;
  /** The fine corners of one half (0 or 1) of a reshaped cell: `natural` on the plain triangle, `drawn` where it is now. */
  fineHalf(cell: number, half: 0 | 1): { natural: Vec3[]; drawn: Vec3[] };
}

/** A reshaped cell's triangles are cut into this many along each side, so that none is longer than `FINE_REACH_M`. */
export const FINE = 36;
/** The longest side of a fine triangle on the ground (m), on the world with the widest cells. */
export const FINE_REACH_M = 0.45;
/** Place of the fine corner `i` steps from the first corner and `j` across, in the list of a half's corners. */
export const fineAt = (i: number, j: number): number => (i * (i + 1)) / 2 + j;

let version = 0;
const watchers = new Set<() => void>();
/** Goes up whenever any world's ground was reshaped: for what remembers a height. */
export const groundVersion = (): number => version;
export function onGroundReshaped(fn: () => void): () => void {
  watchers.add(fn);
  return () => { watchers.delete(fn); };
}

/** A globe of `round` by `round / 2` cells whose corners stand at `shape`'s height. */
export function makeGlobe(radius: number, round: number, shape: (n: Vec3) => number): Globe {
  const rows = round / 2;
  const heights = new Float32Array(round * (rows + 1)).fill(NaN);

  const corner = (col: number, row: number): Vec3 => {
    const lon = ((col % round) / round) * Math.PI * 2;
    const lat = (row / rows) * Math.PI;
    const s = row === 0 || row === rows ? 0 : Math.sin(lat);
    return [s * Math.cos(lon), Math.cos(lat), s * Math.sin(lon)];
  };
  const cornerHeight = (col: number, row: number): number => {
    const i = row * round + (col % round);
    if (Number.isNaN(heights[i])) heights[i] = shape(corner(col, row));
    return heights[i];
  };
  const cornerAt = (col: number, row: number): Vec3 => {
    const r = radius + cornerHeight(col, row);
    const n = corner(col, row);
    return [n[0] * r, n[1] * r, n[2] * r];
  };

  /** The cell `n` lies in, and the corners of the half of it: nearest the pole, the third one, and the one opposite. */
  const halfAt = (n: Vec3) => {
    const u = (((Math.atan2(n[2], n[0]) / (Math.PI * 2)) % 1) + 1) % 1 * round;
    const v = (Math.acos(Math.max(-1, Math.min(1, n[1]))) / Math.PI) * rows;
    const col = Math.min(round - 1, Math.floor(u));
    const row = Math.min(rows - 1, Math.floor(v));
    // Each cell is cut from its corner nearest the pole and lon 0 to the one opposite.
    // At the poles one of the two halves has no width.
    const lower = row === 0 || (row < rows - 1 && v - row > u - col);
    return { col, row, lower };
  };
  const cornersOf = (col: number, row: number, lower: boolean): [Vec3, Vec3, Vec3] =>
    [cornerAt(col, row), lower ? cornerAt(col, row + 1) : cornerAt(col + 1, row), cornerAt(col + 1, row + 1)];
  /** How far out (m) the plane through three points is in the direction `n`, or null when it lies along it. */
  const outTo = (a: Vec3, b: Vec3, c: Vec3, n: Vec3): number | null => {
    const face = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
    const along = dot(face, n);
    return Math.abs(along) < 1e-9 ? null : dot(face, a) / along;
  };
  const naturalAt = (n: Vec3): number => {
    const { col, row, lower } = halfAt(n);
    const out = outTo(...cornersOf(col, row, lower), n);
    return out === null ? cornerHeight(col, row) : out - radius;
  };

  // ── Reshaped ground ──
  /** By cell: the fine corners of its two halves, worked out when first asked for. */
  const fine = new Map<number, { shape: (n: Vec3, natural: number) => number; halves: [Fine | null, Fine | null] }>();
  type Fine = { natural: Vec3[]; drawn: Vec3[] };
  const fineHalf = (cell: number, half: 0 | 1): Fine => {
    const f = fine.get(cell)!;
    return f.halves[half] ??= (() => {
      const [a, b, d] = cornersOf(cell % round, Math.floor(cell / round), half === 0);
      const natural: Vec3[] = [];
      const drawn: Vec3[] = [];
      for (let i = 0; i <= FINE; i++) {
        for (let j = 0; j <= i; j++) {
          const p = [0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * (i - j) + (d[k] - a[k]) * j) / FINE) as Vec3;
          const r = Math.hypot(p[0], p[1], p[2]);
          const n: Vec3 = [p[0] / r, p[1] / r, p[2] / r];
          const to = radius + f.shape(n, r - radius);
          natural.push(p);
          drawn.push([n[0] * to, n[1] * to, n[2] * to]);
        }
      }
      return { natural, drawn };
    })();
  };
  const groundAt = (n: Vec3): number => {
    if (fine.size === 0) return naturalAt(n);
    const { col, row, lower } = halfAt(n);
    const cell = row * round + col;
    if (!fine.has(cell)) return naturalAt(n);
    // Where `n` meets the plain triangle says which fine one it goes through.
    const [a, b, d] = cornersOf(col, row, lower);
    const out = outTo(a, b, d, n);
    if (out === null) return cornerHeight(col, row);
    const e: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const f: Vec3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const p: Vec3 = [n[0] * out - a[0], n[1] * out - a[1], n[2] * out - a[2]];
    const [ee, ef, ff, pe, pf] = [dot(e, e), dot(e, f), dot(f, f), dot(p, e), dot(p, f)];
    const det = ee * ff - ef * ef;
    const s = ((ff * pe - ef * pf) / det) * FINE;
    const t = Math.max(0, ((ee * pf - ef * pe) / det) * FINE);
    const i = Math.max(0, Math.min(FINE - 1, Math.floor(s + t)));
    const j = Math.max(0, Math.min(i, Math.floor(t)));
    const { drawn } = fineHalf(cell, lower ? 0 : 1);
    const first = drawn[fineAt(i, j)];
    const last = drawn[fineAt(i + 1, j + 1)];
    // Of the two that share this slanted edge: the one towards the third corner, or the next across.
    const beside = s + t - i >= t - j || j === i ? drawn[fineAt(i + 1, j)] : drawn[fineAt(i, j + 1)];
    const to = outTo(first, beside, last, n);
    return to === null ? Math.hypot(first[0], first[1], first[2]) - radius : to - radius;
  };
  const cellsOver = (ns: readonly Vec3[]): number[] => {
    const at = ns.map((n) => ({ u: (Math.atan2(n[2], n[0]) / (Math.PI * 2)) * round, v: (Math.acos(Math.max(-1, Math.min(1, n[1]))) / Math.PI) * rows }));
    // All measured round from the first, so that ground across lon 0 is still one piece.
    const us = at.map(({ u }) => at[0].u + ((((u - at[0].u + round / 2) % round) + round) % round) - round / 2);
    const vs = at.map(({ v }) => v);
    const cells: number[] = [];
    // A little more, for sides that bow out between the corners.
    const edge = 0.05;
    for (let row = Math.max(0, Math.floor(Math.min(...vs) - edge)); row <= Math.min(rows - 1, Math.floor(Math.max(...vs) + edge)); row++) {
      for (let col = Math.floor(Math.min(...us) - edge); col <= Math.floor(Math.max(...us) + edge); col++) cells.push(row * round + (((col % round) + round) % round));
    }
    return cells;
  };
  const reshape: Globe['reshape'] = (cells, shape) => {
    for (const cell of cells) {
      if (shape) fine.set(cell, { shape, halves: [null, null] });
      else fine.delete(cell);
    }
    version += 1;
    for (const fn of watchers) fn();
  };
  return { radius, round, rows, corner, cornerHeight, groundAt, naturalAt, cellsOver, reshape, reshaped: () => fine.keys(), fineHalf };
}

/**
 * Standing on one: up is away from its middle, and its pull reaches `reach` m
 * over its ground. Floors and walls players built there hold you as well.
 */
export function globeFooting(o: {
  id: Exclude<LandWorldId, 'earth'>; globe: Globe; gravity: number; pace: number; reach: number;
  frame(pose?: EarthPose): Frame; pull?(c: Vec3): number;
  /** Bare ground that falls more steeply than this (m down for each m along) is a cliff: run over it and you fall. */
  cliff?: number;
}): Footing {
  const { radius, groundAt } = o.globe;
  /** The way out to a body's centre, and how high its feet are over `radius`. */
  const stance = (c: Vec3) => ({ n: unit(c), feet: Math.hypot(c[0], c[1], c[2]) - BODY_LIFT_M - radius });
  return {
    id: o.id,
    world: true,
    gravity: o.gravity,
    pull: o.pull,
    pace: o.pace,
    frame: o.frame,
    drawn: o.frame,
    holds: (p, pose) => {
      const { origin } = o.frame(pose);
      return Math.hypot(p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]) < radius + o.reach;
    },
    up: unit,
    clearance: (c) => {
      const { n, feet } = stance(c);
      return feet - Math.max(groundAt(n), deckElevationAt(n, feet, undefined, o.id));
    },
    cliff: (from, to) => {
      if (!o.cliff) return false;
      const a = stance(from);
      const b = stance(to);
      const drop = groundAt(a.n) - groundAt(b.n);
      const along = Math.hypot(a.n[0] - b.n[0], a.n[1] - b.n[1], a.n[2] - b.n[2]) * radius;
      return drop > along * o.cliff && [a, b].every(({ n, feet }) => deckElevationAt(n, feet, undefined, o.id) === -Infinity);
    },
    confine: (c, girth) => {
      const { n, feet } = stance(c);
      const fixed = confineToDecks(n, feet, girth, o.id);
      const r = Math.hypot(c[0], c[1], c[2]);
      return fixed && [fixed[0] * r, fixed[1] * r, fixed[2] * r];
    },
    reach: (from, to) => deckCameraReach(unit(from), unit(to), stance(from).feet, o.id),
    closeUp: (from, back, held) => deckCloseUp(unit(from), unit(back), stance(from).feet, held, o.id),
  };
}
