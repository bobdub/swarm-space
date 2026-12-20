/**
 * waterReflection — what the sea's surface reflects, as a standalone.
 *
 * Nothing is drawn twice: no mirrored camera, no render target, no screen
 * depth march. Each water fragment follows its reflected ray
 * R = V − 2(V·N̂)N̂ (N̂ the swell normal) in the Earth-local frame through
 *
 *   1. the celestial layer: the sky gradient on the shared Earth clock
 *      (the Sun's and Moon's glints stay with the sea's own highlights);
 *   2. the local layer: a short list of analytic reflectors within the
 *      sight limit (jetty boxes, boat hulls and masts, people).
 *
 * Sight limit. With R = 1700 m and an eye 1.6 m up the horizon is ≈ 74 m.
 * Schlick's curve makes water a near-perfect mirror of the sky at grazing
 * angles, so past `REFLECTION_RANGE_M` only the celestial layer is traced.
 * The render governor shortens that range under pressure
 * (`reflectionRangeFor`), down to sky only.
 *
 * Chemistry. The surface is described by a `ReflectiveMedium` (formula,
 * index of refraction, tint). Only `mediumR0` reaches the shader, so
 * another liquid (brine, oil, molten rock) is a new descriptor, not a new
 * shader. Reflectors carry an albedo the same way.
 *
 * This module is pure (no three.js, no React, no clock read). The sea
 * material binds it in `components/brain/sea/waterReflectionBinding.ts`.
 * Nothing here is sent, stored or learned.
 */
import { EARTH_RADIUS, HUMAN_HEIGHT, type Vec3 } from '../earth';
import { COMPOUND_TABLE } from '@/lib/virtualHub/compoundCatalog';
import { fresnelR0, schlick } from '../barMirror';
import { COSMO_COMPOUNDS } from '../cosmoChemistry';
import type { RenderPressure } from '../renderGovernor';
import { BOAT_BEAM, BOAT_DECK_Y, BOAT_LENGTH } from './boatSpec';
import { MAST_Z } from './boatLayout';
import {
  JETTY_PLANK_COLOR,
  JETTY_PLANK_T,
  JETTY_TOP,
  JETTY_WIDTH,
  starboardOf,
  travel,
  travelTangent,
  type DockSite,
} from './dockSite';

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

// ── Sight limit and the governor ────────────────────────────────────

/** Local objects are traced only within this distance of the eye (m). */
export const REFLECTION_RANGE_M = 35;
/** The shortened range while frames are stressed (m). */
export const REFLECTION_RANGE_STRESSED_M = 10;
/** Most reflectors the shader traces at once. */
export const MAX_REFLECTORS = 8;

/** Sight limit for local reflections at a render pressure; 0 = sky only. */
export function reflectionRangeFor(pressure: RenderPressure): number {
  if (pressure === 'strained') return 0;
  if (pressure === 'stressed') return REFLECTION_RANGE_STRESSED_M;
  return REFLECTION_RANGE_M;
}

// ── Reflectors ──────────────────────────────────────────────────────

export type ReflectorKind = 'box' | 'ellipsoid';
export type Basis = readonly [Vec3, Vec3, Vec3];

