/**
 * cindraLava — where the lava in Cindra's cracks is, for the eye and the feet.
 *
 * The cracks are not in the ground's mesh: they are noise worked out for each
 * pixel (`PlanetBodies.tsx`). The same sum is done here for a point under
 * somebody's feet, so what glows is what burns. `CINDRA_VEIN_GLSL` and
 * `veinAt` must stay the same formula, `hash` and `noise` of the shader's
 * head included.
 */
import type { Vec3 } from './earth';
import { BODY_LIFT_M } from './footing';
import { PLANETS } from './planets';
import { deckElevationAt } from './sea/deckSupport';

/** A crack runs where noise this coarse (m) crosses its middle, within this width of it. */
const VEIN_M = 46;
const VEIN_WIDTH = 0.035;
/** Whole stretches have none: other noise fades them in between these. */
const PATCH = { scale: 4, shift: 9, from: 0.45, to: 0.62 } as const;
/** From here on (0..1) a crack glows brightly enough to be seen as lava. */
const BURNS = 0.5;
/** Feet this near the bare ground are on it (m). */
const TOUCH_M = 0.05;

const float = (x: number) => x.toFixed(4);
/** `vein`, 0..1, from `vLocal` (m, the planet's frame) and its direction `n`. */
export const CINDRA_VEIN_GLSL = /* glsl */ `
    float vein = crack(vLocal / ${float(VEIN_M)}, ${float(VEIN_WIDTH)})
      * smoothstep(${float(PATCH.from)}, ${float(PATCH.to)}, noise(n * ${float(PATCH.scale)} + ${float(PATCH.shift)}));
`;

const fract = (x: number) => x - Math.floor(x);
function hash(i: number, j: number, k: number): number {
  const [x, y, z] = [fract(i * 0.1031), fract(j * 0.103), fract(k * 0.0973)];
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  return fract((x + d + y + d) * (z + d));
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number, z: number): number {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [ease(x - i), ease(y - j), ease(z - k)];
  return mix(
    mix(mix(hash(i, j, k), hash(i + 1, j, k), u), mix(hash(i, j + 1, k), hash(i + 1, j + 1, k), u), v),
    mix(mix(hash(i, j, k + 1), hash(i + 1, j, k + 1), u), mix(hash(i, j + 1, k + 1), hash(i + 1, j + 1, k + 1), u), v),
    w,
  );
}
const smooth = (low: number, high: number, x: number) => ease(Math.max(0, Math.min(1, (x - low) / (high - low))));

const { radius, globe } = PLANETS.cindra;

/** How brightly (0..1) the crack glows at the ground in the direction `n` of Cindra's frame. */
export function veinAt(n: Vec3): number {
  const { scale, shift, from, to } = PATCH;
  const patch = smooth(from, to, noise(n[0] * scale + shift, n[1] * scale + shift, n[2] * scale + shift));
  if (patch === 0) return 0;
  const r = (radius + globe.groundAt(n)) / VEIN_M;
  return patch * (1 - smooth(0, VEIN_WIDTH, Math.abs(noise(n[0] * r, n[1] * r, n[2] * r) - 0.5)));
}

/** Is the ground there lava? */
export const isCindraLava = (n: Vec3): boolean => veinAt(n) >= BURNS;

/**
 * Does somebody whose body's centre is at `c` (Cindra's frame) stand in lava?
 * A jump clears it, and so does any floor built over it.
 */
export function standsInCindraLava(c: Vec3): boolean {
  const r = Math.hypot(c[0], c[1], c[2]);
  if (!(r > 0)) return false;
  const n: Vec3 = [c[0] / r, c[1] / r, c[2] / r];
  const feet = r - BODY_LIFT_M - radius;
  return feet <= globe.groundAt(n) + TOUCH_M && isCindraLava(n)
    && deckElevationAt(n, feet, undefined, 'cindra') === -Infinity;
}
