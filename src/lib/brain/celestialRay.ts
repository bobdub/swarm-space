/**
 * celestialRay — the one direct ray of light the world is lit by, as a
 * pure standalone.
 *
 * There is only one chain of light. By day the Sun is the emitter and its
 * parallel rays arrive along L_sun. By night the Sun still shines, on the
 * Moon, and the Moon's regolith scatters part of that sunlight back toward
 * Earth along L_moon. Shadows and glints are not separate features: they
 * are what happens when this one ray meets a surface (blocked behind it,
 * reflected off it). This file decides, for a viewer on the shared clock,
 * which body the ray comes from, along which direction, how strong it is
 * and what colour it carries. `components/brain/CelestialLight.tsx` turns
 * it into the scene's one directional light and its shadow map; the ground
 * and the sea read the same light, so day and night share every rule.
 *
 * Moonlight, from the physics:
 *   - the Moon returns `MOON_ALBEDO` of the sunlight it receives,
 *   - shaped by its phase: a Lambert sphere seen at phase angle α (the angle
 *     at the Moon between the Sun and the viewer) returns
 *     Φ(α) = (sin α + (π − α) cos α) / π of its full-moon light,
 *   - none while Earth stands between the Sun and the Moon (an eclipse),
 *   - and none while the Moon is below the viewer's horizon.
 * Real moonlight is ~400 000× fainter than sunlight; the eye adapts to it
 * in the dark, so `MOON_ADAPTATION` stands in for that adaptation (and the
 * colour leans cool, as night vision sees it).
 *
 * Twilight is a hand-off, not a switch. Sunlight fades out on the sky's own
 * horizon curve (`skyCadenceAt().daylight`, gone at civil dusk, Sun 6°
 * below), and moonlight fades in as the sky darkens on to nautical dusk
 * (Sun 12° below). The two never overlap, so the ray's strength is
 * continuous and its direction moves from the Sun to the Moon at the one
 * instant it carries no light at all: no shadow ever jumps.
 *
 * Pure: no three.js, no React, no clock read. Nothing is sent, stored or
 * learned.
 */
import { COSMO_COMPOUNDS, hexToRgb01 } from './cosmoChemistry';
import { EARTH_RADIUS, MOON_RADIUS, type EarthPose, type Vec3 } from './earth';
import { PLANETS, PLANET_IDS, planetPose } from './planets';
import { skyCadenceAt } from './skyCadence';

/** Directional strength of full, high sunlight in the scene's light units. */
export const SUNLIGHT_INTENSITY = 2.2;
/** Fraction of sunlight the lunar regolith scatters back (bond albedo). */
export const MOON_ALBEDO = 0.12;
/** The eye's dark adaptation, standing in for the real 1 : 400 000 ratio. */
export const MOON_ADAPTATION = 2.5;
/** Full, high moonlight in the scene's light units (≈ 0.66, a third of full sun). */
export const MOONLIGHT_INTENSITY = SUNLIGHT_INTENSITY * MOON_ALBEDO * MOON_ADAPTATION;
/** How night vision tints moonlight (sRGB). */
const NIGHT_VISION_TINT: readonly [number, number, number] = [0.62, 0.74, 1.0];
/**
 * Share of the night-vision tint in moonlight's colour. The regolith
 * returns sunlight slightly reddened, but rod vision in the dark sees it
 * cool (the Purkinje shift), and that is what a viewer reports.
 */
const NIGHT_VISION_MIX = 0.7;

const SIN_HORIZON_MOON_LOW = Math.sin((-1 * Math.PI) / 180);
const SIN_HORIZON_MOON_HIGH = Math.sin((6 * Math.PI) / 180);
/** Moonlight starts to count at civil dusk (Sun 6° down)… */
const SIN_DUSK_CIVIL = Math.sin((-6 * Math.PI) / 180);
/** …and is all there is by nautical dusk (Sun 12° down). */
const SIN_DUSK_NAUTICAL = Math.sin((-12 * Math.PI) / 180);

export type RaySource = 'sun' | 'moon';

