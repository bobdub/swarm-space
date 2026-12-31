/**
 * waterOptics — what happens to light once it is inside the water.
 *
 * Light that the surface does not reflect (Fresnel, `waterReflection.ts`)
 * goes in. On its way down to whatever lies there, and back up to the eye,
 * each wavelength is absorbed by the liquid's own molecules and scattered
 * by them (Beer–Lambert). Nothing here is a painted colour: water is blue
 * because H₂O takes red within a few metres and scatters blue the most.
 *
 * So the surface itself carries no colour and no shadow. A shadow is
 * missing direct light, and it is missed where the light would have landed:
 * on the seabed or a body in the water, reached along the refracted ray.
 *
 * The numbers come from the medium's catalog entry (`cosmoChemistry.ts`),
 * so another liquid is another entry. Pure: no three.js, no clock. The
 * three.js side is `components/brain/sea/underwaterBinding.ts`.
 */
import { EMBER_LEVEL_GLSL } from '../emberIsle/emberWater';
import { COSMO_COMPOUNDS, type OpticalProperties } from '../cosmoChemistry';

export type Rgb = [number, number, number];

/** Water's optics, with the refractive index of the salted sea (n ≈ 1.34). */
export const SEA_OPTICS: OpticalProperties = { ...COSMO_COMPOUNDS.water.optics!, ior: 1.34 };

/** Light lost per metre (1/m): absorbed, or scattered back out of the way (half of all scattering). */
export function attenuation(o: OpticalProperties = SEA_OPTICS): Rgb {
  return [0, 1, 2].map((i) => o.absorption[i] + 0.5 * o.scattering[i]) as Rgb;
}

/** Share of the light entering endlessly deep liquid that it sends back up: its own colour. */
export function deepReflectance(o: OpticalProperties = SEA_OPTICS): Rgb {
  const k = attenuation(o);
  return [0, 1, 2].map((i) => (0.33 * 0.5 * o.scattering[i]) / k[i]) as Rgb;
}

/** Depth (m) at which 1/e of each wavelength is left. */
export function attenuationDepth(o: OpticalProperties = SEA_OPTICS): Rgb {
  return attenuation(o).map((k) => 1 / k) as Rgb;
}

/** Share of each wavelength left after `metres` of liquid. */
export function transmittance(metres: number, o: OpticalProperties = SEA_OPTICS): Rgb {
  return attenuation(o).map((k) => Math.exp(-k * Math.max(0, metres))) as Rgb;
}

/** Length (m) of a ray through `depth` metres of liquid, entering at cosine `cosAir` (Snell). */
export function refractedPath(depth: number, cosAir: number, ior = SEA_OPTICS.ior): number {
  return depth / Math.sqrt(1 - (1 - cosAir * cosAir) / (ior * ior));
}

/** How many dug holes the water keeps out of. */
export const MAX_DRY_PITS = 4;

const vec3 = (v: readonly number[]) => `vec3(${v.map((x) => x.toFixed(6)).join(', ')})`;

/**
 * Positions are world metres relative to the planet's centre.
 * `uwDepth(p)`: metres of water over `p` (negative above it): the pond's
 * water inside the pond, the lake's and rivers' on Ember's Brew, the sea's everywhere else, and none down a dug
 * hole (`uUwPits`: world direction and radius of the holes nearest by).
 * `uwPath(depth, cosAir)`: length of the refracted ray.
 * `uwToSurface(up, toLight, depth)`: from a point `depth` under the sea to
 * where the light reaching it came through the surface.
 * `uwLeft(metres)`: light left after that much water.
 * `uwSeen(light, entering, p, eye, depth)`: linear light leaving `p` as it
 * reaches the eye, with what the water scatters into the ray out of the
 * light `entering` it from above.
 */
export const WATER_OPTICS_GLSL = /* glsl */ `
uniform vec3 uUwCenter;
uniform float uUwLevel;  // radius of the sea surface at the viewer
uniform vec3 uUwPond;     // direction of the pond's centre
uniform vec2 uUwPondSize; // radius of its water surface, and of its rim (m)
uniform highp sampler2D uUwIsle; // level of Ember's Brew's own water (m over the mean sea)
uniform mat3 uUwIsleFrame; // its right, north and up
uniform float uUwRadius;  // of the mean sea
uniform vec4 uUwPits[${MAX_DRY_PITS}];  // dug holes: direction and radius (m)
const vec3 UW_K = ${vec3(attenuation())};
const vec3 UW_DEEP = ${vec3(deepReflectance())};
const float UW_ETA2 = ${(1 / SEA_OPTICS.ior ** 2).toFixed(6)};
${EMBER_LEVEL_GLSL}
float uwDepth(vec3 p) {
  float r = length(p);
  for (int i = 0; i < ${MAX_DRY_PITS}; i++) {
    vec4 pit = uUwPits[i];
    float along = dot(p, pit.xyz);
    if (pit.w > 0.0 && along > 0.0 && distance(p, pit.xyz * along) < pit.w) return -1.0;
  }
  if (distance(p, uUwPond * r) < uUwPondSize.y) return uUwPondSize.x - r;
  return max(uUwLevel, uUwRadius + emberLevel((p / r) * uUwIsleFrame, uUwIsle)) - r;
}
float uwPath(float depth, float cosAir) {
  return depth / sqrt(1.0 - (1.0 - cosAir * cosAir) * UW_ETA2);
}
vec3 uwToSurface(vec3 up, vec3 toLight, float depth) {
  float mu = max(dot(up, toLight), 0.0);
  float c = sqrt(1.0 - (1.0 - mu * mu) * UW_ETA2);
  vec3 dir = toLight * ${(1 / SEA_OPTICS.ior).toFixed(6)} + up * (c - mu * ${(1 / SEA_OPTICS.ior).toFixed(6)});
  return dir * (depth / c);
}
vec3 uwLeft(float metres) { return exp(-UW_K * metres); }
vec3 uwSeen(vec3 light, vec3 entering, vec3 p, vec3 eye, float depth) {
  vec3 ray = eye - p;
  float eyeDepth = uwDepth(eye);
  float path = eyeDepth > 0.0 ? length(ray) : uwPath(depth, dot(normalize(p), normalize(ray)));
  return light * uwLeft(path) + entering * UW_DEEP * (1.0 - uwLeft(path + depth));
}
`;
