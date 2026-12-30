/**
 * ═══════════════════════════════════════════════════════════════════════
 * EARTH — deep, *co-moving* pin in the UQRC field
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Under UQRC there is no gravity constant, no surface spring, no clamp.
 * Earth is a *deep, anisotropic basin* baked into `pinTemplate`. The
 * operator 𝒪_UQRC re-asserts that basin every tick via L_S^pin, and
 * bodies fall toward it under Σ_μ 𝒟_μ u — gradient flow, nothing else.
 *
 * Geometry, not force. Curvature *is* gravity.
 *
 * The basin is *non-stationary*: Earth orbits the galactic core and spins
 * on its own axis. Every animation tick `updateEarthPin(field, pose)`
 * clears the previous-tick Earth cells and rewrites the radial basin at
 * the *live* center. Bodies inside the atmosphere shell integrate in
 * Earth-local coords (see uqrcPhysics.ts) so a foot pinned to the surface
 * stays pinned even as the planet rotates underneath the world frame.
 */

import { writePinTemplate, idx3, FIELD3D_AXES, type Field3D } from '../uqrc/field3D';
import { EMBER_ISLE_CENTRE, EMBER_ISLE_RADIUS_M } from './emberIsle/emberIsleSite';
import { setIslandProvider, snapToLand } from './surfaceProfile';
import { networkNow } from '../time/networkClock';
import type { LandWorldId } from './worldGround';

/**
 * ── WORLD_SCALE — single source of truth for sim-unit ↔ metre ratio ──
 *
 * All world-space distances (Earth radius, Sun position, galaxy radii,
 * orbit radius) are derived by multiplying their original "small world"
 * value by WORLD_SCALE. 1 sim unit = 1 metre everywhere — the HUD's
 * `alt = (radius − EARTH_RADIUS) m` readout is honest by construction.
 *
 * Math (Phase F — small-planet scale):
 *   Goal ratio EARTH_RADIUS : HUMAN_HEIGHT = 1000 : 1
 *   HUMAN_HEIGHT = 1.7 m  ⇒  EARTH_RADIUS = 1700 m
 *   Previous EARTH_RADIUS was 8 m  ⇒  WORLD_SCALE = 1700 / 8 = 212.5
 *
 * Horizon distance √(2·R·h) = √(2·1700·1.7) ≈ 76 m — visibly curved
 * within a few strides yet wide enough that walking reads as walking,
 * not as orbiting an asteroid.
 */
export const WORLD_SCALE = 212.5;
const WORLD_SIZE = 60 * WORLD_SCALE;

function worldToLattice(p: number, N: number): number {
  return ((p / WORLD_SIZE + 0.5) * N + N) % N;
}

// Earth sits *outside* the galactic disk (galaxy spans 1700–4675 m around
// origin) so the spiral reads as a distant backdrop instead of a forest of
// kilometre-wide boulders next to the planet. Distance from origin:
//   |EARTH_POSITION_xz| = √(40² + 15²) × WORLD_SCALE ≈ 42.7 × 212.5 ≈ 9080 m
// — well clear of the 4675 m outer galaxy radius, still inside the 50 km
// camera far plane and the 12 750 m Sun.
export const EARTH_POSITION: [number, number, number] = [
  40.0 * WORLD_SCALE,
  0.0,
  15.0 * WORLD_SCALE,
];
// Phase F (small planet): scaled from radius 8 → 1700 so a 1.7 m human
// stands on a planet 1000× their height. Horizon ≈ 76 m. Field lattice
// (FIELD3D_N=24) now resolves Earth at ~71 m / cell — Earth pin stamp
// in updateEarthPin scales with EARTH_RADIUS so the basin still covers
// the surface uniformly.
export const EARTH_RADIUS = 8.0 * WORLD_SCALE;          // 1700 m
export const EARTH_ATMOSPHERE = 2.4 * WORLD_SCALE;       // 510 m thick

/**
 * The Sun's world-space position at the shared epoch (t = 0). The Sun is
 * not static: it travels with the solar system along Earth's galactic
 * orbit and Earth revolves around it once per in-game year. Live consumers
 * read `pose.sun` (see getEarthPoseAt) so the scene light, shaders, spawn
 * and weather can never disagree about which hemisphere is lit.
 */
// Declination of the Sun seen from Earth: Earth-like, so mid latitudes get
// both days and nights. (It was ~58°, which left everything north of ~25° N,
// the village included, under a midnight sun.) Same azimuth and distance as
// before; only the tilt above Earth's equator changed.
const SUN_DECLINATION = 23 * Math.PI / 180;
const SUN_OFFSET_AZIMUTH = Math.atan2(15, 20);
const SUN_OFFSET_DISTANCE = Math.hypot(20, 40, 15) * WORLD_SCALE;
export const SUN_POSITION: [number, number, number] = [
  40 * WORLD_SCALE + Math.cos(SUN_DECLINATION) * Math.cos(SUN_OFFSET_AZIMUTH) * SUN_OFFSET_DISTANCE,
  Math.sin(SUN_DECLINATION) * SUN_OFFSET_DISTANCE,
  15 * WORLD_SCALE + Math.cos(SUN_DECLINATION) * Math.sin(SUN_OFFSET_AZIMUTH) * SUN_OFFSET_DISTANCE,
];

/**
 * The Sun position that site frames (village, volcano, every anchor id) were
 * laid out against. Frozen at the original value so tilting the Sun never
 * moves the village, the volcano or anything anchored to them.
 */
const SITE_FRAME_SUN_POSITION: [number, number, number] = [
  60 * WORLD_SCALE,
  40 * WORLD_SCALE,
  30 * WORLD_SCALE,
];

/** Outer boundary of Earth's atmosphere (used later for "leave atmosphere → space flight"). */
export const ATMOSPHERE_RADIUS = EARTH_RADIUS * 1.08;
export function getAtmosphereRadius(): number { return ATMOSPHERE_RADIUS; }

/** Height of a standing humanoid body (metres, sim units). Feet at surface, head ~1.7 m up.
 *  This is now genuinely 1.7 m relative to the 1700 m Earth — the avatar
 *  is to-scale, not a continent-spanning colossus. */
