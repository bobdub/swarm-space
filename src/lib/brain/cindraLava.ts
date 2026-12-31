/**
 * cindraLava — where the lava in Cindra's cracks is, for the eye and the feet.
 *
 * The cracks are not in the ground's mesh: they are noise worked out for each
 * pixel (`PlanetBodies.tsx`). The same sum is done here for a point under
 * somebody's feet, so what glows is what burns. Its noise is the one the
 * planets' ground is made with: whole numbers up to the last step, so no
 * graphics card can round a crack to another place. `CINDRA_VEIN_GLSL` must
 * stay the same formula as `veinAt` here and `noise` in `planets.ts`.
 *
 * A crack runs where the natural ground has it: digging or raising land there
 * (`lib/world/terraform.ts`) neither moves it nor covers it.
 */
import type { Vec3 } from './earth';
import { BODY_LIFT_M } from './footing';
import { PLANETS, noise, smooth } from './planets';
import { deckElevationAt } from './sea/deckSupport';

/** A crack runs where noise this coarse (m) crosses its middle, within this width of it. */
const VEIN_M = 46;
const VEIN_WIDTH = 0.035;
/** Whole stretches have none: other noise fades them in between these. */
const PATCH = { scale: 4, from: 0.45, to: 0.62 } as const;
const CRACK_SEED = 0x1a7a;
const PATCH_SEED = 0x5e11;
/** From here on (0..1) a crack glows brightly enough to be seen as lava. */
const BURNS = 0.5;
/** Feet this near the bare ground are on it (m). */
const TOUCH_M = 0.05;

const float = (x: number) => x.toFixed(4);
/** `veinNoise` and `cindraVein`: 0..1 from a point (m, the planet's frame) and its direction. */
export const CINDRA_VEIN_GLSL = /* glsl */ `
  float veinCorner(ivec3 c, uint seed) {
    uvec3 p = uvec3(c) * uvec3(0x27d4eb2du, 0x165667b1u, 0x9e3779b1u);
    uint h = p.x ^ p.y ^ p.z ^ seed;
    h = (h ^ (h >> 15u)) * 0x85ebca6bu;
    h = (h ^ (h >> 13u)) * 0xc2b2ae35u;
    return float(h ^ (h >> 16u)) / 4294967296.0;
  }
  float veinNoise(vec3 x, uint seed) {
    vec3 f = fract(x); ivec3 i = ivec3(floor(x));
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(veinCorner(i, seed), veinCorner(i + ivec3(1,0,0), seed), u.x),
          mix(veinCorner(i + ivec3(0,1,0), seed), veinCorner(i + ivec3(1,1,0), seed), u.x), u.y),
      mix(mix(veinCorner(i + ivec3(0,0,1), seed), veinCorner(i + ivec3(1,0,1), seed), u.x),
          mix(veinCorner(i + ivec3(0,1,1), seed), veinCorner(i + ivec3(1,1,1), seed), u.x), u.y), u.z);
  }
  float cindraVein(vec3 at, vec3 n) {
    float patchy = smoothstep(${float(PATCH.from)}, ${float(PATCH.to)}, veinNoise(n * ${float(PATCH.scale)}, ${PATCH_SEED}u));
    return patchy * (1.0 - smoothstep(0.0, ${float(VEIN_WIDTH)}, abs(veinNoise(at / ${float(VEIN_M)}, ${CRACK_SEED}u) - 0.5)));
  }
`;

const crackAt = noise(CRACK_SEED);
const patchAt = noise(PATCH_SEED);
const { radius, globe } = PLANETS.cindra;

/** How brightly (0..1) the crack glows at the ground in the direction `n` of Cindra's frame. */
export function veinAt(n: Vec3): number {
  const patch = smooth(PATCH.from, PATCH.to, patchAt(n, PATCH.scale));
  if (patch === 0) return 0;
  return patch * (1 - smooth(0, VEIN_WIDTH, Math.abs(crackAt(n, (radius + globe.naturalAt(n)) / VEIN_M) - 0.5)));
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
