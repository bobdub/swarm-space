/**
 * spacewalk — out of the back of The Raven in space, on a rope. The rope is
 * made fast to a ring beside the stern door. Out there nothing weighs
 * anything: you push off whichever way you look, drift on, and are brought up
 * gently at the rope's end. Hold the rope and you haul yourself back in.
 *
 * Positions are a player's feet in the ship frame, so whoever is out goes
 * wherever she goes.
 */
import type { Vec3 } from '@/lib/brain/earth';
import { CEILING, HOME_BUTTON, STERN_Z, WALL_T } from './shipLayout';

/** The ring the rope is made fast to, outside the stern wall. */
export const ROPE_RING: Vec3 = [HOME_BUTTON.x, 1.2, STERN_Z + WALL_T + 0.12];
/** How long the rope is (m), and where on you it is tied, above the feet. */
export const ROPE_M = 16;
export const ROPE_TIED_Y = 1.05;
/** Where you stand once you are back aboard. */
export const REBOARD_SPOT = { x: 1.2, y: 0, z: STERN_Z - 1.3 } as const;

/** Nearer the stern than this (m) you are not let: it is a wall. */
const OFF_STERN_M = 1.2;
/** Out of the door (m/s), and how hard you push (m/s²), how fast you get, how soon you stop (1/s). */
const OUT_MS = 4.5;
const PUSH = 3.2;
const FASTEST = 3.5;
const DRAG = 0.45;
/** Hand over hand along the rope (m/s), and near enough to the ring to climb in (m). */
const HAUL_MS = 4;
const ABOARD_M = 2;
/** The rope is held at least this long (s), so a stray tap by the door does nothing. */
const HOLD_S = 0.6;
/** The tail feathers over the stern: out of the way of heads and feet. */
const TAIL = { x: 4, y0: CEILING - 1.4, y1: CEILING + 1.4, z: STERN_Z + 6.6 };

export interface Rope { at: Vec3; vel: Vec3; /** How long the rope has been held (s). */ held: number }

/** From the ring to where the rope is tied on someone. */
const line = (at: Vec3): Vec3 => [at[0] - ROPE_RING[0], at[1] + ROPE_TIED_Y - ROPE_RING[1], at[2] - ROPE_RING[2]];
export const ropeOut = (at: Vec3): number => Math.hypot(...line(at));
/** Could someone be here on a rope? A little slack for news that comes late. */
export const inRopeReach = (x: number, y: number, z: number): boolean => z > STERN_Z + 0.2 && ropeOut([x, y, z]) <= ROPE_M + 1.5;

/** Just through the door, on your way out. */
export const pushedOff = (): Rope => ({ at: [HOME_BUTTON.x, 0.1, STERN_Z + 1.6], vel: [-0.3, 0.35, OUT_MS], held: 0 });

/**
 * One step out there. `push` is which way and how hard (1 is full tilt), `haul`
 * while the rope is held. True once you are near enough to be aboard.
 */
export function stepRope(r: Rope, push: Vec3, haul: boolean, dt: number): boolean {
  const from = line(r.at);
  const out = Math.hypot(...from);
  r.held = haul ? r.held + dt : 0;
  if (haul) {
    if (out < ABOARD_M && r.held >= HOLD_S) return true;
    r.vel = from.map((v) => (out < ABOARD_M ? 0 : (-v / out) * HAUL_MS)) as Vec3;
  } else {
    r.vel = r.vel.map((v, i) => v + (push[i] * PUSH - v * DRAG) * dt) as Vec3;
    const speed = Math.hypot(...r.vel);
    const most = Math.max(FASTEST, speed - 2 * dt);
    if (speed > most) r.vel = r.vel.map((v) => (v * most) / speed) as Vec3;
  }
  const at = r.at.map((v, i) => v + r.vel[i] * dt) as Vec3;
  if (at[2] < STERN_Z + OFF_STERN_M) {
    at[2] = STERN_Z + OFF_STERN_M;
    r.vel[2] = Math.max(0, r.vel[2]);
  }
  if (!haul && Math.abs(at[0]) < TAIL.x && at[2] < TAIL.z && at[1] > TAIL.y0 && at[1] < TAIL.y1) {
    // The nearest way out from among the feathers: down, up or back.
    const ways = [at[1] - TAIL.y0, TAIL.y1 - at[1], TAIL.z - at[2]];
    const way = ways.indexOf(Math.min(...ways));
    if (way === 2) { at[2] = TAIL.z; r.vel[2] = Math.max(0, r.vel[2]); }
    else { at[1] = way ? TAIL.y1 : TAIL.y0; r.vel[1] = way ? Math.max(0, r.vel[1]) : Math.min(0, r.vel[1]); }
  }
  const now = line(at);
  const far = Math.hypot(...now);
  if (far > ROPE_M) {
    // The rope is taut: no further, and none of the speed that would take you there.
    const n = now.map((v) => v / far) as Vec3;
    const off = r.vel[0] * n[0] + r.vel[1] * n[1] + r.vel[2] * n[2];
    for (let i = 0; i < 3; i++) {
      at[i] -= n[i] * (far - ROPE_M);
      if (off > 0) r.vel[i] -= n[i] * off;
    }
  }
  r.at = at;
  return false;
}