export const HUMAN_HEIGHT = 1.7;
/** Body anchor is the humanoid centre of mass, not the feet. */
export const BODY_CENTER_HEIGHT = HUMAN_HEIGHT / 2;
/** Vertical offset of the feet relative to the body anchor. */
export const FEET_OFFSET = -BODY_CENTER_HEIGHT;
/**
 * Rendered Earth uses a low-poly sphere, so the visible triangles dip below
 * the analytic radius between vertices. Surface props/avatars lift by this
 * shared clearance so they sit on the rendered ground instead of clipping.
 *
 * Derived from the actual sphereGeometry tessellation in EarthBody.tsx
 * (256 width segments → max chord deflection ≈ R·(1-cos(π/256))). This
 * is the *visible-ground* truth — change the segment count in BOTH places.
 * EarthBody.tsx imports `EARTH_SPHERE_SEGMENTS` from here so they cannot
 * drift apart again. The previous mismatch (constant said 48, mesh used
 * 256) made the analytic body shell sit ~11 m BELOW the visible ground
 * — the exact "phasing through the floor" the player saw.
 */
export const EARTH_SPHERE_SEGMENTS = 256;
export const EARTH_SPHERE_RINGS = 128;
export const SURFACE_TESS_CLEARANCE =
  EARTH_RADIUS * (1 - Math.cos(Math.PI / EARTH_SPHERE_SEGMENTS));
/** Visible-ground radius = analytic radius minus tess deflection.
 *  This is the radius the eye actually sees as "the ground". */
export const VISIBLE_GROUND_RADIUS = EARTH_RADIUS - SURFACE_TESS_CLEARANCE;

/**
 * ── Surface shells (single source of truth) ─────────────────────────
 *
 * Two distinct radial shells around Earth's centre:
 *   - BODY_SHELL_RADIUS      → where humanoid torso centres live
 *                              (feet sit on the visible ground)
 *   - STRUCTURE_SHELL_RADIUS → where building floors / pillar bases sit
 *                              (also lifted by tess clearance so they
 *                              don't sink into low-poly polygon valleys)
 *
 * Every caller (apartment, pillars, avatars, broadcast clamping) reads
 * from these constants. Both shells share the SAME ground (visible-ground
 * radius), so feet and floors are guaranteed co-planar.
 */
export const STRUCTURE_SHELL_RADIUS = VISIBLE_GROUND_RADIUS;
export const BODY_SHELL_RADIUS = EARTH_RADIUS + BODY_CENTER_HEIGHT;
/** Player feet shell — exactly the visible ground. */
export const FEET_SHELL_RADIUS = EARTH_RADIUS;

/**
 * Convert a world-space position to an Earth-LOCAL (un-spun) outward
 * unit normal. Helper for samplers (e.g. volcano elevation) that live in
 * Earth-local coords so they rotate with the planet, not the world frame.
 */
export function worldPosToLocalNormal(
  worldPos: [number, number, number],
  pose: EarthPose = getEarthPose(),
): [number, number, number] {
  const dx = worldPos[0] - pose.center[0];
  const dy = worldPos[1] - pose.center[1];
  const dz = worldPos[2] - pose.center[2];
  const r = Math.hypot(dx, dy, dz) || 1;
  const worldNormal: [number, number, number] = [dx / r, dy / r, dz / r];
  return quatRotate(pose.invSpinQuat, worldNormal);
}

/**
 * Single source of truth for camera eye offset above the body anchor.
 * The body anchor is the torso centre (~0.85 m above the ground), while a
 * human eye should sit ~1.6 m above the ground, so the eye is only lifted
 * by ~0.75 m from the body centre.
 */
export const EYE_LIFT = 1.6 - BODY_CENTER_HEIGHT;

/** Depth of the Earth basin written into pinTemplate. Deeper → steeper Σ_μ 𝒟_μ u.
 *  Pin amplitude is dimensionless (a field potential, not a distance) and
 *  does NOT scale with WORLD_SCALE. */
export const EARTH_PIN_AMPLITUDE = 2.4;
/** Legacy export (used by galaxy.ts to scale its earth pin). */
export const EARTH_PIN_TARGET = EARTH_PIN_AMPLITUDE;

// ── Game time — the single source of truth ─────────────────────────────
//
// One game week per real day: 7 in-game days per 24 real hours, so one
// in-game day lasts 86 400 / 7 ≈ 12 342.857 s (≈ 3.4286 h). Sky,
// celestial orbits and weather pacing all scale from these constants.
// See docs/project-plans/weather-celestial-time-plan.md.

/** In-game days per real 24 hours. */
export const GAME_DAYS_PER_REAL_DAY = 7;
/** Length of one in-game (solar) day in real seconds: 12 342.857 s. */
export const GAME_DAY_SECONDS = 86400 / GAME_DAYS_PER_REAL_DAY;
/** One in-game hour in real seconds (≈ 514.3 s, about 8.6 real minutes). */
export const GAME_HOUR_SECONDS = GAME_DAY_SECONDS / 24;
/** In-game days per year: one revolution of Earth around the Sun. */
export const GAME_YEAR_DAYS = 365;
/** In-game days per lunar cycle (new moon → new moon). */
export const LUNAR_CYCLE_DAYS = 28;
/** Earth's revolution around the Sun (real seconds). */
export const SOLAR_ORBIT_PERIOD = GAME_YEAR_DAYS * GAME_DAY_SECONDS;

/**
 * Earth's rotational (sidereal) period (seconds, sim time).
 *
 * Earth orbits the Sun in the same sense it spins, so one turn relative to
 * the stars is slightly shorter than one turn relative to the Sun — exactly
 * as on the real Earth. Choosing 1/P_spin = 1/day + 1/year makes the
 * *solar* day (sunrise → sunrise) exactly GAME_DAY_SECONDS: one sunrise and
 * one sunset per in-game day, from Earth's rotation alone. At R=1700 m the
 * surface sweeps at ≈ 0.87 m/s — subtly alive without dragging the player.
 */
export const EARTH_SPIN_PERIOD = 1 / (1 / GAME_DAY_SECONDS + 1 / SOLAR_ORBIT_PERIOD);
/** Earth's orbital radius around the galactic core (galaxy.ts core sits at 0,0,0). */
export const EARTH_ORBIT_RADIUS = Math.hypot(EARTH_POSITION[0], EARTH_POSITION[2]);
/**
 * Orbital period (seconds, sim time).
 * Keep the orbit much slower than local walking speeds so the sky feels stable
 * from the surface instead of the whole world translating beneath the player.
 */
