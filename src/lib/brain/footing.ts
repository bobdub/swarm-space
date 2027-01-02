/**
 * footing — ground that is not the Earth's: the Moon, the planets, and The Raven
 * once she carries her own gravity.
 *
 * Everyone in the Brain walks on the Earth unless a footing holds them. A
 * footing is a frame of its own that moves through the world (the Moon on its
 * orbit, a ship in flight), says which way is up inside it, how hard it pulls
 * and where its floor and walls are. The physics steps a walker inside that
 * frame, the camera takes its "up" from it, and avatars are drawn in it, so
 * nobody slides about however fast the frame itself moves or turns.
 *
 * Positions inside a frame are those of a body's centre, as in the physics;
 * `BODY_LIFT_M` takes them to the feet. Frames are given Earth-local, like
 * every deck and boat.
 */
import {
  BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, getEarthPose, quatRotate, type EarthPose, type Vec3,
} from './earth';

/** From the soles to a body's centre (m). */
export const BODY_LIFT_M = BODY_SHELL_RADIUS - EARTH_RADIUS + FOOT_CUSHION;

/** An origin (Earth-local, m) and right-handed unit axes: x right, y up, z back. */
export interface Frame { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 }

/** The Earth's own frame is what everything else is given in. */
export const EARTH_FRAME: Frame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

export interface Footing {
  id: string;
  /** Is it a world: does where it is follow from the pose alone? A ship's place is that of the last step. */
  world?: boolean;
  /** Pull towards the floor (m/s²). */
  gravity: number;
  /** The same at one point of the frame, where it is not alike everywhere. */
  pull?(c: Vec3): number;
  /** The fastest you walk there (m/s), when it is not as on the Earth. */
  pace?: number;
  /** The frame on the physics clock, and as drawn this frame. */
  frame(pose: EarthPose): Frame;
  drawn(pose: EarthPose): Frame;
  /** Does it hold a body whose centre is here (Earth-local)? */
  holds(p: Vec3, pose: EarthPose): boolean;
  /** Which way is up at a point of the frame. */
  up(c: Vec3): Vec3;
  /** How far (m) the feet are above the floor. Below zero: in it. */
  clearance(c: Vec3): number;
  /** Does the ground fall away too steeply between these two places for feet to follow it down? Then you fall. */
  cliff?(from: Vec3, to: Vec3): boolean;
  /** The nearest place a wall lets a body be, or null when none touches it. */
  confine?(c: Vec3, radius: number): Vec3 | null;
  /** How far (0..1) a camera may pull back from `from` towards `to`. */
  reach?(from: Vec3, to: Vec3): number;
  /** Is a body at `from` in a room too small for a camera at `back`? See `DeckSurface.closeUp`. */
  closeUp?(from: Vec3, back: Vec3, held: boolean): boolean;
  /** Which way a view in it is measured from, when it has a front. */
  ahead?: Vec3;
  /** Is this body carried by it, even while the Earth's gravity still holds them? */
  carries?(bodyId: string): boolean;
}

/** The first that holds a body wins, so a ship standing on the Moon comes before the Moon. */
const footings: Footing[] = [];

export function registerFooting(f: Footing, first = false): () => void {
  if (first) footings.unshift(f);
  else footings.push(f);
  return () => {
    const i = footings.indexOf(f);
    if (i >= 0) footings.splice(i, 1);
  };
}

