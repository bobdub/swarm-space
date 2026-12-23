/**
 * waterMirror — the rules of the sea's local reflection, as a pure standalone.
 *
 * Near the viewer the reflected ray R (`waterReflection.ts`) should find
 * what really stands over the water. So the real scene is drawn once more
 * from the mirror image of the eye below the local sea surface, and each
 * water fragment follows its R into that picture. Nothing is listed here:
 * a hull, a jetty, a person or a hill is in the water because it is in the
 * scene. Where R meets nothing, or leaves the picture, the sky answers.
 *
 * The sea is a sphere, so two things differ from a flat mirror:
 *  - the picture is only a store of light and depth. The fragment's own
 *    R (off the curved, swelling surface) is traced through that depth
 *    (`WATER_MIRROR_GLSL`), so the bend of the sea and the tilt of a wave
 *    move the reflection as they should;
 *  - what is cut away as "under water" is bounded by a chord of the sea
 *    (`seaChordPlane`), not its tangent, or far shores would lose their feet.
 *
 * The picture holds display colours, exactly as the screen would show
 * them, because hand-written shaders (the ground) and stock materials
 * agree only there. `lightFromDisplay` turns them back into light before
 * they are mixed with the sea's.
 *
 * Pure: no three.js, no React, no clock. The pass itself is
 * `components/brain/sea/WaterMirrorPass.tsx`. Nothing is sent or stored.
 */
import { EARTH_RADIUS } from '../earth';
import type { RenderPressure } from '../renderGovernor';

export type V3 = [number, number, number];

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ── Geometry ────────────────────────────────────────────────────────

/** Distance (m) to the sea's horizon from an eye `h` metres above it (≈ 74 m at 1.6 m). */
export function seaHorizonM(h: number): number {
  return Math.sqrt(Math.max(0, h) * (2 * EARTH_RADIUS + Math.max(0, h)));
}

/** The mirror sees this far (m); beyond it the sky ray answers. */
export const MIRROR_FAR_M = 600;

/** The near and far water the clip chord touches (m ahead of the viewer). */
export const CHORD_NEAR_M = 2;
export const CHORD_FAR_MAX_M = 90;

/**
 * The plane that parts "above water" from "under water" for the pass, in a
 * frame at the sea surface under the eye: `slope` metres of fall per metre
 * ahead, and `lift` metres above that surface at the viewer. It is the
 * chord through the sea at `CHORD_NEAR_M` and at the horizon, so far
 * shores keep their waterline while the near seabed stays hidden.
 */
export function seaChordPlane(eyeHeight: number): { slope: number; lift: number } {
  const far = Math.max(CHORD_NEAR_M * 2, Math.min(CHORD_FAR_MAX_M, seaHorizonM(eyeHeight)));
  return {
    slope: (CHORD_NEAR_M + far) / (2 * EARTH_RADIUS),
    lift: (CHORD_NEAR_M * far) / (2 * EARTH_RADIUS),
  };
}

// ── When the pass runs ──────────────────────────────────────────────

/** An eye lower than this over the water has no mirror image worth drawing (m). */
export const MIRROR_MIN_EYE_M = 0.05;
/** The mirror thins out between these eye heights (m): above, only sky. */
export const MIRROR_HIGH_FADE_M: readonly [number, number] = [45, 90];
/** Seconds between looks at which way the open water lies. */
export const SEA_SIGHT_EVERY_S = 0.25;

/** 0..1 share of the mirror kept at an eye height above the water. */
export function mirrorHeightFade(eyeHeight: number): number {
  if (eyeHeight < MIRROR_MIN_EYE_M) return 0;
  return 1 - smoothstep(MIRROR_HIGH_FADE_M[0], MIRROR_HIGH_FADE_M[1], eyeHeight);
}

const SIGHT_BEARINGS = 24;
/** Distances looked at (m); past the last, the mirror adds little. */
const SIGHT_RINGS_M = [2, 5, 9, 14, 21, 30, 42, 57, 74, 100] as const;

/**
 * Bearings (radians, from `ahead` toward `right`) along which open water
 * can be seen from an eye `eyeHeight` above the sea, by the terrain alone:
 * a bearing counts when some point on it is under water and no ground
 * before it stands in the line of sight. `groundAt` gives the ground's
 * height above that water (m) at an Earth-local unit normal. With the eye
 * under the ground there is no water in sight at all.
 */