export const EARTH_ORBIT_PERIOD = 21600;
/** Initial orbital phase derived from EARTH_POSITION so spawn==boot is continuous. */
const EARTH_ORBIT_PHASE_0 = Math.atan2(EARTH_POSITION[2], EARTH_POSITION[0]);

// ── The solar system — Sun, Earth and Moon move as one family ───────────
//
// Nothing in the sky is static. The whole system rides Earth's galactic
// orbit (EARTH_ORBIT_PERIOD, unchanged); within it Earth revolves around
// the Sun once per in-game year and the Moon revolves around Earth once per
// lunar cycle. Every position derives from the shared UTC epoch clock
// below, so every peer computes the identical sky.

/** Sun offset from Earth's centre at the epoch (preserves the boot sky). */
const SUN_OFFSET_0: Vec3 = [
  SUN_POSITION[0] - EARTH_POSITION[0],
  SUN_POSITION[1] - EARTH_POSITION[1],
  SUN_POSITION[2] - EARTH_POSITION[2],
];
/** From the Earth to the Sun (m). */
export const SUN_DISTANCE = Math.hypot(...SUN_OFFSET_0);
/** Moon radius (m). */
export const MOON_RADIUS = EARTH_RADIUS * 0.27;
/** Moon orbit radius around Earth's centre (m). */
export const MOON_ORBIT_RADIUS = EARTH_RADIUS * 4.5;
/** Moon orbit inclination: slight tilt so it doesn't eclipse every month. */
const MOON_INCLINATION = Math.asin(0.18);
/**
 * Moon's sidereal period (seconds). The Sun's direction advances once per
 * year in the same sense, so 1/P_moon = 1/lunar-cycle + 1/year keeps the
 * *synodic* period (the phase cycle) at exactly LUNAR_CYCLE_DAYS.
 */
export const MOON_ORBIT_PERIOD =
  1 / (1 / (LUNAR_CYCLE_DAYS * GAME_DAY_SECONDS) + 1 / SOLAR_ORBIT_PERIOD);

/** Sun world position for an Earth centre at shared-epoch time `t`. */
function sunPositionAt(center: Vec3, t: number): Vec3 {
  // Earth's prograde revolution about the Sun ⇔ the Sun's direction, seen
  // from Earth, turns about +Y once per year.
  const off = quatRotate(quatY((t / SOLAR_ORBIT_PERIOD) * Math.PI * 2), SUN_OFFSET_0);
  return [center[0] + off[0], center[1] + off[1], center[2] + off[2]];
}

/** Moon offset from Earth's centre (world axes) at shared-epoch time `t`. */
export function getMoonOffsetAt(seconds: number): Vec3 {
  const theta = (seconds / MOON_ORBIT_PERIOD) * Math.PI * 2;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  // Prograde (same sense as quatY spin), tilted about the X axis.
  return [
    c * MOON_ORBIT_RADIUS,
    s * Math.sin(MOON_INCLINATION) * MOON_ORBIT_RADIUS,
    -s * Math.cos(MOON_INCLINATION) * MOON_ORBIT_RADIUS,
  ];
}

/** djb2 string hash → uint32 deterministic. */
function hash32(s: string): number {
  let h = 5381 >>> 0;
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h) ^ s.charCodeAt(i)) >>> 0;
  return h >>> 0;
}

function fract(n: number): number {
  return n - Math.floor(n);
}

function mix(a: number, b: number, t: number): number {
  return a * (1 - t) + b * t;
}

function smoothstep(min: number, max: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - min) / (max - min || 1)));
  return t * t * (3 - 2 * t);
}

function hashNoise3(x: number, y: number, z: number): number {
  let px = fract(x * 443.8975);
  let py = fract(y * 397.2973);
  let pz = fract(z * 491.1871);
  const dot = px * (py + 19.19) + py * (pz + 19.19) + pz * (px + 19.19);
  px = fract(px + dot);
  py = fract(py + dot);
  pz = fract(pz + dot);
  return fract((px + py) * pz);
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = fract(x), fy = fract(y), fz = fract(z);
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hashNoise3(ix, iy, iz);
  const n100 = hashNoise3(ix + 1, iy, iz);
  const n010 = hashNoise3(ix, iy + 1, iz);
  const n110 = hashNoise3(ix + 1, iy + 1, iz);
  const n001 = hashNoise3(ix, iy, iz + 1);
  const n101 = hashNoise3(ix + 1, iy, iz + 1);
  const n011 = hashNoise3(ix, iy + 1, iz + 1);
  const n111 = hashNoise3(ix + 1, iy + 1, iz + 1);

  return mix(
    mix(mix(n000, n100, ux), mix(n010, n110, ux), uy),
    mix(mix(n001, n101, ux), mix(n011, n111, ux), uy),
    uz,
  );
}

function getSpawnSurfaceScore(normal: Vec3): number {
  const continents =
    noise3(normal[0] * 3.5, normal[1] * 3.5, normal[2] * 3.5) * 0.6 +
    noise3(normal[0] * 8.0, normal[1] * 8.0, normal[2] * 8.0) * 0.3 +
    noise3(normal[0] * 16.0, normal[1] * 16.0, normal[2] * 16.0) * 0.1;
  const landMask = smoothstep(0.48, 0.55, continents);
  const polarIce = smoothstep(0.78, 0.92, Math.abs(normal[1]));
  const horizonComfort = 1 - Math.abs(normal[1]) * 0.35;
  return landMask * (1 - polarIce * 0.7) * horizonComfort;
}

// ── Pose ────────────────────────────────────────────────────────────────

export type Vec3 = [number, number, number];
/** Quaternion as [x, y, z, w] — spin around world Y axis. */
export type Quat = [number, number, number, number];

