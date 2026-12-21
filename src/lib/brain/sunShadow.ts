/**
 * sunShadow — the rules of the celestial ray's shadows, as a pure standalone.
 *
 * The ray is the Sun's by day and the Moon's (reflected sunlight) by night
 * (`celestialRay.ts`); the names below say "Sun" because sunlight is what
 * every ray carries, first or second hand.
 *
 * Light is the field; things are what stand in it. Nothing here lists
 * boats, jetties or people: the Sun's one directional light looks at the
 * world from its own side and records the first surface each ray meets
 * (a shadow map). Whatever lies behind that surface on the same ray gets
 * no direct sunlight, so the water, the ground, decks and walls all fall
 * into shadow by the same rule, and the Sun's glint dies inside it. Sky
 * light is not blocked: a shadow is the absence of the direct ray only.
 *
 * This file decides who can block a ray and who can show its absence
 * (`shadowRoleFor`), and when the pass runs at all (`sunShadowActive`,
 * `StrainLatch`). The three.js side is `components/brain/sunShadowBinding.ts`
 * and `CelestialLight.tsx`. Nothing is sent, stored or learned.
 */

/** Half-width of the lit box that follows the viewer (m). The horizon of
 *  this small Earth is about 74 m, so this reaches most of what is seen. */
export const SUN_SHADOW_HALF_M = 60;
/** How far the light stands off along the ray (m), as CelestialLight places it. */
export const SUN_SHADOW_STANDOFF_M = 500;
/** Blockers this far either side of the viewer along the ray are kept (m). */
export const SUN_SHADOW_DEPTH_M = 120;
/** Shadow map side in texels (fine pointer / coarse pointer devices). */
export const SUN_SHADOW_MAP_SIZE = 2048;
export const SUN_SHADOW_MAP_SIZE_COARSE = 1024;
/** Receiver offset along its normal, against self-shadow stripes (m). */
export const SUN_SHADOW_NORMAL_BIAS_M = 0.05;
/** Depth offset, as a fraction of the box depth. */
export const SUN_SHADOW_DEPTH_BIAS = 0.0002;
/** A mesh wider than this is scenery (planet, sky), not a blocker (m). */
export const SUN_SHADOW_MAX_CASTER_RADIUS_M = 80;
/** Continuous strain after which the pass rests for the session (s). */
export const SUN_SHADOW_STRAIN_LATCH_S = 8;

/** Materials three.js lights with the scene's lights. */
const LIT_TYPES = new Set([
  'MeshLambertMaterial',
  'MeshPhongMaterial',
  'MeshStandardMaterial',
  'MeshPhysicalMaterial',
  'MeshToonMaterial',
]);

export interface ShadowSubject {
  /** `material.type` of every material on the mesh. */
  materialTypes: readonly string[];
  /** Any material see-through (transparent, opacity < 1 or no depth write). */
  seeThrough: boolean;
  /** Bounding radius of the geometry (m); Infinity when unknown. */
  radius: number;
  /** Drawn many times from one mesh (bees, cells): too small to matter. */
  instanced: boolean;
  /** `userData.sunShadow === false`: the mesh opted out. */
  optedOut: boolean;
}

export interface ShadowRole { cast: boolean; receive: boolean }

/**
 * Who blocks the Sun and who shows its absence. Only surfaces the scene's
 * lights already light take part: a glowing or hand-shaded surface (sky,
 * Sun disc, lava, labels) is a source or has its own rule. Anything lit
 * can be shaded; only solid, bounded bodies block.
 */
export function shadowRoleFor(s: ShadowSubject): ShadowRole {
  if (s.optedOut || s.materialTypes.length === 0) return { cast: false, receive: false };
  const lit = s.materialTypes.every((t) => LIT_TYPES.has(t));
  if (!lit) return { cast: false, receive: false };
  const cast = !s.seeThrough && !s.instanced && s.radius <= SUN_SHADOW_MAX_CASTER_RADIUS_M;
  return { cast, receive: true };
}

/** Below this ray strength nothing is traced (scene light units). */
export const SUN_SHADOW_MIN_LIGHT = 0.002;

/**
 * Whether the celestial ray is traced now: only while it carries light
 * where the viewer stands (sunlight by day, moonlight by night, see
 * `celestialRay.ts`), the viewer is inside the air (from orbit the box is
 * a speck), and the device has not asked for rest.
 */
export function sunShadowActive(o: { light: number; spaceMix: number; resting: boolean }): boolean {
  return !o.resting && o.light > SUN_SHADOW_MIN_LIGHT && o.spaceMix < 1;
}

/** Latches once strain has lasted `SUN_SHADOW_STRAIN_LATCH_S` without a break. */
export class StrainLatch {
  private strainedFor = 0;
  private latched = false;
  get resting(): boolean { return this.latched; }
  step(dt: number, strained: boolean): boolean {
    if (this.latched) return true;
    this.strainedFor = strained ? this.strainedFor + Math.max(0, dt) : 0;
    if (this.strainedFor >= SUN_SHADOW_STRAIN_LATCH_S) this.latched = true;
    return this.latched;
  }
}
