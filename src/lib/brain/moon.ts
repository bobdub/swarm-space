/**
 * moon — the Moon as a place to stand: its own frame, ground and gravity.
 *
 * It turns once on each orbit, as the real one does, so the same face always
 * looks at the Earth and from a spot on the ground the Earth hangs still in
 * the sky. Its frame and its ground come from the shared clock and a fixed
 * seed, so every player stands on the same hills and nothing is sent.
 *
 * `MOON_GLOBE` is one mesh for everything (`globe.ts`): the ground is drawn with
 * its triangles (`MoonBody.tsx`) and the physics stands on the same ones.
 */
import { MOON_RADIUS, getEarthPose, quatRotate, type EarthPose, type Vec3 } from './earth';
import { registerFooting, type Frame } from './footing';
import { globeFooting, makeGlobe, seeded } from './globe';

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

/** Its ground, in cells of about 9 m: drawn with these triangles, and stood on. */
export const MOON_GLOBE = makeGlobe(MOON_RADIUS, 320, moonShapeAt);
/** Height (m) of the drawn ground over MOON_RADIUS, in the direction `n` of the Moon's frame. */
export const moonGroundAt = MOON_GLOBE.groundAt;

// ── Standing on it ──────────────────────────────────────────────────

export const moonFooting = globeFooting({
  id: 'moon', globe: MOON_GLOBE, gravity: MOON_GRAVITY, pace: MOON_PACE, reach: MOON_REACH_M, frame: moonFrame,
});
registerFooting(moonFooting);