export interface EarthPose {
  center: Vec3;
  spinQuat: Quat;     // rotation Earth-local → world
  invSpinQuat: Quat;  // rotation world → Earth-local (conjugate)
  spinAngle: number;  // radians, for debug / shader sync
  orbitPhase: number;
  /** Sun world position (moves with the solar system). */
  sun: Vec3;
  /** Moon world position (orbits Earth). */
  moon: Vec3;
  /** The shared-epoch time (s) this is the pose of: what else moves up there is worked out from it. */
  seconds: number;
}

/**
 * Shared simulation epoch (UTC ms) — every client derives Earth's pose
 * from absolute wall-clock seconds since this epoch. As long as device
 * clocks are roughly in sync, two browsers opened seconds (or hours)
 * apart see the *same* sun / moon / land under their feet, because both
 * `getEarthPose()` calls read the same global `t = (Date.now() - EPOCH)/1000`.
 *
 * 2026-01-01T00:00:00Z — picked once, never moved. Changing it would
 * shift the whole sky for every existing client.
 */
export const EARTH_EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0);

/**
 * Optional override for tests / debug overlays. When non-null, supersedes
 * the wall-clock derivation so unit tests can pin the pose to a fixed t.
 * Production `/brain` leaves this `null` so every client shares the epoch.
 */
let _poseTimeOverride: number | null = null;

/**
 * Test/debug only: pin pose time to a fixed value. Pass a finite number to
 * freeze the clock; pass `null` (or omit) to restore shared-epoch derivation.
 */
export function setEarthPoseTime(seconds: number | null): void {
  // A pose pinned from the real clock (at import, say) would outlive the change.
  endEarthFrame();
  if (seconds === null || seconds === undefined) {
    _poseTimeOverride = null;
    return;
  }
  _poseTimeOverride = Number.isFinite(seconds) ? seconds : null;
}

/**
 * Current pose-clock seconds — shared epoch unless overridden by tests.
 *
 * Reads the Cadence Clock (`networkNow()`): when the mesh (or the site
 * origin) has calibrated this device, every peer derives Earth's pose from
 * the same corrected instant, so the spin, sun/moon, weather, boats and sea
 * life stay locked to the millisecond across the room. A peer with no
 * network tick — disconnected, or the clock never calibrated — falls back
 * to its raw device clock, which is exactly the pre-cadence behaviour, so
 * solo play is unchanged.
 */
export function getEarthPoseTime(): number {
  if (_poseTimeOverride !== null) return _poseTimeOverride;
  return (networkNow() - EARTH_EPOCH_MS) / 1000;
}

/** Build a Y-axis quaternion from an angle. */
function quatY(angle: number): Quat {
  const half = angle * 0.5;
  return [0, Math.sin(half), 0, Math.cos(half)];
}

function quatConjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

/** Apply quaternion q to vector v: q · v · q⁻¹. */
export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

/** Earth pose (center + spin) at an explicit shared-epoch time in seconds. */
export function getEarthPoseAt(seconds: number): EarthPose {
  const t = seconds;
  const orbitPhase = EARTH_ORBIT_PHASE_0 + (t / EARTH_ORBIT_PERIOD) * Math.PI * 2;
  const spinAngle = (t / EARTH_SPIN_PERIOD) * Math.PI * 2;
  const center: Vec3 = [
    Math.cos(orbitPhase) * EARTH_ORBIT_RADIUS,
    EARTH_POSITION[1],
    Math.sin(orbitPhase) * EARTH_ORBIT_RADIUS,
  ];
  const spinQuat = quatY(spinAngle);
  const invSpinQuat = quatConjugate(spinQuat);
  const sun = sunPositionAt(center, t);
  const mo = getMoonOffsetAt(t);
  const moon: Vec3 = [center[0] + mo[0], center[1] + mo[1], center[2] + mo[2]];
  return { center, spinQuat, invSpinQuat, spinAngle, orbitPhase, sun, moon, seconds };
}

/** Unit vector from Earth's centre toward the Sun for a pose. */
export function getSunDirection(pose: EarthPose = getEarthPose()): Vec3 {
  return unitFrom(pose.center, pose.sun);
}

/** Unit vector from Earth's centre toward the Moon for a pose. */
export function getMoonDirection(pose: EarthPose = getEarthPose()): Vec3 {
  return unitFrom(pose.center, pose.moon);
}

/** Epoch-derived Sun direction at an explicit shared-epoch time. */
export function getSunDirectionAt(seconds: number): Vec3 {
  return getSunDirection(getEarthPoseAt(seconds));
}

/** Epoch-derived Moon direction at an explicit shared-epoch time. */
export function getMoonDirectionAt(seconds: number): Vec3 {
  return getMoonDirection(getEarthPoseAt(seconds));
}

/**
 * Illuminated fraction of the Moon's disc seen from Earth (0 new … 1 full),
 * read from the Sun–Earth–Moon geometry, not from a phase counter.
 */
export function getMoonIllumination(pose: EarthPose = getEarthPose()): number {
  const s = getSunDirection(pose);
  const m = getMoonDirection(pose);
  return (1 - (s[0] * m[0] + s[1] * m[1] + s[2] * m[2])) / 2;
}

