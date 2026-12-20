/**
 * barMirror — the back-bar mirrors as a boundary parity operator.
 *
 * A classic engine draws a mirror by rendering the scene a second time
 * from a reflected camera (CubeCamera / render target). Here nothing is
 * rendered twice. The mirror is the plane (x₀, n̂) and the parity map
 *
 *     𝒫_n̂(x) = x − 2((x − x₀)·n̂) n̂
 *
 * sends the room onto its image behind the glass. Tracing the reflected
 * ray R = V − 2(V·N)N against the real room is the same as tracing the
 * incident ray V against the parity image, so each fragment of the glass
 * follows R through an analytic copy of the bar (walls, counter, stools,
 * tables, lamps, the doorway's sky and the avatars inside) that the
 * shader holds as a few dozen numbers. No second camera, no extra draw
 * calls, nothing sent between peers: every device derives the same image
 * from the shared Earth pose and the bar's fixed layout.
 *
 * Frames. The bar's layout is written in the site frame (r = right,
 * u = up from the floor, f = forward), the frame SurfaceBar places blocks
 * in. A block's render frame has x = −right (see `blockWorldBasis`), so a
 * mirror block at site (R₀, U₀, F₀) sees a site point as
 * (−(r − R₀), u − U₀, f − F₀). The glass faces −z (south, into the room).
 */
import { FIXTURE_COMPOUNDS } from '@/lib/virtualHub/compoundCatalog';

export type V3 = [number, number, number];

/** Index of refraction of the soda-lime front (Na₂O·CaO·6SiO₂). */
export const GLASS_IOR = 1.52;
/** Reflectance of the aluminium coat behind the glass, visible band. */
export const METAL_REFLECTANCE = 0.91;
export const MIRROR_COMPOUND = FIXTURE_COMPOUNDS.mirror_specular;

/** Glass size (metres) and its centre height above the floor. */
export const MIRROR_W = 3.0;
export const MIRROR_H = 1.3;
export const MIRROR_UP = 2.05;
/** Width of the bog-oak frame around the glass. */
export const MIRROR_FRAME = 0.1;
/**
 * Site right offsets of the two back-bar mirrors: either side of the sign
 * over the counter (sign half-width 1.8 m), clear of the back-wall sconces
 * at ±7.2 m.
 */
export const MIRROR_RIGHTS = [-3.9, 3.9] as const;

/** Normal-incidence reflectance of a boundary between two media (Fresnel). */
export function fresnelR0(n1: number, n2 = 1): number {
  const r = (n1 - n2) / (n1 + n2);
  return r * r;
}

/** Schlick's approximation; `cosTheta` is the cosine of the incidence angle. */
export function schlick(cosTheta: number, r0: number): number {
  const c = Math.max(0, Math.min(1, cosTheta));
  return r0 + (1 - r0) * Math.pow(1 - c, 5);
}

/**
 * Reflectance of the laminate: the glass front reflects R_g, the rest goes
 * in, reflects off the metal and comes back out through the glass again.
 * Second and later bounces inside the glass are dropped (< 0.2 %).
 */
export function mirrorReflectance(cosTheta: number, ior = GLASS_IOR, metal = METAL_REFLECTANCE): number {
  const rg = schlick(cosTheta, fresnelR0(ior));
  return rg + (1 - rg) * (1 - rg) * metal;
}

/** 𝒫_n̂(x) = x − 2((x − x₀)·n̂)n̂ for a unit normal n̂. */
export function parity(x: V3, x0: V3, n: V3): V3 {
  const d = 2 * ((x[0] - x0[0]) * n[0] + (x[1] - x0[1]) * n[1] + (x[2] - x0[2]) * n[2]);
  return [x[0] - d * n[0], x[1] - d * n[1], x[2] - d * n[2]];
}

/** R = V − 2(V·N)N for a unit normal N. */
export function reflectDir(v: V3, n: V3): V3 {
  const d = 2 * (v[0] * n[0] + v[1] * n[1] + v[2] * n[2]);
  return [v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2]];
}

// ── The room the shader traces ──────────────────────────────────────

