/**
 * pose — turns a body plan, a stride and an act into the turn of every joint.
 * Pure: it reads no store and no clock of its own.
 *
 * Joints are numbered hips, trunk, head, eyelids, then four for each limb of
 * the plan in its order: upper bone, lower bone, hand or foot, fingers or toes.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { BodyPlan, LimbPlan } from './bodyPlan';
import { actPose, blankAct, mixActs, type ActInput, type ActPose } from './acts';
import { footStep, hipHeight, solveGait, solveLeg, type FootStep, type Gait, type LegAngles } from './gait';

export const HIPS = 0;
export const TRUNK = 1;
export const HEAD = 2;
export const LIDS = 3;
const FIRST_LIMB = 4;
const PER_LIMB = 4;
/** Number of the first joint of limb `i`. */
export const limbJoint = (i: number): number => FIRST_LIMB + i * PER_LIMB;
export const jointCount = (plan: BodyPlan): number => FIRST_LIMB + plan.limbs.length * PER_LIMB;

/** How far the lids turn to shut (radians). */
const LID_TURN = 1.75;
/** The head turns this far to each side, and up or down (radians). */
export const HEAD_YAW = 1.1;
export const HEAD_PITCH = 0.45;

export interface PoseInput {
  /** Speed over the ground (m/s), and how far through a stride (0 to 1). */
  speed: number;
  phase: number;
  /** 0 standing at the act, 1 walking. */
  move: number;
  now: ActInput;
  /** What it was doing before, while `mix` runs from 0 to 1. */
  before: ActInput | null;
  mix: number;
  /** Shared clock, moved on by the villager's own offset. */
  seconds: number;
  /** Where it wants to look, from straight ahead (radians): left is positive, down is positive. */
  lookYaw: number;
  lookPitch: number;
  /** On a unicycle. */
  ride?: Ride;
}

/** A unicycle under a body: how far on it is (0 to 1), and its measures (m). */
export interface Ride {
  on: number;
  /** Height of the hips in the seat, of the hub, and length of a crank. */
  hipY: number;
  hubY: number;
  crank: number;
  /** How far the wheel has turned (radians), forward. At 0 the left pedal is in front. */
  angle: number;
}

export interface Pose {
  /** The hips' place (m). */
  hips: Vector3;
  turns: Quaternion[];
  /** Chest filled by a breath, −1 to 1. */
  breath: number;
  /** Forward tilt of something carried upright (radians). */
  tilt: number;
  gait: Gait;
}

export function blankPose(plan: BodyPlan): Pose {
  return {
    hips: new Vector3(0, plan.hipY, 0),
    turns: Array.from({ length: jointCount(plan) }, () => new Quaternion()),
    breath: 0,
    tilt: 0,
    gait: solveGait(plan, 0),
  };
}

const BLINK_SLOT_S = 3.6;
const BLINK_S = 0.17;