export function seaBearings(
  n: V3,
  ahead: V3,
  right: V3,
  eyeHeight: number,
  groundAt: (n: V3) => number,
): number[] {
  const here = groundAt(n);
  if (here > eyeHeight) return [];
  const out: number[] = [];
  for (let b = 0; b < SIGHT_BEARINGS; b++) {
    const angle = (b / SIGHT_BEARINGS) * 2 * Math.PI;
    if (here < 0) { out.push(angle); continue; }
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    let skyline = -Infinity;
    for (const d of SIGHT_RINGS_M) {
      const c = Math.cos(d / EARTH_RADIUS);
      const s = Math.sin(d / EARTH_RADIUS);
      const g = groundAt([0, 1, 2].map((i) => n[i] * c + (ahead[i] * ca + right[i] * sa) * s) as V3);
      // Heights seen from the eye, less the bend of the sea.
      const drop = (d * d) / (2 * EARTH_RADIUS) + eyeHeight;
      if (g < 0 && -drop / d >= skyline) { out.push(angle); break; }
      skyline = Math.max(skyline, (g - drop) / d);
    }
  }
  return out;
}

/**
 * Whether any of those bearings is inside the view. `yaw` is the gaze's
 * bearing in the same frame, `pitch` its height over the horizon and
 * `halfV`/`halfH` half the field of view (all radians).
 */
export function seaInView(bearings: readonly number[], yaw: number, pitch: number, halfV: number, halfH: number): boolean {
  if (bearings.length === 0 || pitch - halfV > 0) return false;
  // Looking well down, the picture's sides open out over every bearing.
  if (pitch - halfV < -1.2) return true;
  const reach = halfH + (2 * Math.PI) / SIGHT_BEARINGS;
  return bearings.some((b) => Math.abs(Math.atan2(Math.sin(b - yaw), Math.cos(b - yaw))) <= reach);
}

/** The pond is mirrored from this near (m); further off it is a sliver of sky. */
export const POND_SIGHT_M = 60;

/**
 * Bearings (radians, as in `seaBearings`) under which a small round water
 * lies, whose centre is `ahead` and `right` metres from the eye: its middle
 * and both sides, or every way when the eye is over it.
 */
export function discBearings(ahead: number, right: number, radius: number): number[] {
  const d = Math.hypot(ahead, right);
  if (d > POND_SIGHT_M) return [];
  if (d <= radius) return Array.from({ length: SIGHT_BEARINGS }, (_, b) => (b / SIGHT_BEARINGS) * 2 * Math.PI);
  const middle = Math.atan2(right, ahead);
  const half = Math.asin(radius / d);
  return [middle - half, middle, middle + half];
}

/** Whether the pass is wanted now. */
export function mirrorWanted(o: { eyeHeight: number; seaInSight: boolean; paused: boolean }): boolean {
  return !o.paused && o.seaInSight && mirrorHeightFade(o.eyeHeight) > 0;
}

// ── How much it may cost ────────────────────────────────────────────

/** Unbroken strain, with the mirror running, before it pauses (s). */
export const MIRROR_STRAIN_S = 6;
/** First pause (s); each further pause doubles, up to the longest. */
export const MIRROR_PAUSE_S = 15;
export const MIRROR_PAUSE_MAX_S = 600;

/**
 * The mirror's own budget. It starts at half resolution (a third on touch
 * devices). The first sign of pressure lowers it to a quarter, drawn every
 * second frame, and it stays there for the session so the picture never
 * pumps. If strain lasts, the pass pauses and the sea reflects only the
 * sky; it tries again after a wait that doubles each time. Only time spent
 * running counts, so a slow world load never uses the mirror up.
 */
export class MirrorBudget {
  private reduced = false;
  private strainedFor = 0;
  private pauseLeft = 0;
  private nextPause = MIRROR_PAUSE_S;

  constructor(private readonly coarse = false) {}

  get paused(): boolean { return this.pauseLeft > 0; }
  /** Fraction of the canvas resolution, per side. */
  get scale(): number { return this.reduced ? 0.25 : this.coarse ? 1 / 3 : 0.5; }
  /** Draw one frame in this many. */
  get every(): number { return this.reduced ? 2 : 1; }

  step(dt: number, pressure: RenderPressure, running: boolean): void {
    const d = Math.max(0, dt);
    if (this.pauseLeft > 0) {
      this.pauseLeft = Math.max(0, this.pauseLeft - d);
      // Do not come back into a frame that is still struggling.
      if (this.pauseLeft === 0 && pressure === 'strained') this.pauseLeft = 1;
      return;
    }
    if (!running) { this.strainedFor = 0; return; }
    if (pressure !== 'calm') this.reduced = true;
    this.strainedFor = pressure === 'strained' ? this.strainedFor + d : 0;
    if (this.strainedFor >= MIRROR_STRAIN_S) {
      this.strainedFor = 0;
      this.pauseLeft = this.nextPause;
      this.nextPause = Math.min(MIRROR_PAUSE_MAX_S, this.nextPause * 2);
    }
  }
}

// ── Display colour back to light ────────────────────────────────────

type M3 = readonly (readonly number[])[];
/** three.js ACESFilmicToneMapping's matrices, by rows. */
const ACES_IN: M3 = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
const ACES_OUT: M3 = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];