export interface CelestialRay {
  /** Which body the direct ray comes from now. */
  source: RaySource;
  /** Unit vector from the viewer toward the active source. */
  toSource: Vec3;
  /** Directional strength of the ray arriving at the viewer (≥ 0). */
  intensity: number;
  /** Display colour (sRGB 0..1) the ray carries. */
  color: [number, number, number];
  /** Sunlight alone, as `intensity` would be with the Sun as source. */
  sunIntensity: number;
  /** Moonlight alone, including its horizon and twilight fades. */
  moonIntensity: number;
  /** Moonlight leaving the Moon toward Earth before any horizon (phase × eclipse), 0..1 of full. */
  moonOutput: number;
  /** Lambert phase brightness Φ(α), 0 (new) .. 1 (full). */
  lunarPhase: number;
  /** Fraction of the Moon's disc that is sunlit, 0 (new) .. 1 (full). */
  lunarIlluminated: number;
  /** 1 while Earth's shadow fully covers the Moon. */
  eclipse: number;
  /** Sine of the Sun's elevation at the viewer. */
  solarElevation: number;
  /** Sine of the Moon's elevation at the viewer. */
  lunarElevation: number;
  /** 0 inside the air, 1 in space (from `skyCadenceAt`). */
  spaceMix: number;
  /** Sunlight's horizon fade at the viewer (from `skyCadenceAt`). */
  daylight: number;
}

type Position = readonly [number, number, number];

