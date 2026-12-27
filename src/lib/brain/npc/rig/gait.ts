/**
 * gait — how a body of given legs walks at a given speed. No clips: stride,
 * time on the ground, bob and every foot's path follow from leg length,
 * gravity, mass and speed.
 *
 * Animals of any size that move at the same Froude number, v² / (g · leg),
 * move alike (Alexander's dynamic similarity): long legs take long, slow
 * strides, short ones patter, and past about 1 a walk turns into a run.
 *
 * The stride is counted in metres walked, never in seconds, so a foot on the
 * ground stays where it was put, whatever the speed does.
 */
import type { BodyPlan, LimbPlan } from './bodyPlan';

const G = 9.81;
/** Longest share of its full length a leg stretches to, so the knee never locks. */
const STRETCH = 0.985;
/** How high the heel comes up before the foot leaves the ground, and the toes before the heel lands (radians). */
const TOE_OFF = 0.75;
const HEEL_STRIKE = 0.32;
/** Where the foot turns: the ball ahead of the ankle and the heel behind it, as shares of its length. */
export const BALL = 0.52;
export const HEEL = 0.24;

export interface Gait {
  froude: number;
  /** Metres walked in one full stride of every leg. */
  stride: number;
  /** Share of the stride each foot is on the ground. */
  duty: number;
  /** Height the hips ride at (m). */
  hipY: number;
  /** How far they move up and down from there; negative when they are lowest over the foot, as in a run. */
  bob: number;
  /** Highest the swinging foot is lifted (m). */
  lift: number;
}

/** Full length of a leg from hip to sole. */
export const legLength = (l: LimbPlan): number => l.upper + l.lower + l.ankle;

export function solveGait(plan: BodyPlan, speed: number): Gait {
  let leg = Infinity;
  let reach = Infinity;
  let ankle = 0;
  for (const l of plan.limbs) {
    if (l.kind !== 'leg') continue;
    leg = Math.min(leg, legLength(l));
    reach = Math.min(reach, (l.upper + l.lower) * STRETCH);
    ankle = Math.max(ankle, l.ankle);
  }
  if (!Number.isFinite(leg)) return { froude: 0, stride: 1, duty: 1, hipY: plan.hipY, bob: 0, lift: 0 };
  const froude = (speed * speed) / (G * leg);
  const run = Math.min(1, froude);
  // A heavier trunk keeps its feet down longer and is thrown less high.
  const duty = Math.min(0.68, 0.65 * (1 + froude) ** -0.45 * plan.heft ** 0.15);
  // No leg may be asked to step further than it reaches with the hips at a comfortable height.
  const longest = (2 * reach * 0.62) / duty;
  const stride = Math.min(longest, Math.max(0.5, 2.3 * froude ** 0.3) * leg);
  const half = (duty * stride) / 2;
  const top = Math.sqrt(Math.max(0, reach * reach - half * half)) + ankle;
  const bob = ((0.022 * (1 - run) - 0.03 * run) * leg) / plan.heft;
  return { froude, stride, duty, hipY: Math.min(plan.hipY, top) - Math.abs(bob), bob, lift: leg * (0.09 + 0.2 * run) };
}

/** Height of the hips at `phase`: twice up and down in a stride, once for each step of a pair. */
export function hipHeight(gait: Gait, phase: number): number {
  // The leg of phase 0 is halfway through its time on the ground at duty / 2.
  return gait.hipY + gait.bob * Math.cos((phase - gait.duty / 2) * Math.PI * 4);
}

export interface FootStep {
  /** The sole's place under the hip when flat (m, forward), and its height. */
  z: number;
  y: number;
  /** Tilt of the foot: positive with the toes down and the heel up. */
  pitch: number;
  grounded: boolean;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Where a leg's foot is at `phase` of the stride (0 as it lands). */
export function footStep(gait: Gait, phase: number, out: FootStep = { z: 0, y: 0, pitch: 0, grounded: true }): FootStep {
  const p = phase - Math.floor(phase);
  const half = (gait.duty * gait.stride) / 2;
  if (p < gait.duty) {
    const t = p / gait.duty;
    out.grounded = true;
    out.y = 0;
    // The ground carries it back exactly as fast as the body moves on.
    out.z = half - p * gait.stride;
    out.pitch = t < 0.18 ? -HEEL_STRIKE * (1 - t / 0.18) : t > 0.62 ? TOE_OFF * smooth((t - 0.62) / 0.38) : 0;
    return out;
  }
  const t = (p - gait.duty) / (1 - gait.duty);
  out.grounded = false;
  out.z = -half + 2 * half * smooth(t);
  out.y = gait.lift * Math.sin(Math.PI * t) ** 1.5;
  out.pitch = TOE_OFF + (-HEEL_STRIKE - TOE_OFF) * smooth(t);
  return out;
}

export interface LegAngles { hip: number; knee: number; ankle: number }

/**
 * Hip, knee and ankle turns (about +x) that put the foot of `leg` at `z`, `y`
 * under a hip `hipY` high, tilted by `pitch`. A tilted foot turns on its ball
 * or its heel, whichever is down, so that point stays put.
 */
export function solveLeg(leg: LimbPlan, hipY: number, z: number, y: number, pitch: number, out: LegAngles): LegAngles {
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  // From the point it turns on (pz ahead of the ankle, on the sole) back up to the ankle.
  const pz = pitch > 0 ? BALL * leg.end : -HEEL * leg.end;
  const az = z + pz + (leg.ankle * s - pz * c);
  const ay = y + (leg.ankle * c + pz * s);
  const down = hipY - ay;
  const { upper: a, lower: b } = leg;
  const far = Math.hypot(az, down);
  const least = Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(leg.maxFold));
  const d = Math.min((a + b) * 0.9995, Math.max(least, far));
  const cosHip = (a * a + d * d - b * b) / (2 * a * d);
  const cosKnee = (a * a + b * b - d * d) / (2 * a * b);
  out.hip = -(Math.atan2(az, down) + Math.acos(Math.max(-1, Math.min(1, cosHip))));
  out.knee = Math.PI - Math.acos(Math.max(-1, Math.min(1, cosKnee)));
  out.ankle = pitch - out.hip - out.knee;
  return out;
}
