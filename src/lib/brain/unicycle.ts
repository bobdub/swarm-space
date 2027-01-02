/**
 * unicycle: how one wheel rolls and is steered, as plain arithmetic.
 *
 * The rider is the same body with the same legs. `uqrcPhysics` gives it the
 * same push over the same mass as a walker's; what differs is what a wheel
 * does with it. It loses less to the ground than feet do, so it goes faster
 * and coasts. It only rolls the way it points, so it has to be turned. And on
 * a slope gravity pulls it along. Nothing here is a speed of its own.
 *
 * Imports nothing: the physics and the catalogs both read it as they load.
 */
export type V3 = [number, number, number];

/** The prefab it is built as. */
export const UNICYCLE_ID = 'ride_unicycle';
export function isUnicycle(prefabId: string | null | undefined): boolean {
  return prefabId === UNICYCLE_ID;
}

/** Rolling loss per second, where a walker's is `GAMMA_BASE` (1.2). */
export const ROLL_DRAG = 0.9;
/** Slower than this (m/s) with the feet still, the rider holds it where it is. */
export const HOLD_SPEED = 0.5;
/** The farthest the rider leans into a turn: g·tan(lean) is all the sideways pull there is. */
const MAX_LEAN = (50 * Math.PI) / 180;
/** The quickest a standing rider twists round (rad/s). */
const MAX_TWIST = 5;
const G = 9.81;

/** A wheel under a body. The tick writes it; renderers read it. */
export interface Wheel {
  /** Where it points, Earth-local, so it stays put as the Earth turns. */
  heading: V3 | null;
  /** On its wheel now. False afloat, down a hole and off the Earth, where it is carried. */
  rolling: boolean;
  /** Along the heading, m/s; backwards is negative. */
  speed: number;
  /** Lean ahead and into the turn (towards up × heading), radians. */
  pitch: number;
  roll: number;
}

export const newWheel = (): Wheel => ({ heading: null, rolling: false, speed: 0, pitch: 0, roll: 0 });

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** `v` flattened onto the ground whose up is `up`, as a direction; null when nothing is left of it. */
export function alongGround(v: V3, up: V3): V3 | null {
  const k = dot(v, up);
  const f: V3 = [v[0] - k * up[0], v[1] - k * up[1], v[2] - k * up[2]];
  const l = Math.hypot(...f);
  return l > 1e-6 ? [f[0] / l, f[1] / l, f[2] / l] : null;
}

/**
 * One step of steering. `wish` is the player's push over the ground, `back`
 * says it is a pull backwards, which a fixed wheel answers by braking and then
 * rolling back without turning round. `pedal` is the push left along the wheel.
 */
export function steerWheel(
  heading: V3, up: V3, wish: V3, back: boolean, speed: number, dt: number,
): { heading: V3; pedal: number; turn: number } {
  const size = Math.hypot(...wish);
  const dir = size > 0.05 ? alongGround(wish, up) : null;
  if (!dir) return { heading, pedal: 0, turn: 0 };
  const sign = back ? -1 : 1;
  const side = cross(up, heading);
  const angle = Math.atan2(sign * dot(side, dir), sign * dot(heading, dir));
  const most = Math.min(MAX_TWIST, (G * Math.tan(MAX_LEAN)) / Math.max(0.1, Math.abs(speed)));
  const turn = Math.max(-most, Math.min(most, angle * 8));
  const c = Math.cos(turn * dt), s = Math.sin(turn * dt);
  const next = alongGround([
    heading[0] * c + side[0] * s, heading[1] * c + side[1] * s, heading[2] * c + side[2] * s,
  ], up) ?? heading;
  return { heading: next, pedal: sign * size * Math.cos(angle), turn };
}

/** Gravity's pull along the wheel (m/s²) where the ground climbs `rise` metres in each metre ahead. */
export function slopePull(rise: number): number {
  return -G * Math.sin(Math.atan(rise));
}

/** The lean that balances an acceleration: a rider falls over at any other. */
export function balanceLean(accel: number): number {
  return Math.atan(Math.max(-1.2, Math.min(1.2, accel / G)));
}
