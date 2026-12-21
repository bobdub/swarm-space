/**
 * waterReflection — what the sea's surface reflects, as a standalone.
 *
 * Only light and the surface are described here; no object is listed.
 * Each water fragment follows its reflected ray R = V − 2(V·N̂)N̂ (N̂ the
 * swell normal) in the Earth-local frame into the sky on the shared Earth
 * clock, and Fresnel's law (Schlick's curve) says how much of that light
 * the surface returns: about 2% looking straight down, nearly all of it
 * at a grazing angle. The glint is the sea's own highlight
 * from the one celestial ray (`lib/brain/celestialRay.ts`: the Sun by day,
 * sunlight off the Moon by night), and that ray's shadows fall on the
 * water by the same rays that light everything else
 * (`lib/brain/sunShadow.ts`): inside a shadow the direct light and the
 * glint are gone and only the reflected sky remains.
 *
 * Chemistry. The surface is a `ReflectiveMedium` (formula, index of
 * refraction, tint). Only `mediumR0` and the tint reach the shader, so
 * another liquid (brine, oil, molten rock) is a new descriptor, not a new
 * shader.
 *
 * This module is pure (no three.js, no React, no clock read). The sea
 * material binds it in `components/brain/sea/waterReflectionBinding.ts`.
 * Nothing here is sent, stored or learned.
 */
import { fresnelR0, schlick } from '../barMirror';
import { COSMO_COMPOUNDS } from '../cosmoChemistry';

// ── The medium ──────────────────────────────────────────────────────

export interface ReflectiveMedium {
  id: string;
  formula: string;
  /** Index of refraction against air, visible band. */
  ior: number;
  /** Linear RGB the reflection is multiplied by (1 = colourless). */
  tint: readonly [number, number, number];
}

/** Sea water: the cosmos catalog's H₂O, with the sea's salt (n ≈ 1.34). */
export const SEA_WATER: ReflectiveMedium = {
  id: COSMO_COMPOUNDS.water.id,
  formula: COSMO_COMPOUNDS.water.formula,
  ior: 1.34,
  tint: [1, 1, 1],
};

/** Normal-incidence reflectance of a medium's surface in air. */
export function mediumR0(medium: ReflectiveMedium): number {
  return fresnelR0(medium.ior);
}

/** Fraction of light the surface reflects at an incidence cosine. */
export function surfaceReflectance(cosTheta: number, medium: ReflectiveMedium = SEA_WATER): number {
  return schlick(cosTheta, mediumR0(medium));
}

// ── GLSL ────────────────────────────────────────────────────────────

/**
 * Fragment declarations and `vec4 waterReflection(vec3 p, vec3 n, float dist)`:
 * rgb is the sky light the surface at Earth-local `p` with Earth-local unit
 * normal `n` sends to the eye, a is the fraction of light it reflects
 * (Fresnel).
 */
export const WATER_REFLECTION_GLSL = /* glsl */ `
uniform vec3 uWrCam;
uniform float uWrR0;
uniform vec3 uWrTint;
uniform float uWrAir;
uniform vec3 uWrSun;
uniform vec3 uWrSkyTint; // display-space colour of the air, as the sky dome uses it
uniform float uWrDaylight;
uniform float uWrTwilight;

vec3 wrSky(vec3 d, vec3 up) {
  float e = clamp(dot(d, up), 0.0, 1.0);
  vec3 horizon = mix(vec3(0.05, 0.08, 0.16), uWrSkyTint * 1.05, uWrDaylight);
  vec3 zenith = mix(vec3(0.01, 0.02, 0.05), uWrSkyTint * 0.55, uWrDaylight);
  vec3 c = mix(horizon, zenith, pow(smoothstep(0.0, 0.98, e), 0.7));
  float toSun = pow(max(dot(d, uWrSun), 0.0), 3.5);
  c = mix(c, vec3(0.98, 0.72, 0.36), (1.0 - smoothstep(-0.02, 0.34, e)) * toSun * uWrTwilight * 0.7);
  // The sky dome is drawn in display space; the sea is lit in linear light.
  return pow(c, vec3(2.2));
}

vec4 waterReflection(vec3 p, vec3 n, float dist) {
  vec3 up = normalize(p);
  vec3 v = normalize(p - uWrCam);
  // Far crests are smaller than a pixel: what reaches the eye is their
  // average, so the mirror calms toward the mean surface with distance.
  vec3 nr = normalize(mix(n, up, 0.85 * smoothstep(12.0, 60.0, dist)));
  vec3 r = reflect(v, nr);
  float cosT = clamp(-dot(v, nr), 0.0, 1.0);
  float fres = uWrR0 + (1.0 - uWrR0) * pow(1.0 - cosT, 5.0);
  // A steep swell face can turn the ray under the surface; lift it back.
  r = normalize(r + up * max(0.0, 0.02 - dot(r, up)));
  return vec4(wrSky(r, up) * uWrTint, fres * uWrAir);
}
`;