function unitFrom(from: Vec3, to: Vec3): Vec3 {
  const x = to[0] - from[0];
  const y = to[1] - from[1];
  const z = to[2] - from[2];
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

/**
 * Frame-scoped pose cache.
 *
 * Every renderer used to call `getEarthPose()` inside its own `useFrame`,
 * each re-reading `Date.now()`. Earth's centre translates along its orbit
 * at ~2.6 m/s, so consumers that sampled milliseconds apart placed the
 * ground, the avatar and the camera at slightly different Earth positions
 * — a per-frame offset that reads as the ground jumping.
 *
 * The cache is self-pinning: the first call in an animation frame computes
 * the pose and schedules its own invalidation on the next frame, so every
 * consumer in that frame — camera, Earth mesh, weather, pits, physics —
 * shares one pose without depending on component mount order. Outside a
 * browser (tests, SSR) it degrades to the live derivation.
 */
let _frameSeq = 0;
let _framePose: EarthPose | null = null;
let _frameRaf: number | null = null;

/** Pin the shared pose for this animation frame. Returns the pinned pose. */
export function beginEarthFrame(): EarthPose {
  _frameSeq++;
  _framePose = getEarthPoseAt(getEarthPoseTime());
  return _framePose;
}

/** Drop the frame pin (unmount / tests) so callers fall back to live time. */
export function endEarthFrame(): void {
  _framePose = null;
  if (_frameRaf !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(_frameRaf);
  }
  _frameRaf = null;
}

/** Monotonic frame counter — lets consumers memoise per frame. */
export function getEarthFrameSeq(): number {
  return _frameSeq;
}

/** Live Earth pose (center + spin) — frame-pinned inside a render frame. */
export function getEarthPose(): EarthPose {
  if (_framePose) return _framePose;
  const pose = getEarthPoseAt(getEarthPoseTime());
  if (typeof requestAnimationFrame === 'function' && _poseTimeOverride === null) {
    _frameSeq++;
    _framePose = pose;
    _frameRaf = requestAnimationFrame(() => {
      _framePose = null;
      _frameRaf = null;
    });
  }
  return pose;
}



// ── Shell projection helpers ────────────────────────────────────────
//
// One canonical projection per shell. Every caller (apartment, pillars,
// avatars, broadcast clamping) uses these instead of recomputing
// `EARTH_RADIUS + offset` locally — that fragmentation is what kept
// floors and feet drifting onto different heights.

function projectToShellRadius(
  pos: [number, number, number],
  pose: EarthPose,
  shellRadius: number,
): [number, number, number] {
  const dx = pos[0] - pose.center[0];
  const dy = pos[1] - pose.center[1];
  const dz = pos[2] - pose.center[2];
  const r = Math.hypot(dx, dy, dz) || 1;
  const k = shellRadius / r;
  return [
    pose.center[0] + dx * k,
    pose.center[1] + dy * k,
    pose.center[2] + dz * k,
  ];
}

/** Project to body-centre shell (feet on visible ground, head ~1.7m up). */
export function projectToBodyShell(
  pos: [number, number, number],
  pose: EarthPose = getEarthPose(),
): [number, number, number] {
  return projectToShellRadius(pos, pose, BODY_SHELL_RADIUS);
}

/** Project to structure shell (building floors, pillar bases). */
export function projectToStructureShell(
  pos: [number, number, number],
  pose: EarthPose = getEarthPose(),
): [number, number, number] {
  return projectToShellRadius(pos, pose, STRUCTURE_SHELL_RADIUS);
}

// ── Earth-local anchoring ───────────────────────────────────────────

/**
 * Rotate a world-space *displacement* (relative to pose.center) into
 * Earth-local coordinates by undoing the current spin. Use this to
 * record an anchor that should stay glued to the planet as it rotates.
 */
export function worldDisplacementToEarthLocal(
  worldDisp: [number, number, number],
  pose: EarthPose = getEarthPose(),
): [number, number, number] {
  return quatRotate(pose.invSpinQuat, worldDisp);
}

/**
 * Rotate an Earth-local displacement back to world space and add the
 * live centre. Inverse of `worldDisplacementToEarthLocal`.
 */
export function earthLocalToWorld(
  localDisp: [number, number, number],
  pose: EarthPose = getEarthPose(),
): [number, number, number] {
  const r = quatRotate(pose.spinQuat, localDisp);
  return [pose.center[0] + r[0], pose.center[1] + r[1], pose.center[2] + r[2]];
}

/**
 * Earth-local site frame for a deterministic peer/anchor id. Returns the
 * outward surface normal **in Earth-local coords** plus a tangent basis,
 * all *frozen* relative to the planet. Computed once at module-call time
 * by sampling the deterministic `spawnOnEarth` direction at identity-spin
 * pose, then stripping the centre offset.
 */
const _localFrameCache = new Map<string, SiteFrame>();

export interface SiteFrame {
  normal: Vec3;
  forward: Vec3;
  right: Vec3;
  /** The world it is on, when that is not the Earth: the directions are then in that world's own frame (`worldGround.ts`). */
  world?: LandWorldId;
}

/**
 * Phase 5 — register a precomputed Earth-local site frame for a synthetic
 * anchor id (e.g. user-placed prefab). Bypasses the deterministic
 * `spawnOnEarth` derivation so click-to-place can target an arbitrary
 * point on the planet. The frame must be expressed in Earth-local
 * coordinates (pre-spin) so the live spin quaternion can rotate it
 * smoothly each tick. Idempotent.
 */
export function registerLocalSiteFrame(
  anchorId: string,
  normal: Vec3,
  forward: Vec3,
  right: Vec3,
  world?: LandWorldId,
): void {
  _localFrameCache.set(anchorId, { normal, forward, right, ...(world && world !== 'earth' ? { world } : null) });
}

/**
 * Anchor land-snap — delegates to the shared `snapToLand` helper so the
 * three former duplicates (earth, volcanoOrgan, scene spawn) all share
 * one spiral implementation. Arc budget ≈ 1000 m on a 1700 m planet
 * matches the historic 0.6 rad search.
 */
function snapNormalToLand(seed: Vec3, threshold = 0.6): Vec3 {
  return snapToLand(seed, {
    maxArcMeters: 0.6 * EARTH_RADIUS,
    threshold,
    radius: EARTH_RADIUS,
    steps: 64,
  });
}

/** Anchor of the shared village, which stands on its own island. */
export const SHARED_VILLAGE_ISLAND_ANCHOR = 'swarm-shared-village';
/** Village island waterline radius (m): about 400 m across. */
export const VILLAGE_ISLAND_RADIUS_M = 200;

// The village island is centred on the village site. The site frame is
// snapped with the BASE land mask, so the island never moves the village
// (or the volcano, which is snapped the same way).
setIslandProvider(
  () => [
    { center: getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal, radiusM: VILLAGE_ISLAND_RADIUS_M },
    // Ember's Brew, by the dragons' roost (`emberIsle/`).
    { center: EMBER_ISLE_CENTRE, radiusM: EMBER_ISLE_RADIUS_M },
  ],
  EARTH_RADIUS,
);

export function getEarthLocalSiteFrame(anchorId: string): SiteFrame {
  const cached = _localFrameCache.get(anchorId);
  if (cached) return cached;
  const zeroPose: EarthPose = {
    center: [
      Math.cos(EARTH_ORBIT_PHASE_0) * EARTH_ORBIT_RADIUS,
      EARTH_POSITION[1],
      Math.sin(EARTH_ORBIT_PHASE_0) * EARTH_ORBIT_RADIUS,
    ],
    spinQuat: [0, 0, 0, 1],
    invSpinQuat: [0, 0, 0, 1],
    spinAngle: 0,
    orbitPhase: EARTH_ORBIT_PHASE_0,
    sun: [...SITE_FRAME_SUN_POSITION],
    moon: [EARTH_POSITION[0] + MOON_ORBIT_RADIUS, EARTH_POSITION[1], EARTH_POSITION[2]],
    seconds: 0,
  };
  const worldAtZero = spawnOnEarth(anchorId, zeroPose);
  const localPos: Vec3 = [
    worldAtZero[0] - zeroPose.center[0],
    worldAtZero[1] - zeroPose.center[1],
    worldAtZero[2] - zeroPose.center[2],
  ];
  const r = Math.hypot(localPos[0], localPos[1], localPos[2]) || 1;
  let normal: Vec3 = [localPos[0] / r, localPos[1] / r, localPos[2] / r];
  // Snap to nearest land. Anchors that fell into an ocean cell would
  // place the village (and the avatar that spawns there) underwater,
  // which is exactly the "I feel I'm in water" symptom. We do a small
  // spiral search around the deterministic normal until landMask >= 0.6.
  normal = snapNormalToLand(normal);
  const ref: Vec3 = Math.abs(normal[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  let rx = ref[1] * normal[2] - ref[2] * normal[1];
  let ry = ref[2] * normal[0] - ref[0] * normal[2];
  let rz = ref[0] * normal[1] - ref[1] * normal[0];
  const rn = Math.hypot(rx, ry, rz) || 1;
  rx /= rn; ry /= rn; rz /= rn;
  const fx = normal[1] * rz - normal[2] * ry;
  const fy = normal[2] * rx - normal[0] * rz;
  const fz = normal[0] * ry - normal[1] * rx;
  const frame = { normal, forward: [fx, fy, fz] as Vec3, right: [rx, ry, rz] as Vec3 };
  _localFrameCache.set(anchorId, frame);
  return frame;
}

/**
 * Live (world-space) site frame for a deterministic anchor id, derived
 * by rotating the cached Earth-local frame by the current spin pose.
 * This is **continuous** as Earth rotates (no threshold ref-axis flips)
 * because the underlying Earth-local frame is frozen and we only apply a
 * smooth quaternion. Use this anywhere a stable tangent basis is needed
 * frame-to-frame (camera rig, movement intent, structure orientation).
 */
export function getLiveSiteFrame(
  anchorId: string,
  pose: EarthPose = getEarthPose(),
): { up: Vec3; forward: Vec3; right: Vec3 } {
  const lf = getEarthLocalSiteFrame(anchorId);
  const up = quatRotate(pose.spinQuat, lf.normal);
  const forward = quatRotate(pose.spinQuat, lf.forward);
  const right = quatRotate(pose.spinQuat, lf.right);
  return { up, forward, right };
}

/**
 * Anchor a tangent-plane offset (tx along right, tz along forward) at the
 * site identified by `anchorId`, projected onto the chosen `shellRadius`,
 * always in the **live Earth frame**. Use this for any structure / pillar
 * / avatar cluster that should stay locked to the planet.
 */
export function anchorOnEarth(
  anchorId: string,
  tx: number,
  tz: number,
  shellRadius: number,
  pose: EarthPose = getEarthPose(),
): { worldPos: Vec3; up: Vec3; forward: Vec3; right: Vec3 } {
  const localFrame = getEarthLocalSiteFrame(anchorId);
  const localPos: Vec3 = [
    localFrame.normal[0] * EARTH_RADIUS + localFrame.right[0] * tx + localFrame.forward[0] * tz,
    localFrame.normal[1] * EARTH_RADIUS + localFrame.right[1] * tx + localFrame.forward[1] * tz,
    localFrame.normal[2] * EARTH_RADIUS + localFrame.right[2] * tx + localFrame.forward[2] * tz,
  ];
  const worldRaw = earthLocalToWorld(localPos, pose);
  const worldPos = projectToShellRadius(worldRaw, pose, shellRadius);
  const dx = worldPos[0] - pose.center[0];
  const dy = worldPos[1] - pose.center[1];
  const dz = worldPos[2] - pose.center[2];
  const r = Math.hypot(dx, dy, dz) || 1;
  const up: Vec3 = [dx / r, dy / r, dz / r];
  const ref: Vec3 = Math.abs(up[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  let rrx = ref[1] * up[2] - ref[2] * up[1];
  let rry = ref[2] * up[0] - ref[0] * up[2];
  let rrz = ref[0] * up[1] - ref[1] * up[0];
  const rrn = Math.hypot(rrx, rry, rrz) || 1;
  rrx /= rrn; rry /= rrn; rrz /= rrn;
  const fwd: Vec3 = [
    up[1] * rrz - up[2] * rry,
    up[2] * rrx - up[0] * rrz,
    up[0] * rry - up[1] * rrx,
  ];
  return { worldPos, up, forward: fwd, right: [rrx, rry, rrz] };
}

// ── Pin writer (per-tick, co-moving) ────────────────────────────────────

/** Cells written by the previous updateEarthPin call — cleared before the next write. */
const _lastPinFlats = new Set<number>();

/**
 * Rewrite Earth's radial basin into pinTemplate at the live `pose.center`.
 * Idempotent: previous-tick Earth cells are cleared first, so the basin
 * tracks Earth as it orbits. The basin shape is rotationally symmetric
 * (radial), so spin doesn't change pinTemplate values — only the center
 * moves. Spin is applied to *bodies* via the co-rotating frame in
 * uqrcPhysics.ts.
 */
export function updateEarthPin(field: Field3D, pose: EarthPose): void {
  const N = field.N;
  if (_lastPinFlats.size > 0) {
    for (const flat of _lastPinFlats) {
      for (let a = 0; a < FIELD3D_AXES; a++) {
        field.pinTemplate[a][flat] = 0;
        field.pinMask[a][flat] = 0;
      }
    }
    _lastPinFlats.clear();
  }

  // Stamp radius in *lattice cells*. Earth (radius EARTH_RADIUS sim units)
  // occupies EARTH_RADIUS / (WORLD_SIZE/N) cells. With WORLD_SCALE applied
  // uniformly to both EARTH_RADIUS and WORLD_SIZE this stays at ≈3 cells
  // — same as before the scale-up, which preserves the basin resolution.
  const cellsPerUnit = N / WORLD_SIZE;
  const stamp = Math.max(1, Math.ceil(EARTH_RADIUS * cellsPerUnit));
  const ei = Math.round(worldToLattice(pose.center[0], N));
  const ej = Math.round(worldToLattice(pose.center[1], N));
  const ek = Math.round(worldToLattice(pose.center[2], N));

  for (let dk = -stamp; dk <= stamp; dk++) {
    for (let dj = -stamp; dj <= stamp; dj++) {
      for (let di = -stamp; di <= stamp; di++) {
        const d2 = di * di + dj * dj + dk * dk;
        const d = Math.sqrt(d2);
        if (d > stamp + 0.5) continue;
        const depth = -EARTH_PIN_AMPLITUDE * Math.exp(-d2 / (stamp * stamp));
        const flat = idx3(ei + di, ej + dj, ek + dk, N);
        for (let a = 0; a < FIELD3D_AXES; a++) {
          const axisVec = a === 0 ? di : a === 1 ? dj : dk;
          const bias = depth * (d > 0 ? axisVec / d : 0);
          writePinTemplate(field, a, flat, bias);
        }
        _lastPinFlats.add(flat);
      }
    }
  }
}

// ── Avatar mass ─────────────────────────────────────────────────────────

/** Default avatar masses. Heavier ⇒ slower, harder to fly off the surface. */
export const AVATAR_MASS: Record<string, number> = {
  rabbit: 1.0,
  human: 1.8,
  heavy: 2.6,
};
export const DEFAULT_AVATAR_MASS = 1.8;

export function getAvatarMass(avatarKind?: string | null): number {
  if (!avatarKind) return DEFAULT_AVATAR_MASS;
  return AVATAR_MASS[avatarKind] ?? DEFAULT_AVATAR_MASS;
}

/**
 * Initial-condition only: place a peer at a deterministic Fibonacci-sphere
 * point on Earth's surface. If a `pose` is supplied the spawn is taken in
 * the *live* Earth frame (slot in Earth-local coords, then rotated by the
 * spin quaternion and offset by the live center) so the body lands on the
 * surface at any wall-clock time, not just t=0.
 */
export function spawnOnEarth(peerId: string, pose?: EarthPose): [number, number, number] {
  const h = hash32(peerId);
  // djb2 of short similar strings ("peer-15", "peer-16") barely changes
  // the high bits, which would cluster every test peer in the same θ.
  // A second salted pass + cheap xorshift mix decorrelates θ and φ so
  // sequential ids spread evenly across the lit hemisphere.
  const mix = (n: number): number => {
    let x = n >>> 0;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17; x >>>= 0;
    x ^= x << 5;  x >>>= 0;
    return x;
  };
  const hMixed = mix(h);
  const h2 = mix(hash32(`${peerId}\u0001sun-bias`));
  // ── Daylight-biased spawn ───────────────────────────────────────────
  // Pick a point on the lit hemisphere: rotate around the subsolar axis
  // by a hash-derived angle θ ∈ [0, 2π), then tilt away from it by a
  // zenith offset φ ∈ [10°, 60°] (mid-morning .. mid-afternoon — never
  // at the subsolar pole, never at the day/night terminator). The result
  // is a unit surface normal in WORLD space that always faces the Sun
  // with comfortable margin.
  // Earth-local anchoring: build the spawn direction against Earth's
  // *zero-spin* sun-frame, then rotate by the live `pose.spinQuat` to
  // place it in world space. This way the same `peerId` always lands on
  // the same patch of soil — the soil rotates *with* the spawn instead
  // of sliding underneath it as Earth spins.
  const center: Vec3 = pose ? pose.center : EARTH_POSITION;
  const sunPos: Vec3 = pose ? pose.sun : SITE_FRAME_SUN_POSITION;
  const sx0 = sunPos[0] - center[0];
  const sy0 = sunPos[1] - center[1];
  const sz0 = sunPos[2] - center[2];
  const sLen = Math.hypot(sx0, sy0, sz0) || 1;
  const sun: Vec3 = [sx0 / sLen, sy0 / sLen, sz0 / sLen];
  // Build an orthonormal basis (sun, e1, e2) so we can parameterise the
  // spawn cone around the subsolar direction.
  const ref: Vec3 = Math.abs(sun[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  let e1x = ref[1] * sun[2] - ref[2] * sun[1];
  let e1y = ref[2] * sun[0] - ref[0] * sun[2];
  let e1z = ref[0] * sun[1] - ref[1] * sun[0];
  const e1n = Math.hypot(e1x, e1y, e1z) || 1;
  e1x /= e1n; e1y /= e1n; e1z /= e1n;
  const e2x = sun[1] * e1z - sun[2] * e1y;
  const e2y = sun[2] * e1x - sun[0] * e1z;
  const e2z = sun[0] * e1y - sun[1] * e1x;
  // Hash → (θ, φ). Two independent salted+mixed hashes.
  const theta = (hMixed / 0x100000000) * Math.PI * 2;
  const phiMin = (10 * Math.PI) / 180;
  const phiMax = (60 * Math.PI) / 180;
  const phi = phiMin + (h2 / 0x100000000) * (phiMax - phiMin);
  const makeCandidate = (thetaValue: number, phiValue: number): Vec3 => {
    const cp = Math.cos(phiValue), sp = Math.sin(phiValue);
    const ct = Math.cos(thetaValue), st = Math.sin(thetaValue);
    return [
      sun[0] * cp + (e1x * ct + e2x * st) * sp,
      sun[1] * cp + (e1y * ct + e2y * st) * sp,
      sun[2] * cp + (e1z * ct + e2z * st) * sp,
    ];
  };
  let bestNormal = makeCandidate(theta, phi);
  let bestScore = getSpawnSurfaceScore(bestNormal);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 1; i < 8; i++) {
    const t = theta + goldenAngle * i;
    const u = fract(h2 / 0x100000000 + i * 0.61803398875);
    const p = phiMin + u * (phiMax - phiMin);
    const candidate = makeCandidate(t, p);
    const score = getSpawnSurfaceScore(candidate);
    if (score > bestScore) {
      bestNormal = candidate;
      bestScore = score;
      if (bestScore > 0.55) break;
    }
  }
  // Now rotate the chosen Earth-local normal into world space via the
  // live spin quaternion. With pose=undefined the identity quat is used
  // (legacy behaviour); with a live pose the spawn point co-rotates with
  // the planet.
  const spinQuat: Quat = pose ? pose.spinQuat : [0, 0, 0, 1];
  const worldNormal = quatRotate(spinQuat, bestNormal);
  // Body center sits at EARTH_RADIUS + BODY_CENTER_HEIGHT so feet land on
  // the surface and the head is ~1.7m up.
  const standR = EARTH_RADIUS + BODY_CENTER_HEIGHT;
  return [
    center[0] + worldNormal[0] * standR,
    center[1] + worldNormal[1] * standR,
    center[2] + worldNormal[2] * standR,
  ];
}

/**
 * Orthonormal surface frame at `pos` relative to Earth's live `pose`.
 * `up` is the outward surface normal; `forward` and `right` are tangent to
 * the sphere. Used by camera and avatar orientation so renders stand
 * upright on the curved surface instead of in world space.
 */
export function getSurfaceFrame(
  pos: [number, number, number],
  pose: EarthPose = getEarthPose(),
): { up: Vec3; forward: Vec3; right: Vec3 } {
  const dx = pos[0] - pose.center[0];
  const dy = pos[1] - pose.center[1];
  const dz = pos[2] - pose.center[2];
  const r = Math.hypot(dx, dy, dz) || 1;
  const up: Vec3 = [dx / r, dy / r, dz / r];
  // Pick a stable reference axis that isn't parallel to `up`.
  const ref: Vec3 = Math.abs(up[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  // right = normalize(ref × up)
  let rx = ref[1] * up[2] - ref[2] * up[1];
  let ry = ref[2] * up[0] - ref[0] * up[2];
  let rz = ref[0] * up[1] - ref[1] * up[0];
  const rn = Math.hypot(rx, ry, rz) || 1;
  rx /= rn; ry /= rn; rz /= rn;
  // forward = up × right
  const fx = up[1] * rz - up[2] * ry;
  const fy = up[2] * rx - up[0] * rz;
  const fz = up[0] * ry - up[1] * rx;
  return { up, forward: [fx, fy, fz], right: [rx, ry, rz] };
}

/**
 * Hard kinematic clamp: ensure `pos` lies on the humanoid standing shell
 * `BODY_SHELL_RADIUS` around the live Earth pose. The shell already
 * includes the tessellation clearance, so feet land on the visible
 * polygonal ground instead of clipping into mesh valleys.
 * A standing person's torso centre does not drift between their feet and
 * head heights; only tangential motion is preserved.
 */
export function clampToEarthSurface(
  pos: [number, number, number],
  pose: EarthPose = getEarthPose(),
): { pos: [number, number, number]; clamped: boolean } {
  const dx = pos[0] - pose.center[0];
  const dy = pos[1] - pose.center[1];
  const dz = pos[2] - pose.center[2];
  const r = Math.hypot(dx, dy, dz);
  const target = BODY_SHELL_RADIUS;
  if (Math.abs(r - target) <= 1e-3) return { pos, clamped: false };
  if (r < 1e-6) {
    return {
      pos: [pose.center[0], pose.center[1] + target, pose.center[2]],
      clamped: true,
    };
  }
  const k = target / r;
  return {
    pos: [
      pose.center[0] + dx * k,
      pose.center[1] + dy * k,
      pose.center[2] + dz * k,
    ],
    clamped: true,
  };
}

/**
 * Project any world-space point onto the live Earth surface with a small
 * optional altitude offset. Useful for boot-time anchoring when a body or
 * camera should begin visibly on the planet even before the basin settles it.
 */
/** Pure observation helper for the debug overlay; never used by physics.
 * If a pose is given, measures from the live center; otherwise from the
 * spawn-time anchor. */
export function radiusFromEarth(pos: [number, number, number], pose?: EarthPose): number {
  const c = pose ? pose.center : EARTH_POSITION;
  return Math.hypot(pos[0] - c[0], pos[1] - c[1], pos[2] - c[2]);
}

/** Render-only proximity test (used by visual layer to decide LOD, not physics). */
export function isOnEarth(pos: [number, number, number], pose?: EarthPose): boolean {
  return radiusFromEarth(pos, pose) <= EARTH_RADIUS + EARTH_ATMOSPHERE;
}

/**
 * Spawn Coherence — single boot transform shared by:
 *   - Canvas camera initial position/orientation (frame 0)
 *   - PhysicsCameraRig first tick (frame 1+)
 *   - self-body initial pos passed to physics.addBody()
 *
 * Derives everything from the same `peerId + live Earth pose` so the
 * first painted frame matches the first physics frame exactly.
 */
export interface EarthSpawnTransform {
  /** Body anchor position on the Earth surface (feet at EARTH_RADIUS). */
  bodyPos: Vec3;
  /** Outward surface normal at the spawn point (camera/body up vector). */
  up: Vec3;
  /** Tangent forward (used to seed yaw basis). */
  forward: Vec3;
  /** Tangent right (= up × forward). */
  right: Vec3;
  /** Camera eye position = bodyPos + up * EYE_LIFT. */
  eyePos: Vec3;
}

export function getEarthSpawnTransform(
  peerId: string,
  pose: EarthPose = getEarthPose(),
): EarthSpawnTransform {
  const bodyPos = spawnOnEarth(peerId, pose);
  const frame = getSurfaceFrame(bodyPos, pose);
  const eyePos: Vec3 = [
    bodyPos[0] + frame.up[0] * EYE_LIFT,
    bodyPos[1] + frame.up[1] * EYE_LIFT,
    bodyPos[2] + frame.up[2] * EYE_LIFT,
  ];
  return { bodyPos, up: frame.up, forward: frame.forward, right: frame.right, eyePos };
}

/** Feet ride this far above the solid ground — an almost unnoticed lift. */
export const FOOT_CUSHION = 0.05;