export interface SiteBox { min: V3; max: V3; color: string }
export interface SiteCylinder { r: number; f: number; radius: number; height: number; color: string }
export interface SiteLamp { pos: V3; color: string; intensity: number; range: number; radius: number }

/** The bar's interior, in the site frame, as SurfaceBar lays it out. */
export interface BarRoomLayout {
  halfW: number;
  halfD: number;
  wallH: number;
  wallT: number;
  doorHalf: number;
  /** Height of the doorway opening (underside of the lintel). */
  doorH: number;
  wallColor: string;
  floorColor: string;
  ceilingColor: string;
  boxes: SiteBox[];
  cylinders: SiteCylinder[];
  lamps: SiteLamp[];
}

export const MAX_BOXES = 12;
export const MAX_CYLINDERS = 24;
export const MAX_LAMPS = 16;
export const MAX_FIGURES = 8;

/** Mirror-local scene: flat arrays ready for shader uniforms. */
export interface MirrorScene {
  roomMin: V3;
  roomMax: V3;
  /** Doorway on the south face: x range and top height (mirror-local). */
  door: [number, number, number];
  boxMin: V3[];
  boxMax: V3[];
  boxColor: string[];
  /** (x, z, radius) and (yBottom, yTop). */
  cyl: Array<[number, number, number]>;
  cylY: Array<[number, number]>;
  cylColor: string[];
  lampPos: V3[];
  lampColor: string[];
  /** (intensity, range, fixture radius). */
  lampParams: V3[];
}

/** Site point → the mirror block's render frame. */
export function siteToMirror(p: V3, mirror: V3): V3 {
  return [-(p[0] - mirror[0]), p[1] - mirror[1], p[2] - mirror[2]];
}

function ordered(a: V3, b: V3): { min: V3; max: V3 } {
  return {
    min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
    max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
  };
}

/**
 * Re-express the room in one mirror's frame. `mirror` is the glass centre
 * in the site frame. Lists past the shader's array sizes are cut, nearest
 * first, so a busier bar degrades to fewer props rather than failing.
 */
export function buildMirrorScene(room: BarRoomLayout, mirror: V3): MirrorScene {
  const innerW = room.halfW - room.wallT / 2;
  const innerD = room.halfD - room.wallT / 2;
  const roomBox = ordered(
    siteToMirror([-innerW, 0, -innerD], mirror),
    siteToMirror([innerW, room.wallH, innerD], mirror),
  );
  const doorA = siteToMirror([-room.doorHalf, room.doorH, 0], mirror);
  const doorB = siteToMirror([room.doorHalf, room.doorH, 0], mirror);

  const near = <T,>(items: T[], at: (t: T) => V3, max: number) => items
    .map((item) => ({ item, d: Math.hypot(...at(item).map((v, i) => v - mirror[i]) as V3) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map(({ item }) => item);

  const boxes = near(room.boxes, (b) => [
    (b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2,
  ], MAX_BOXES).map((b) => ({ ...ordered(siteToMirror(b.min, mirror), siteToMirror(b.max, mirror)), color: b.color }));
  const cylinders = near(room.cylinders, (c) => [c.r, 0, c.f], MAX_CYLINDERS);
  const lamps = near(room.lamps, (l) => l.pos, MAX_LAMPS);

  return {
    roomMin: roomBox.min,
    roomMax: roomBox.max,
    door: [Math.min(doorA[0], doorB[0]), Math.max(doorA[0], doorB[0]), doorA[1]],
    boxMin: boxes.map((b) => b.min),
    boxMax: boxes.map((b) => b.max),
    boxColor: boxes.map((b) => b.color),
    cyl: cylinders.map((c) => {
      const p = siteToMirror([c.r, 0, c.f], mirror);
      return [p[0], p[2], c.radius] as [number, number, number];
    }),
    cylY: cylinders.map((c) => [-mirror[1], c.height - mirror[1]] as [number, number]),
    cylColor: cylinders.map((c) => c.color),
    lampPos: lamps.map((l) => siteToMirror(l.pos, mirror)),
    lampColor: lamps.map((l) => l.color),
    lampParams: lamps.map((l) => [l.intensity, l.range, l.radius] as V3),
  };
}
