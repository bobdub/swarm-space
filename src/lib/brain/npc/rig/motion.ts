/**
 * motion — follows a villager between heartbeats. The heartbeat puts it on a
 * new spot eight times a second; this glides from each spot to the next, one
 * beat behind, and says how fast it goes, which way it faces and how far
 * through its stride it is. Display only: nothing here moves the villager.
 */

export interface Motion {
  /** Drawn place (village tangent metres and height over the ground). */
  tx: number; tz: number; up: number;
  from: { tx: number; tz: number; up: number };
  to: { tx: number; tz: number; up: number };
  /** When the last new spot came, and how long to take getting there (s). */
  since: number;
  span: number;
  /** Speed over the ground (m/s), eased. */
  speed: number;
  /** 0 standing, 1 walking. */
  move: number;
  /** Turn about the vertical in the block's frame (radians), 0 along the village's forward. */
  heading: number;
  /** How far through a stride, 0 to 1. */
  phase: number;
}

interface Spot { tx: number; tz: number; up?: number }

/** Further than this in one beat is not walking: it is put there. */
const JUMP_M = 6;
/** A beat is 0.125 s; a little longer keeps the glide from stopping between two. */
const SLACK = 1.12;
const SPAN_MIN = 0.09;
const SPAN_MAX = 0.35;
/** Slower than this is standing (m/s). */
const STILL = 0.12;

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
  return { ...spot(), from: spot(), to: spot(), since: -Infinity, span: SPAN_MIN, speed: 0, move: 0, heading, phase: 0 };
}

/**
 * Bring `m` to time `now`, `dt` after the last call. `face` is where to turn
 * when standing. `strideOf` gives the metres of one stride at a speed.
 */
export function stepMotion(m: Motion, spot: Spot, now: number, dt: number, face: Spot | null, strideOf: (speed: number) => number): void {
  const up = spot.up ?? 0;
  if (spot.tx !== m.to.tx || spot.tz !== m.to.tz || up !== m.to.up) {
    if (Math.hypot(spot.tx - m.tx, spot.tz - m.tz, up - m.up) > JUMP_M) {
      m.from = { tx: spot.tx, tz: spot.tz, up };
      m.speed = 0;
    } else {
      m.from = { tx: m.tx, tz: m.tz, up: m.up };
    }
    m.to = { tx: spot.tx, tz: spot.tz, up };
    m.span = Math.min(SPAN_MAX, Math.max(SPAN_MIN, now - m.since)) * SLACK;
    m.since = now;
  }
  const t = Math.min(1, (now - m.since) / m.span);
  const { tx, tz } = m;
  m.tx = m.from.tx + (m.to.tx - m.from.tx) * t;
  m.tz = m.from.tz + (m.to.tz - m.from.tz) * t;
  m.up = m.from.up + (m.to.up - m.from.up) * t;

  const leg = Math.hypot(m.to.tx - m.from.tx, m.to.tz - m.from.tz);
  const goal = now - m.since > m.span * 1.5 ? 0 : leg / m.span;
  m.speed += (goal - m.speed) * ease(10, dt);
  m.move += ((goal > STILL ? 1 : 0) - m.move) * ease(9, dt);
  if (m.move < 0.001) m.move = 0;
  // Counted in metres really covered, so a foot on the ground stays there.
  const gone = Math.hypot(m.tx - tx, m.tz - tz);
  if (gone < JUMP_M) m.phase = (m.phase + gone / strideOf(m.speed)) % 1;

  if (goal > STILL) m.heading = turnTowards(m.heading, headingOf(m.to.tx - m.from.tx, m.to.tz - m.from.tz), ease(11, dt));
  else if (face && Math.hypot(face.tx - m.tx, face.tz - m.tz) > 0.05) {
    m.heading = turnTowards(m.heading, headingOf(face.tx - m.tx, face.tz - m.tz), ease(5, dt));
  }
}