/** One analytic shape in the Earth-local frame (metres from Earth's centre). */
export interface Reflector {
  kind: ReflectorKind;
  center: Vec3;
  /** Unit axes (x, y, z) of the shape, in the Earth-local frame. */
  basis: Basis;
  /** Half extents along those axes (box) or semi-axes (ellipsoid). */
  half: Vec3;
  /** Linear RGB albedo. */
  color: Vec3;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function unit(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
const combine = (b: Basis, v: Vec3): Vec3 => [
  b[0][0] * v[0] + b[1][0] * v[1] + b[2][0] * v[2],
  b[0][1] * v[0] + b[1][1] * v[1] + b[2][1] * v[2],
  b[0][2] * v[0] + b[1][2] * v[1] + b[2][2] * v[2],
];

/** sRGB hex → linear RGB. */
export function hexToLinear(hex: string): Vec3 {
  const h = hex.replace('#', '');
  const ch = (i: number) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [ch(0), ch(2), ch(4)];
}

/** Axes of a thing standing at normal `n` facing `forward`: right, up, back. */
export function standingBasis(n: Vec3, forward: Vec3): Basis {
  const up = unit(n);
  const f = unit(sub(forward, scale(up, dot(forward, up))));
  return [unit(cross(f, up)), up, scale(f, -1)];
}

/** Longest jetty stretch one flat box stands for (m); keeps its sag under 2 cm. */
const JETTY_BOX_M = 15;

/** The jetty's planks as flat boxes along the curve of the sea. */
export function jettyReflectors(site: DockSite): Reflector[] {
  const count = Math.max(1, Math.ceil(site.jettyLength / JETTY_BOX_M));
  const step = site.jettyLength / count;
  const color = hexToLinear(JETTY_PLANK_COLOR);
  const out: Reflector[] = [];
  for (let i = 0; i < count; i++) {
    const mid = (i + 0.5) * step;
    const n = travel(site.jettyStart, site.jettyDir, mid);
    const t = travelTangent(site.jettyStart, site.jettyDir, mid);
    out.push({
      kind: 'box',
      center: scale(n, EARTH_RADIUS + JETTY_TOP - JETTY_PLANK_T / 2),
      basis: [starboardOf(n, t), n, scale(t, -1)],
      half: [JETTY_WIDTH / 2, JETTY_PLANK_T / 2, step / 2],
      color,
    });
  }
  return out;
}

const HULL_COLOR = hexToLinear(COMPOUND_TABLE.door_single.color);
const SPAR_COLOR = hexToLinear('#3b2616');
/** Height of the hull's rail above the waterline that the ellipsoid stands for (m). */
const HULL_RISE = BOAT_DECK_Y + 0.4;
const MAST_H = 8;
const MAST_HALF_W = 0.09;

export interface BoatPose {
  /** Earth-local unit normal under the boat's centre. */
  n: Vec3;
  /** Earth-local unit tangent the bow points along. */
  heading: Vec3;
  /** Waterline elevation above mean sea level (m). */
  waterline: number;
  roll: number;
  pitch: number;
}

/** A boat as two shapes: the hull above the water and the mast. */
export function boatReflectors(pose: BoatPose): Reflector[] {
  const [X, Y, Z] = standingBasis(pose.n, pose.heading);
  // The drawn boat turns by Euler(pitch, 0, roll): R = Rx(pitch)·Rz(roll).
  const c = Math.cos(pose.roll);
  const s = Math.sin(pose.roll);
  const cp = Math.cos(pose.pitch);
  const sp = Math.sin(pose.pitch);
  const frame: Basis = [X, Y, Z];
  const basis: Basis = [
    combine(frame, [c, cp * s, sp * s]),
    combine(frame, [-s, cp * c, sp * c]),
    combine(frame, [0, -sp, cp]),
  ];
  const center = scale(unit(pose.n), EARTH_RADIUS + pose.waterline);
  const mastAt = combine(basis, [0, BOAT_DECK_Y + MAST_H / 2, MAST_Z]);
  return [
    { kind: 'ellipsoid', center, basis, half: [BOAT_BEAM / 2, HULL_RISE, BOAT_LENGTH / 2], color: HULL_COLOR },
    {
      kind: 'box',
      center: [center[0] + mastAt[0], center[1] + mastAt[1], center[2] + mastAt[2]],
      basis,
      half: [MAST_HALF_W, MAST_H / 2, MAST_HALF_W],
      color: SPAR_COLOR,
    },
  ];
}

/** A person, by the centre of their body in the Earth-local frame. */
export function figureReflector(center: Vec3, color: Vec3): Reflector {
  const up = unit(center);
  const side = unit(cross(Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], up));
  return {
    kind: 'ellipsoid',
    center,
    basis: [side, up, cross(side, up)],
    half: [0.28, HUMAN_HEIGHT / 2, 0.28],
    color,
  };
}

/** Radius of the sphere that holds a reflector (m). */
export function reflectorRadius(r: Reflector): number {
  return r.kind === 'box' ? Math.hypot(r.half[0], r.half[1], r.half[2]) : Math.max(r.half[0], r.half[1], r.half[2]);
}

/**
 * The reflectors worth tracing from an eye at `eye` (Earth-local): those
 * whose nearest edge is within the sight limit, nearest first, at most
 * `max`. A range of 0 keeps none (sky only).
 */
export function selectReflectors(all: readonly Reflector[], eye: Vec3, range: number, max = MAX_REFLECTORS): Reflector[] {
  if (!(range > 0)) return [];
  const near: { r: Reflector; d: number }[] = [];
  for (const r of all) {
    const d = Math.hypot(r.center[0] - eye[0], r.center[1] - eye[1], r.center[2] - eye[2]) - reflectorRadius(r);
    if (d <= range) near.push({ r, d });
  }
  near.sort((a, b) => a.d - b.d);
  return near.slice(0, max).map((x) => x.r);
}

// ── The trace (the shader's twin, for tests and tools) ──────────────

export interface ReflectionHit { t: number; normal: Vec3; reflector: Reflector }

/** Distance along a ray to a reflector's surface from outside it, or −1. */
export function hitReflector(origin: Vec3, dir: Vec3, r: Reflector): { t: number; normal: Vec3 } | null {
  const rel = sub(origin, r.center);
  const o: Vec3 = [dot(rel, r.basis[0]), dot(rel, r.basis[1]), dot(rel, r.basis[2])];
  const d: Vec3 = [dot(dir, r.basis[0]), dot(dir, r.basis[1]), dot(dir, r.basis[2])];
  if (r.kind === 'box') {
    let tin = -Infinity;
    let tout = Infinity;
    let axis = 0;
    for (let i = 0; i < 3; i++) {
      const inv = 1 / (Math.abs(d[i]) < 1e-9 ? (d[i] < 0 ? -1e-9 : 1e-9) : d[i]);
      const a = (-r.half[i] - o[i]) * inv;
      const b = (r.half[i] - o[i]) * inv;
      const lo = Math.min(a, b);
      if (lo > tin) { tin = lo; axis = i; }
      tout = Math.min(tout, Math.max(a, b));
    }
    if (tin > tout || tin <= 0) return null;
    const nl: Vec3 = [0, 0, 0];
    nl[axis] = d[axis] > 0 ? -1 : 1;
    return { t: tin, normal: combine(r.basis, nl) };
  }
  const os: Vec3 = [o[0] / r.half[0], o[1] / r.half[1], o[2] / r.half[2]];
  const ds: Vec3 = [d[0] / r.half[0], d[1] / r.half[1], d[2] / r.half[2]];
  const a = dot(ds, ds);
  const b = dot(os, ds);
  const h = b * b - a * (dot(os, os) - 1);
  if (h < 0 || a <= 0) return null;
  const t = (-b - Math.sqrt(h)) / a;
  if (t <= 0) return null;
  const nl = unit([
    (os[0] + t * ds[0]) / r.half[0],
    (os[1] + t * ds[1]) / r.half[1],
    (os[2] + t * ds[2]) / r.half[2],
  ]);
  return { t, normal: unit(combine(r.basis, nl)) };
}

/** Nearest reflector a ray meets, or null when it reaches the sky. */
export function traceReflectors(origin: Vec3, dir: Vec3, reflectors: readonly Reflector[]): ReflectionHit | null {
  let best: ReflectionHit | null = null;
  for (const r of reflectors) {
    const h = hitReflector(origin, dir, r);
    if (h && (!best || h.t < best.t)) best = { ...h, reflector: r };
  }
  return best;
}

// ── GLSL ────────────────────────────────────────────────────────────

/**
 * Fragment declarations and `vec4 waterReflection(vec3 p, vec3 n, float dist)`:
 * rgb is what the surface at Earth-local `p` with Earth-local unit normal
 * `n` reflects, a is the fraction of light it reflects (Fresnel).
 */
export const WATER_REFLECTION_GLSL = /* glsl */ `
#define WR_MAX ${MAX_REFLECTORS}
uniform vec3 uWrCam;
uniform float uWrRange;
uniform float uWrR0;
uniform vec3 uWrTint;
uniform float uWrAir;
uniform int uWrCount;
uniform vec3 uWrCenter[WR_MAX];
uniform mat3 uWrBasis[WR_MAX];
uniform vec4 uWrHalf[WR_MAX];
uniform vec3 uWrColor[WR_MAX];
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

float wrBox(vec3 o, vec3 d, vec3 h, out vec3 n) {
  vec3 inv = 1.0 / (d + step(abs(d), vec3(1e-6)) * 1e-6);
  vec3 a = (-h - o) * inv;
  vec3 b = (h - o) * inv;
  vec3 lo = min(a, b);
  vec3 hi = max(a, b);
  float tin = max(max(lo.x, lo.y), lo.z);
  float tout = min(min(hi.x, hi.y), hi.z);
  if (tin > tout || tin <= 0.0) return -1.0;
  n = tin == lo.x ? vec3(-sign(d.x), 0.0, 0.0) : tin == lo.y ? vec3(0.0, -sign(d.y), 0.0) : vec3(0.0, 0.0, -sign(d.z));
  return tin;
}

float wrEllipsoid(vec3 o, vec3 d, vec3 h, out vec3 n) {
  vec3 os = o / h;
  vec3 ds = d / h;
  float a = dot(ds, ds);
  float b = dot(os, ds);
  float q = b * b - a * (dot(os, os) - 1.0);
  if (q < 0.0) return -1.0;
  float t = (-b - sqrt(q)) / a;
  if (t <= 0.0) return -1.0;
  n = normalize((os + t * ds) / h);
  return t;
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
  vec3 col = wrSky(r, up);
  float reach = 1.0 - smoothstep(uWrRange * 0.7, uWrRange, dist);
  if (reach > 0.0) {
    float best = 1e9;
    vec3 hn = up;
    vec3 albedo = vec3(0.0);
    vec3 ln;
    for (int i = 0; i < WR_MAX; i++) {
      if (i >= uWrCount) break;
      vec3 o = (p - uWrCenter[i]) * uWrBasis[i];
      vec3 d = r * uWrBasis[i];
      float t = uWrHalf[i].w > 0.5 ? wrEllipsoid(o, d, uWrHalf[i].xyz, ln) : wrBox(o, d, uWrHalf[i].xyz, ln);
      if (t > 0.0 && t < best) { best = t; hn = uWrBasis[i] * ln; albedo = uWrColor[i]; }
    }
    if (best < 1e8) {
      vec3 light = vec3(0.02) + pow(uWrSkyTint, vec3(2.2)) * 0.45 * uWrDaylight
        + vec3(1.0, 0.95, 0.85) * max(dot(hn, uWrSun), 0.0) * uWrDaylight;
      col = mix(col, albedo * light, reach);
    }
  }
  return vec4(col * uWrTint, fres * uWrAir);
}
`;