function inverse3(m: M3): number[][] {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [C / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}
const ACES_IN_INV = inverse3(ACES_IN);
const ACES_OUT_INV = inverse3(ACES_OUT);
const mul3 = (m: M3, v: readonly number[]): V3 =>
  [0, 1, 2].map((r) => m[r][0] * v[0] + m[r][1] * v[1] + m[r][2] * v[2]) as V3;
/** Brightest fitted value inverted: the curve never reaches 1 / 0.983729. */
const FIT_MAX = 0.98;

/** The light that the Canvas (ACES, exposure, sRGB) shows as this display colour. */
export function lightFromDisplay(display: V3, exposure = 1): V3 {
  const lin = display.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const fit = mul3(ACES_OUT_INV, lin).map((y0) => {
    const y = Math.max(0, Math.min(FIT_MAX, y0));
    const qa = 1 - 0.983729 * y;
    const qb = 0.0245786 - 0.432951 * y;
    const qc = -(0.000090537 + 0.238081 * y);
    return (-qb + Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa);
  });
  return mul3(ACES_IN_INV, fit).map((v) => Math.max(0, (v * 0.6) / exposure)) as V3;
}

// ── GLSL ────────────────────────────────────────────────────────────

/** GLSL matrices are written by columns. */
const mat3Glsl = (m: number[][]) =>
  `mat3(${[0, 1, 2].map((c) => [0, 1, 2].map((r) => m[r][c].toFixed(7)).join(', ')).join(', ')})`;

/**
 * Fragment declarations and `vec4 waterMirror(vec3 p, vec3 r, float dist)`:
 * the light arriving at Earth-local `p` along the reflected ray `r`, and in
 * `a` how much of that ray the real scene answers (the rest is sky).
 * Positions are taken relative to `uWmEye`, so float precision is spent on
 * metres, not on the planet's radius.
 */
export const WATER_MIRROR_GLSL = /* glsl */ `
uniform highp sampler2D uWmColor;
uniform highp sampler2D uWmDepth;
uniform mat4 uWmMatrix;   // eye-relative Earth-local -> mirror clip space
uniform mat4 uWmInverse;
uniform vec3 uWmEye;
uniform float uWmLevel;   // radius of the sea surface here
uniform float uWmHorizon; // distance to the sea's horizon
uniform float uWmExposure;
uniform float uWmOn;

vec3 wmLight(vec3 c) {
  c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
  vec3 y = clamp(${mat3Glsl(ACES_OUT_INV)} * c, 0.0, ${FIT_MAX});
  vec3 qa = 1.0 - 0.983729 * y;
  vec3 qb = 0.0245786 - 0.4329510 * y;
  vec3 qc = -(0.000090537 + 0.238081 * y);
  vec3 v = (-qb + sqrt(qb * qb - 4.0 * qa * qc)) / (2.0 * qa);
  return max(${mat3Glsl(ACES_IN_INV)} * v * 0.6 / uWmExposure, 0.0);
}

vec4 waterMirror(vec3 p, vec3 r, float dist) {
  float on = uWmOn * (1.0 - smoothstep(uWmHorizon, uWmHorizon * 1.25, dist));
  if (on <= 0.001) return vec4(0.0);
  vec3 o = p - uWmEye;
  float t = 0.0;
  float above = 1.0;
  vec2 uv = vec2(0.0);
  // Follow r: look where it is at distance t, read what stands there, and
  // move t to that surface. On flat water the first look (t = 0) is already
  // the answer; the next ones carry the bend of the sea and the wave.
  for (int i = 0; i < 4; i++) {
    vec4 c = uWmMatrix * vec4(o + r * t, 1.0);
    if (c.w <= 0.0) return vec4(0.0);
    uv = c.xy / c.w * 0.5 + 0.5;
    if (uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= 1.0) return vec4(0.0);
    float z = texture2D(uWmDepth, uv).r;
    above = 1.0;
    if (z < 1.0) {
      vec4 h = uWmInverse * vec4(vec3(uv, z) * 2.0 - 1.0, 1.0);
      vec3 q = h.xyz / h.w;
      if (i < 3) t = clamp(dot(q - o, r), 0.02, 400.0);
      // The seabed can show under the clip chord; it is not above water.
      above = smoothstep(uWmLevel - 0.45, uWmLevel - 0.25, length(uWmEye + q));
      // The Moon and what else hangs in the sky belong to the sky ray.
      above *= 1.0 - smoothstep(${(MIRROR_FAR_M * 0.8).toFixed(1)}, ${MIRROR_FAR_M.toFixed(1)}, length(q));
    } else if (i == 0) {
      t = 40.0;
    }
  }
  vec4 c = texture2D(uWmColor, uv);
  if (c.a <= 0.003) return vec4(0.0);
  vec2 e = min(uv, 1.0 - uv);
  float a = clamp(c.a, 0.0, 1.0) * above * on * smoothstep(0.0, 0.04, min(e.x, e.y));
  return vec4(wmLight(clamp(c.rgb / c.a, 0.0, 1.0)), a);
}
`;