function smoothstep(low: number, high: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

function unit(x: number, y: number, z: number): Vec3 {
  const l = Math.hypot(x, y, z);
  return l > 0 ? [x / l, y / l, z / l] : [0, 1, 0];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Lambert-sphere phase function: full-moon fraction of light at phase angle `alpha`. */
export function lambertPhase(alpha: number): number {
  const a = Math.max(0, Math.min(Math.PI, alpha));
  return Math.max(0, (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI);
}

/**
 * How much of the Sun Earth hides from the Moon: 1 deep in Earth's shadow,
 * 0 in full sunlight, soft across the edge. The Sun is far enough that the
 * shadow is treated as a cylinder of Earth's radius.
 */
export function lunarEclipse(pose: Pick<EarthPose, 'center' | 'sun' | 'moon'>): number {
  const toSun = unit(pose.sun[0] - pose.moon[0], pose.sun[1] - pose.moon[1], pose.sun[2] - pose.moon[2]);
  const toEarth: Vec3 = [pose.center[0] - pose.moon[0], pose.center[1] - pose.moon[1], pose.center[2] - pose.moon[2]];
  const along = dot(toEarth, toSun);
  if (along <= 0) return 0; // Earth is not between the Moon and the Sun.
  const off = Math.sqrt(Math.max(0, dot(toEarth, toEarth) - along * along));
  return 1 - smoothstep(EARTH_RADIUS * 0.85, EARTH_RADIUS * 1.1, off);
}

let moonColorCache: [number, number, number] | null = null;
/** Sunlight as the regolith returns it, seen by night vision (sRGB). */
export function moonlightColor(): [number, number, number] {
  if (moonColorCache) return moonColorCache;
  const sun = hexToRgb01(COSMO_COMPOUNDS.sun.color);
  const rock = hexToRgb01(COSMO_COMPOUNDS.moon.color);
  const raw = [sun[0] * rock[0], sun[1] * rock[1], sun[2] * rock[2]];
  const peak = Math.max(raw[0], raw[1], raw[2], 1e-6);
  moonColorCache = [0, 1, 2].map((i) =>
    (raw[i] / peak) * (1 - NIGHT_VISION_MIX) + NIGHT_VISION_TINT[i] * NIGHT_VISION_MIX,
  ) as [number, number, number];
  return moonColorCache;
}

/** How much of the Sun a viewer in space sees past a world: 0 behind it, 1 clear of it. */
function sunPast(from: Position, toSun: Vec3, centre: Vec3, radius: number): number {
  const c: Vec3 = [centre[0] - from[0], centre[1] - from[1], centre[2] - from[2]];
  const along = dot(c, toSun);
  if (along <= 0) return 1;
  const off = Math.sqrt(Math.max(0, dot(c, c) - along * along));
  return smoothstep(radius * 0.96, radius, off);
}

/** The same past each of the planets, when the pose says where they are. */
function sunPastPlanets(from: Position, toSun: Vec3, { planets, seconds }: Partial<Pick<EarthPose, 'planets' | 'seconds'>>): number {
  if (seconds === undefined || !planets) return 1;
  const when = { planets, seconds };
  return PLANET_IDS.reduce((lit, id) => lit * sunPast(from, toSun, planetPose(id, when).at, PLANETS[id].radius), 1);
}

/** The one celestial ray a viewer at world `position` receives under `pose`. */
export function celestialRayAt(
  position: Position,
  pose: Pick<EarthPose, 'center' | 'sun' | 'moon'> & Partial<Pick<EarthPose, 'planets' | 'seconds'>>,
): CelestialRay {
  const cadence = skyCadenceAt(position, pose);
  const up = unit(position[0] - pose.center[0], position[1] - pose.center[1], position[2] - pose.center[2]);
  const toSun = unit(pose.sun[0] - position[0], pose.sun[1] - position[1], pose.sun[2] - position[2]);
  const toMoon = unit(pose.moon[0] - position[0], pose.moon[1] - position[1], pose.moon[2] - position[2]);

  // The Moon's phase as seen from here: the angle at the Moon between the
  // Sun and the viewer.
  const moonToSun = unit(pose.sun[0] - pose.moon[0], pose.sun[1] - pose.moon[1], pose.sun[2] - pose.moon[2]);
  const moonToViewer: Vec3 = [-toMoon[0], -toMoon[1], -toMoon[2]];
  const cosAlpha = Math.max(-1, Math.min(1, dot(moonToSun, moonToViewer)));
  const alpha = Math.acos(cosAlpha);
  const lunarPhase = lambertPhase(alpha);
  const lunarIlluminated = (1 + cosAlpha) / 2;
  const eclipse = lunarEclipse(pose);
  const moonOutput = lunarPhase * (1 - eclipse);

  const lunarElevation = dot(up, toMoon);
  const moonUp = smoothstep(SIN_HORIZON_MOON_LOW, SIN_HORIZON_MOON_HIGH, lunarElevation);
  // Moonlight only counts once sunlight and the bright sky have gone.
  const dusk = 1 - smoothstep(SIN_DUSK_NAUTICAL, SIN_DUSK_CIVIL, cadence.solarElevation);

  // Out of the air there is no horizon: the Sun shines unless a world stands in front of it.
  const { spaceMix } = cadence;
  const daylight = spaceMix > 0
    ? cadence.daylight * (1 - spaceMix)
      + spaceMix * sunPast(position, toSun, pose.center, EARTH_RADIUS) * sunPast(position, toSun, pose.moon, MOON_RADIUS)
        * sunPastPlanets(position, toSun, pose)
    : cadence.daylight;
  const sunIntensity = SUNLIGHT_INTENSITY * daylight;
  const moonIntensity = MOONLIGHT_INTENSITY * moonOutput * moonUp * dusk * (1 - spaceMix);
  // Inside the air daylight is 0 wherever dusk is above 0, so exactly one term is live.
  const source: RaySource = daylight > 0 && sunIntensity >= moonIntensity ? 'sun' : 'moon';
  const sunColor = hexToRgb01(COSMO_COMPOUNDS.sun.color);
  return {
    source,
    toSource: source === 'sun' ? toSun : toMoon,
    intensity: source === 'sun' ? sunIntensity : moonIntensity,
    color: source === 'sun' ? sunColor : moonlightColor(),
    sunIntensity,
    moonIntensity,
    moonOutput,
    lunarPhase,
    lunarIlluminated,
    eclipse,
    solarElevation: cadence.solarElevation,
    lunarElevation,
    spaceMix: cadence.spaceMix,
    daylight,
  };
}
