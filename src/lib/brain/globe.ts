/**
 * globe — the ground of a small round world as one mesh for everything: it is
 * drawn with its triangles (`globeGeometry.ts`) and the physics stands on the
 * very same ones. The Moon and the planets are made of it. Directions are
 * those of the world's own frame, so its ground turns with it.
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

  const groundAt = (n: Vec3): number => {
    const u = (((Math.atan2(n[2], n[0]) / (Math.PI * 2)) % 1) + 1) % 1 * round;
    const v = (Math.acos(Math.max(-1, Math.min(1, n[1]))) / Math.PI) * rows;
    const col = Math.min(round - 1, Math.floor(u));
    const row = Math.min(rows - 1, Math.floor(v));
    // Each cell is cut from its corner nearest the pole and lon 0 to the one opposite.
    // At the poles one of the two halves has no width.
    const a = cornerAt(col, row);
    const d = cornerAt(col + 1, row + 1);
    const lower = row === 0 || (row < rows - 1 && v - row > u - col);
    const third = lower ? cornerAt(col, row + 1) : cornerAt(col + 1, row);
    const p: Vec3 = [third[0] - a[0], third[1] - a[1], third[2] - a[2]];
    const q: Vec3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const face = cross(p, q);
    const along = dot(face, n);
    if (Math.abs(along) < 1e-9) return cornerHeight(col, row);
    return dot(face, a) / along - radius;
  };
  return { radius, round, rows, corner, cornerHeight, groundAt };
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
