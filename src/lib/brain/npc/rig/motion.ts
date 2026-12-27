/**
 * motion — follows a villager between heartbeats. The heartbeat puts it on a
 * new spot eight times a second; this follows those spots at a steady pace, a
 * little over one beat behind, and says how fast it goes, which way it faces and how far
 * through its stride it is. Display only: nothing here moves the villager.
 */

interface Place { tx: number; tz: number; up: number }

export interface Motion {
  /** Drawn place (village tangent metres and height over the ground). */
  tx: number; tz: number; up: number;
  /** Spots still ahead of it, the newest last. */
  ahead: Place[];
  /** The newest spot, when it came, and how far behind it to follow (s). */
  to: Place;
  since: number;
  behind: number;
  /** Speed of the villager itself, from its last two spots (m/s). */
  pace: number;
  /** Speed over the ground (m/s), eased. */
  speed: number;
  /** 0 standing, 1 walking. */
  move: number;
  /** Turn about the vertical in the block's frame (radians), 0 along the village's forward. */
  heading: number;
  /** How far through a stride, 0 to 1. */
  phase: number;
}

/** The walk everybody sees: the routine's own speed (m/s), and how far through a stride that is at this moment. */
export interface SharedStride { speed: number; phase: number }

interface Spot { tx: number; tz: number; up?: number }

/** Further than this in one beat is not walking: it is put there. */
const JUMP_M = 6;
/** Beats a second of the village. */
const BEAT_HZ = 8;
/** It follows this far behind (s): over a beat, and longer when frames are slower than beats. */
const BEHIND_S = 0.16;
const BEHIND_MAX_S = 0.8;
/** How firmly it keeps that distance (per second). */
const HOLD = 4;
/** Slower than this is standing (m/s). */
const STILL = 0.12;

/** Within this share of the routine's speed, a villager is walking its routine. */
const SAME_SPEED = 0.3;

/**
 * The stride of a villager on its routine. It walks at one steady speed on the
 * shared clock, so the clock alone says where in the stride it is: the same on
 * every device, whenever somebody began to watch.
 */
export function sharedStride(speed: number, stride: number, seconds: number): SharedStride {
  const strides = (speed * seconds) / stride;
  return { speed, phase: strides - Math.floor(strides) };
}

/** Share of the way to a target covered in `dt` at `rate` a second. */
export const ease = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

/** Heading that looks along (dtx, dtz). A block's x runs against the tangent plane's right. */
export const headingOf = (dtx: number, dtz: number): number => Math.atan2(-dtx, dtz);

/** `a` turned the short way towards `b` by share `t`. */
export function turnTowards(a: number, b: number, t: number): number {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * t;
}

export function startMotion(at: Spot, heading: number): Motion {
  const spot = () => ({ tx: at.tx, tz: at.tz, up: at.up ?? 0 });
  return { ...spot(), ahead: [], to: spot(), since: -Infinity, behind: BEHIND_S, pace: 0, speed: 0, move: 0, heading, phase: 0 };
}

/**
 * Bring `m` to time `now`, `dt` after the last call. `face` is where to turn
 * when standing. `strideOf` gives the metres of one stride at a speed. A walk
 * at the speed of `shared` keeps step with it.
 */
export function stepMotion(
  m: Motion, spot: Spot, now: number, dt: number, face: Spot | null,
  strideOf: (speed: number) => number, shared: SharedStride | null = null,
): void {
  const up = spot.up ?? 0;
  if (spot.tx !== m.to.tx || spot.tz !== m.to.tz || up !== m.to.up) {
    const step = Math.hypot(spot.tx - m.to.tx, spot.tz - m.to.tz, up - m.to.up);
    const beats = Math.max(1, Math.round(Math.min(1, now - m.since) * BEAT_HZ));
    m.to = { tx: spot.tx, tz: spot.tz, up };
    if (step > JUMP_M) {
      Object.assign(m, m.to);
      m.ahead = [];
      m.pace = 0;
    } else {
      m.ahead.push(m.to);
      // After a rest the time since the last spot says nothing: it has walked one beat.
      m.pace = (step * BEAT_HZ) / (m.move < 0.1 ? 1 : beats);
      m.behind = Math.min(BEHIND_MAX_S, Math.max(BEHIND_S, (m.move < 0.1 ? 1 : beats) * 1.25 / BEAT_HZ));
    }
    m.since = now;
  }

  const routine = shared && Math.abs(m.pace - shared.speed) < shared.speed * SAME_SPEED ? shared : null;
  const pace = routine ? routine.speed : m.pace;
  let left = 0;
  let at: Place = m;
  for (const p of m.ahead) {
    left += Math.hypot(p.tx - at.tx, p.tz - at.tz, p.up - at.up);
    at = p;
  }
  // Steady, with a small push or drag towards the distance it should keep.
  const keep = pace * Math.max(0, m.behind - (now - m.since));
  let go = Math.max(0, pace + HOLD * (left - keep)) * dt;
  let gone = 0;
  let dx = 0;
  let dz = 0;
  while (go > 0 && m.ahead.length > 0) {
    const [p] = m.ahead;
    const d = Math.hypot(p.tx - m.tx, p.tz - m.tz, p.up - m.up);
    const t = d > go ? go / d : 1;
    dx = p.tx - m.tx;
    dz = p.tz - m.tz;
    gone += Math.hypot(dx, dz) * t;
    if (t < 1) {
      m.tx += dx * t;
      m.tz += dz * t;
      m.up += (p.up - m.up) * t;
    } else {
      Object.assign(m, p);
      m.ahead.shift();
    }
    go -= d;
  }

  const goal = m.ahead.length > 0 || now - m.since < m.behind ? pace : 0;
  m.speed += (goal - m.speed) * ease(10, dt);
  const starting = m.move < 0.1;
  m.move += ((goal > STILL ? 1 : 0) - m.move) * ease(9, dt);
  if (m.move < 0.001) m.move = 0;
  // Counted in metres really covered, so a foot on the ground stays there.
  m.phase = (m.phase + gone / strideOf(routine ? routine.speed : m.speed)) % 1;
  if (routine && goal > 0) {
    // Into step at once while the feet still stand, then only small corrections.
    const off = routine.phase - m.phase;
    m.phase += (off - Math.round(off)) * (starting ? 1 : ease(3, dt));
    m.phase -= Math.floor(m.phase);
  }

  if (goal > STILL) {
    if (Math.hypot(dx, dz) > 1e-6) m.heading = turnTowards(m.heading, headingOf(dx, dz), ease(11, dt));
  } else if (face && Math.hypot(face.tx - m.tx, face.tz - m.tz) > 0.05) {
    m.heading = turnTowards(m.heading, headingOf(face.tx - m.tx, face.tz - m.tz), ease(5, dt));
  }
}