/** What holds a body centred at `p` (Earth-local), or null on the Earth. */
export function footingAt(p: Vec3, pose: EarthPose = getEarthPose()): Footing | null {
  return footings.find((f) => f.holds(p, pose)) ?? null;
}
export const footingById = (id: string | undefined): Footing | null => (id ? footings.find((f) => f.id === id) ?? null : null);
/** The frame a body is drawn in: what holds it, or what carries it through the air. */
export function carrierOf(bodyId: string, held: string | undefined): Footing | null {
  return footingById(held) ?? footings.find((f) => f.carries?.(bodyId)) ?? null;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Earth-local direction ↔ frame direction. */
export const dirToFrame = (f: Frame, v: Vec3): Vec3 => [dot(v, f.x), dot(v, f.y), dot(v, f.z)];
export const dirFromFrame = (f: Frame, v: Vec3): Vec3 =>
  [0, 1, 2].map((i) => f.x[i] * v[0] + f.y[i] * v[1] + f.z[i] * v[2]) as Vec3;
/** Earth-local point ↔ frame point. */
export const toFrame = (f: Frame, p: Vec3): Vec3 => dirToFrame(f, [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]]);
export function fromFrame(f: Frame, c: Vec3): Vec3 {
  const d = dirFromFrame(f, c);
  return [f.origin[0] + d[0], f.origin[1] + d[1], f.origin[2] + d[2]];
}

export function worldToEarthLocal(p: readonly number[], pose: EarthPose): Vec3 {
  return quatRotate(pose.invSpinQuat, [p[0] - pose.center[0], p[1] - pose.center[1], p[2] - pose.center[2]]);
}
export function earthLocalPointToWorld(p: Vec3, pose: EarthPose): Vec3 {
  const w = quatRotate(pose.spinQuat, p);
  return [w[0] + pose.center[0], w[1] + pose.center[1], w[2] + pose.center[2]];
}

// ── Walking on it ───────────────────────────────────────────────────

/** How much of a push is left with nothing under your feet. */
const AIR_PUSH = 0.25;
/** Going down a slope, feet this close above the ground stay on it (m). */
const STICK_M = 0.3;

export interface Walker { at: Vec3; vel: Vec3; airborne: boolean }
/** `hit`: how fast (m/s) the feet came down, on the step that ends a jump or a fall. */
export interface Walked extends Walker { hit?: number }

/** How a player pushes: which way (frame axes, 1 is full tilt), how hard and against what drag (m/s², 1/s), and up to what speed (m/s). */
export interface Push { wish: Vec3; push: number; drag: number; pace: number }

/** One physics step inside a footing. Returns the walker's new state. */
export function walkOn(f: Footing, w: Walker, p: Push, dt: number, radius: number): Walked {
  const up = f.up(w.at);
  let rise = dot(w.vel, up);
  const standing = !w.airborne && f.clearance(w.at) < STICK_M;
  const over = dot(p.wish, up);
  const wish = [0, 1, 2].map((i) => p.wish[i] - up[i] * over) as Vec3;
  const size = Math.hypot(...wish);
  let flat = [0, 1, 2].map((i) => w.vel[i] - up[i] * rise) as Vec3;
  // Idle feet stand still; in the air you keep what you had.
  if (size < 0.05) flat = standing ? [0, 0, 0] : flat;
  else {
    const grip = standing ? 1 : AIR_PUSH;
    flat = flat.map((v, i) => v + (wish[i] * p.push - v * p.drag) * grip * dt) as Vec3;
    const speed = Math.hypot(...flat);
    const most = p.pace * Math.min(2, Math.max(1, size));
    if (speed > most) flat = flat.map((v) => (v * most) / speed) as Vec3;
  }
  rise = standing ? 0 : rise - (f.pull?.(w.at) ?? f.gravity) * dt;
  let at = [0, 1, 2].map((i) => w.at[i] + (flat[i] + up[i] * rise) * dt) as Vec3;
  const fixed = f.confine?.(at, radius);
  if (fixed) at = fixed;
  // The floor is solid; feet that were on it follow it down a slope.
  let airborne = w.airborne || !standing;
  const h = f.clearance(at);
  let hit: number | undefined;
  if (h > 0 && standing && f.cliff?.(w.at, at)) airborne = true;
  if (h <= 0 ? rise <= 0 || h < -0.02 : !airborne && h < STICK_M) {
    if (!standing) hit = Math.max(0, -rise);
    const u = f.up(at);
    at = [at[0] - u[0] * h, at[1] - u[1] * h, at[2] - u[2] * h];
    rise = 0;
    airborne = false;
  }
  return { at, vel: [0, 1, 2].map((i) => flat[i] + up[i] * rise) as Vec3, airborne, hit };
}