/** An even hash of an integer to [0, 1). */
function unit(n: number): number {
  let h = Math.imul(n ^ (n >>> 16), 0x45d9f3b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

/** How shut the eyes are in a blink, 0 to 1: once in every few seconds, at a moment the clock decides. */
export function blinkAt(seconds: number): number {
  const slot = Math.floor(seconds / BLINK_SLOT_S);
  const t = seconds - slot * BLINK_SLOT_S - unit(slot) * (BLINK_SLOT_S - BLINK_S);
  return t <= 0 || t >= BLINK_S ? 0 : Math.sin((t / BLINK_S) * Math.PI);
}

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const q = new Quaternion();
const basis = new Matrix4();
const to = new Vector3();
const bend = new Vector3();
const upper = new Vector3();
const lower = new Vector3();
const side = new Vector3();
const front = new Vector3();
const up = new Vector3();

/**
 * Bend an arm so its wrist comes to `target` (from the shoulder, trunk frame),
 * the elbow falling down and a little out. Returns how far the elbow folds.
 */
export function reach(arm: LimbPlan, target: Vector3, shoulder: Quaternion): number {
  const { upper: a, lower: b } = arm;
  const least = Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(arm.maxFold));
  to.copy(target);
  const far = to.length();
  if (far < 1e-6) to.set(0, -1, 0); else to.divideScalar(far);
  const d = Math.min((a + b) * 0.9995, Math.max(least, far));
  bend.set(arm.side * 0.3, -1, -0.35);
  bend.addScaledVector(to, -bend.dot(to));
  if (bend.lengthSq() < 1e-6) bend.set(arm.side, 0, 0).addScaledVector(to, -arm.side * to.x);
  bend.normalize();
  const cos = Math.min(1, Math.max(-1, (a * a + d * d - b * b) / (2 * a * d)));
  upper.copy(to).multiplyScalar(cos).addScaledVector(bend, Math.sqrt(1 - cos * cos));
  lower.copy(to).multiplyScalar(d).addScaledVector(upper, -a).divideScalar(b);
  // The bone hangs along −y and folds towards +z.
  front.copy(lower).addScaledVector(upper, -lower.dot(upper));
  if (front.lengthSq() < 1e-8) front.copy(bend).negate();
  front.normalize();
  up.copy(upper).negate();
  side.crossVectors(up, front);
  shoulder.setFromRotationMatrix(basis.makeBasis(side, up, front));
  return Math.acos(Math.min(1, Math.max(-1, upper.dot(lower))));
}

const actNow = blankAct();
const actBefore = blankAct();
const act: ActPose = blankAct();
const step: FootStep = { z: 0, y: 0, pitch: 0, grounded: true };
const angles: LegAngles = { hip: 0, knee: 0, ankle: 0 };
const wrist = new Vector3();
const mixed = (a: number, b: number, t: number) => a + (b - a) * t;
const bound = (v: number, m: number) => Math.max(-m, Math.min(m, v));

export function poseBody(out: Pose, plan: BodyPlan, input: PoseInput): Pose {
  const { phase, move, seconds } = input;
  const gait = solveGait(plan, input.speed);
  out.gait = gait;
  const ride = input.ride?.on ? input.ride : null;
  const on = ride?.on ?? 0;
  const run = Math.min(1, gait.froude) * move * (1 - on);

  actPose(actNow, plan, input.now);
  if (input.before && input.mix < 1) {
    const t = input.mix * input.mix * (3 - 2 * input.mix);
    mixActs(act, actPose(actBefore, plan, input.before), actNow, t);
  } else {
    Object.assign(act, actNow);
  }

  const breath = Math.sin((seconds / (3.8 - 1.6 * run)) * Math.PI * 2);
  out.breath = breath;
  out.tilt = mixed(act.tilt, 0.1, move);

  // Hips and trunk. Hips swing towards the leg that goes ahead, shoulders against them.
  const swing = Math.cos(phase * Math.PI * 2);
  const hipYaw = -0.1 * swing * move * (1 - on);
  const hipY = mixed(mixed(act.hipY, hipHeight(gait, phase), move), ride?.hipY ?? 0, on);
  out.hips.set(0, hipY, act.hipZ * (1 - move));
  out.turns[HIPS].identity();
  const lean = mixed(act.lean, 0.05 + 0.16 * run, move);
  const twist = mixed(act.twist, -hipYaw * 1.4, move);
  out.turns[TRUNK].setFromAxisAngle(Y, twist).multiply(q.setFromAxisAngle(X, lean + 0.008 * breath));

  // The head stays level over a leaning trunk, then turns to what it heeds.
  const heed = mixed(act.heed, 0.6, move);
  const yaw = bound(input.lookYaw * heed - twist, HEAD_YAW);
  const nod = mixed(act.nod, 0, move) + bound(input.lookPitch, HEAD_PITCH) * heed;
  out.turns[HEAD].setFromAxisAngle(Y, yaw).multiply(q.setFromAxisAngle(X, nod - lean * 0.75));
  const shut = Math.max(act.shut * (1 - move), blinkAt(seconds));
  out.turns[LIDS].setFromAxisAngle(X, shut * LID_TURN);

  plan.limbs.forEach((l, i) => {
    const j = limbJoint(i);
    const p = phase + l.phase;
    if (l.kind === 'leg') {
      footStep(gait, p, step);
      // Standing feet stay on their own spot while the hips move over them.
      let z = mixed(act.footZ - act.hipZ, step.z, move);
      let y = mixed(act.footY, step.y, move);
      const pitch = step.pitch * move * (1 - on);
      if (ride) {
        z = mixed(z, l.side * ride.crank * Math.cos(ride.angle), on);
        y = mixed(y, ride.hubY - l.side * ride.crank * Math.sin(ride.angle), on);
      }
      solveLeg(l, hipY, z, y, pitch, angles);
      out.turns[j].setFromAxisAngle(X, angles.hip);
      out.turns[j + 1].setFromAxisAngle(X, angles.knee);
      out.turns[j + 2].setFromAxisAngle(X, angles.ankle);
      // Toes lie flat while the heel comes up.
      out.turns[j + 3].setFromAxisAngle(X, step.grounded ? -Math.max(0, pitch) : -Math.max(0, pitch) * 0.4);
      return;
    }
    const right = l.side === -1;
    const holds = right && input.now.holds;
    const A = l.upper + l.lower;
    const gone = Math.cos(p * Math.PI * 2) * (0.38 + 0.4 * run) * (holds ? 0.45 : 1) + (holds ? 0.45 : 0.32 * run);
    const long = A * (0.95 - 0.24 * run - (holds ? 0.1 : 0));
    wrist.set(
      mixed(right ? act.rx : act.lx, l.side * 0.09 * A, move),
      mixed(right ? act.ry : act.ly, -Math.cos(gone) * long, move),
      mixed(right ? act.rz : act.lz, Math.sin(gone) * long, move),
    );
    // Arms out to the sides for balance.
    if (ride) wrist.set(mixed(wrist.x, l.side * 0.55 * A, on), mixed(wrist.y, -0.68 * A, on), mixed(wrist.z, 0.25 * A, on));
    const fold = reach(l, wrist, out.turns[j]);
    out.turns[j + 1].setFromAxisAngle(X, -fold);
    out.turns[j + 2].setFromAxisAngle(X, right ? act.wrist * (1 - move) : 0);
    const grip = holds ? 1 : mixed(right ? act.rGrip : act.lGrip, 0.35 + 0.4 * run, move);
    // The palms face inward, so that is where the fingers close.
    out.turns[j + 3].setFromAxisAngle(Z, -l.side * 1.7 * grip);
  });
  return out;
}
