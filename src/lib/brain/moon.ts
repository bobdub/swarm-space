/**
 * moon — the Moon as a place to stand: its own frame, ground and gravity.
 *
 * It turns once on each orbit, as the real one does, so the same face always
 * looks at the Earth and from a spot on the ground the Earth hangs still in
 * the sky. Its frame and its ground come from the shared clock and a fixed
 * seed, so every player stands on the same hills and nothing is sent.
 *
 * `MOON_GRID` is one mesh for everything: the ground is drawn with its
 * triangles (`MoonBody.tsx`) and the physics stands on the same ones.
 */
import { MOON_RADIUS, getEarthPose, quatRotate, type EarthPose, type Vec3 } from './earth';
import { BODY_LIFT_M, registerFooting, type Footing, type Frame } from './footing';

/** The Moon's own pull (m/s²): about a sixth of the Earth's. */
export const MOON_GRAVITY = 1.62;
/** How fast you walk there (m/s): any faster and a crater's rim would throw you half way round it. */
const MOON_PACE = 7;
/** Its pull holds a body this high above its ground (m). */
export const MOON_REACH_M = 260;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/**
 * World axes of the Moon's frame: y towards its north (the way its orbit turns
 * about), x away from the Earth.
 */
export function moonAxes(pose: Pick<EarthPose, 'center' | 'moon'>): { x: Vec3; y: Vec3; z: Vec3 } {
  const x = unit([pose.moon[0] - pose.center[0], pose.moon[1] - pose.center[1], pose.moon[2] - pose.center[2]]);
  // The orbit is a circle through +X tilted about it (`getMoonOffsetAt`), so this is square to it always.
  const z = unit(cross(x, NORTH));
  return { x, y: cross(z, x), z };
}
const TILT = Math.asin(0.18);
const NORTH: Vec3 = [0, Math.cos(TILT), Math.sin(TILT)];

/** The Moon's frame, Earth-local. */
export function moonFrame(pose: EarthPose = getEarthPose()): Frame {
  const { x, y, z } = moonAxes(pose);
  const spin = (v: Vec3) => quatRotate(pose.invSpinQuat, v);
  return {
    origin: spin([pose.moon[0] - pose.center[0], pose.moon[1] - pose.center[1], pose.moon[2] - pose.center[2]]),
    x: spin(x), y: spin(y), z: spin(z),
  };
}

// ── Its ground ──────────────────────────────────────────────────────

interface Crater { n: Vec3; radius: number; depth: number }

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** More small ones than large, none too small for the mesh to show. */
export const CRATERS: readonly Crater[] = (() => {
  const rnd = seeded(0x1969);
  return Array.from({ length: 95 }, () => {
    const y = rnd() * 2 - 1;
    const a = rnd() * Math.PI * 2;
    const s = Math.sqrt(1 - y * y);
    const radius = 22 + 62 * Math.pow(rnd(), 3);
    return { n: [s * Math.cos(a), y, s * Math.sin(a)] as Vec3, radius, depth: Math.min(8, radius * 0.17) };
  });
})();

/** A bowl with a raised rim that falls away outside. `x` is the distance from its middle over its radius. */
function bowl(x: number, depth: number): number {
  const rim = depth * 0.22;
  if (x < 1) return rim - (depth + rim) * (1 - x * x) * (1 - x * x);
  const t = (x - 1) / 0.9;
  return t >= 1 ? 0 : rim * (1 - t) * (1 - t);
}

/** Height (m) of the Moon's shape over MOON_RADIUS, before it is cut into triangles. */
export function moonShapeAt(n: Vec3): number {
  let h = 0.9 * Math.sin(n[0] * 5.1 + 1.3) * Math.sin(n[1] * 4.3 + 0.4) + 0.7 * Math.sin(n[2] * 7.7 + n[0] * 3.1);
  for (const c of CRATERS) {
    const d = dot(n, c.n);
    const far = (c.radius * 1.9) / MOON_RADIUS;
    if (d < Math.cos(far)) continue;
    h += bowl((Math.acos(Math.min(1, d)) * MOON_RADIUS) / c.radius, c.depth);
  }
  return h;
}

/** Cells round the Moon and from pole to pole: about 9 m each. */
export const MOON_GRID = { round: 320, rows: 160 } as const;
const heights = new Float32Array((MOON_GRID.round + 1) * (MOON_GRID.rows + 1)).fill(NaN);

/** Direction of a corner of the mesh. */
export function moonCorner(col: number, row: number): Vec3 {
  const lon = ((col % MOON_GRID.round) / MOON_GRID.round) * Math.PI * 2;
  const lat = (row / MOON_GRID.rows) * Math.PI;
  const s = row === 0 || row === MOON_GRID.rows ? 0 : Math.sin(lat);
  return [s * Math.cos(lon), Math.cos(lat), s * Math.sin(lon)];
}
/** Height (m) of a corner of the mesh. */
export function moonCornerHeight(col: number, row: number): number {
  const c = col % MOON_GRID.round;
  const i = row * (MOON_GRID.round + 1) + c;
  if (Number.isNaN(heights[i])) heights[i] = moonShapeAt(moonCorner(c, row));
  return heights[i];
}
const cornerAt = (col: number, row: number): Vec3 => {
  const r = MOON_RADIUS + moonCornerHeight(col, row);
  const n = moonCorner(col, row);
  return [n[0] * r, n[1] * r, n[2] * r];
};

/** Height (m) of the drawn ground over MOON_RADIUS, in the direction `n` of the Moon's frame. */
export function moonGroundAt(n: Vec3): number {
  const { round, rows } = MOON_GRID;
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
  if (Math.abs(along) < 1e-9) return moonCornerHeight(col, row);
  return dot(face, a) / along - MOON_RADIUS;
}

// ── Standing on it ──────────────────────────────────────────────────

export const moonFooting: Footing = {
  id: 'moon',
  gravity: MOON_GRAVITY,
  pace: MOON_PACE,
  frame: moonFrame,
  drawn: moonFrame,
  holds: (p, pose) => {
    const { origin } = moonFrame(pose);
    return Math.hypot(p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]) < MOON_RADIUS + MOON_REACH_M;
  },
  up: unit,
  clearance: (c) => Math.hypot(c[0], c[1], c[2]) - BODY_LIFT_M - MOON_RADIUS - moonGroundAt(unit(c)),
};
registerFooting(moonFooting);
