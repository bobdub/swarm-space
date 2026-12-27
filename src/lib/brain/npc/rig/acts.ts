/**
 * acts — what a body is doing when it stands still, as places for its hands,
 * hips and feet. `pose.ts` bends the limbs to reach them, so the same act
 * fits a child, an adult or another body altogether.
 *
 * Every movement runs on the shared clock (`seconds`), so two people watching
 * the same villager see the same stroke.
 */
import type { BodyPlan, LimbPlan } from './bodyPlan';

export type Act =
  | 'stand' | 'talk' | 'chop' | 'work' | 'pick' | 'hunt' | 'fish' | 'scoop'
  | 'sit' | 'eat' | 'sleep' | 'serve' | 'play';

/** Everything an act decides. All plain numbers, so two acts blend by mixing them. */
export interface ActPose {
  /** Hips: height, and how far back (m). */
  hipY: number;
  hipZ: number;
  /** Feet, ahead of the hip joint's rest place, and over the ground (m). */
  footZ: number;
  footY: number;
  /** Trunk bent forward and turned (radians). */
  lean: number;
  twist: number;
  /** Head bent down (radians), and how much of its turning to look at others is left. */
  nod: number;
  heed: number;
  /** Eyes: 0 open to 1 shut. */
  shut: number;
  /** Wrists, from the shoulder (m, trunk frame). */
  lx: number; ly: number; lz: number;
  rx: number; ry: number; rz: number;
  /** Right wrist bent outward (radians). */
  wrist: number;
  /** Fingers closed, 0 to 1. */
  lGrip: number;
  rGrip: number;
  /** Forward tilt of something carried upright, such as a glass or a rod (radians). */
  tilt: number;
}

export interface ActInput {
  act: Act;
  /** Shared clock, moved on by the villager's own offset. */
  seconds: number;
  /** Something is in the right hand. */
  holds: boolean;
  /** It is a drink. */
  drink: boolean;
  /** Top of the seat over the body's own ground (m), when it sits. */
  seat: number;
}

export function blankAct(): ActPose {
  return {
    hipY: 0, hipZ: 0, footZ: 0, footY: 0, lean: 0, twist: 0, nod: 0, heed: 1, shut: 0,
    lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, wrist: 0, lGrip: 0.25, rGrip: 0.25, tilt: 0,
  };
}

export function mixActs(out: ActPose, a: ActPose, b: ActPose, t: number): ActPose {
  for (const k of Object.keys(out) as Array<keyof ActPose>) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}

const wave = (seconds: number, period: number) => Math.sin((seconds / period) * Math.PI * 2);
/** 0 to 1 through each `period`. */
const turn = (seconds: number, period: number) => {
  const u = seconds / period;
  return u - Math.floor(u);
};
/** Smooth step from 0 at `a` to 1 at `b`. */
const ramp = (a: number, b: number, v: number) => {
  const u = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
/** Up over `a`..`b`, down again over `c`..`d`. */
const hump = (a: number, b: number, c: number, d: number, v: number) => ramp(a, b, v) - ramp(c, d, v);

const limb = (plan: BodyPlan, kind: LimbPlan['kind'], side: 1 | -1) => plan.limbs.find((l) => l.kind === kind && l.side === side);

/** Fill `out` with what `input.act` looks like at this moment. */
export function actPose(out: ActPose, plan: BodyPlan, input: ActInput): ActPose {
  const { act, seconds, holds, drink, seat } = input;
  const arm = limb(plan, 'arm', -1) ?? limb(plan, 'arm', 1);
  const leg = limb(plan, 'leg', 1);
  const A = arm ? arm.upper + arm.lower : 0;
  const hand = arm?.end ?? 0;
  const inward = arm ? Math.abs(arm.root[0]) : 0;
  /** The mouth, from the shoulder's height, and the wrist that brings the fingers there. */
  const lipsY = arm ? plan.headY - plan.headR * 0.42 - arm.root[1] : 0;
  const toMouth = { x: -inward * 0.55, y: lipsY - hand * 0.55, z: plan.headR + hand * 0.55 };

  const set = (l: [number, number, number], r: [number, number, number]) => {
    // Sideways is outward on both sides, so a pair of hands mirrors.
    out.lx = l[0]; out.ly = l[1]; out.lz = l[2];
    out.rx = -r[0]; out.ry = r[1]; out.rz = r[2];
  };
  const mix3 = (a: readonly number[], b: readonly number[], t: number): [number, number, number] =>
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  /** The left wrist beside a right one at `at`, `low` lower and `back` nearer the body. */
  const beside = (at: readonly number[], low: number, back: number): [number, number, number] =>
    [-2 * inward - at[0] + 0.05 * A, at[1] - low * A, at[2] - back * A];
  const mouth = [toMouth.x, toMouth.y, toMouth.z];
  const rest: [number, number, number] = [0.1 * A, -0.95 * A, 0.08 * A];
  /** Elbow bent, forearm level: how a tool or a glass is carried. */
  const carry: [number, number, number] = [0.02 * A, -0.55 * A, 0.62 * A];

  Object.assign(out, blankAct());
  out.hipY = plan.hipY * 0.992;
  set(rest, holds ? [0.08 * A, -0.86 * A, 0.32 * A] : rest);
  if (holds) out.rGrip = 1;

  const sitDown = (top: number, floor: boolean) => {
    out.hipY = top + (leg?.thick ?? 0);
    if (leg && !floor) {
      out.footZ = leg.upper * 0.98;
      out.footY = out.hipY - leg.lower - leg.ankle;
    } else if (leg) {
      out.footZ = (leg.upper + leg.lower) * 0.62;
    }
    set([-0.12 * A, -0.68 * A, 0.6 * A], [-0.12 * A, -0.68 * A, 0.6 * A]);
  };

  switch (act) {
    case 'talk': {
      const t = turn(seconds, 7);
      const l = hump(0.05, 0.15, 0.3, 0.42, t);
      const r = holds ? 0 : hump(0.5, 0.6, 0.78, 0.9, t);
      const open: [number, number, number] = [0.12 * A, -0.42 * A + 0.05 * A * wave(seconds, 0.9), 0.66 * A];
      set(mix3(rest, open, l), holds ? carry : mix3(rest, open, r));
      out.twist = 0.08 * (l - r);
      out.nod = 0.07 * Math.max(0, wave(seconds, 3.1));
      break;
    }
    case 'chop': {
      const t = turn(seconds, 1.5);
      const up = ramp(0, 0.45, t) - ramp(0.55, 0.7, t);
      const hit = ramp(0.55, 0.7, t) - ramp(0.8, 1, t);
      const wound: [number, number, number] = [-0.35 * inward, 0.5 * A, 0.4 * A];
      const struck: [number, number, number] = [-0.8 * inward, -0.5 * A, 0.78 * A];
      const ready: [number, number, number] = [-0.6 * inward, -0.4 * A, 0.62 * A];
      const at = mix3(mix3(ready, wound, up), struck, hit);
      // The other hand steadies the handle just under the first.
      set(beside(at, 0.1, 0.12), at);
      out.lean = 0.1 - 0.12 * up + 0.36 * hit;
      out.twist = 0.12 * up - 0.1 * hit;
      out.hipY = plan.hipY * (0.97 - 0.07 * hit);
      out.hipZ = -0.03 * plan.hipY * hit;
      out.wrist = 0.25 - 0.5 * up + 0.75 * hit;
      out.nod = 0.15;
      out.heed = 0.2;
      out.lGrip = 1; out.rGrip = 1;
      break;
    }
    case 'work': {
      const t = turn(seconds, 0.75);
      const up = hump(0, 0.5, 0.6, 0.78, t);
      set([-0.5 * inward, -0.52 * A, 0.68 * A], [-0.3 * inward, (-0.55 + 0.42 * up) * A, (0.72 - 0.12 * up) * A]);
      out.lean = 0.22;
      out.nod = 0.28;
      out.heed = 0.25;
      out.wrist = 0.4 - 0.4 * up;
      out.lGrip = 0.6; out.rGrip = 1;
      break;
    }
    case 'pick': {
      const t = turn(seconds, 4);
      const r = hump(0.05, 0.3, 0.4, 0.5, t);
      const l = hump(0.55, 0.8, 0.88, 0.98, t);
      const low = (down: number): [number, number, number] => [-0.2 * inward, (-0.6 - 0.32 * down) * A, (0.45 - 0.1 * down) * A];
      set(low(l), low(r));
      out.lean = 0.85;
      out.hipY = plan.hipY * 0.72;
      out.hipZ = -0.18 * plan.hipY;
      out.nod = 0.1;
      out.heed = 0.2;
      out.lGrip = 0.2 + 0.7 * ramp(0.8, 0.86, t); out.rGrip = holds ? 1 : 0.2 + 0.7 * hump(0.3, 0.36, 0.5, 0.56, t);
      break;
    }
    case 'hunt': {
      const sway = wave(seconds, 5);
      set([0.05 * A, -0.35 * A, 0.72 * A], [0.02 * A, -0.42 * A, (0.6 + 0.04 * sway) * A]);
      out.lean = 0.32;
      out.twist = 0.1 * sway;
      out.hipY = plan.hipY * 0.84;
      out.hipZ = -0.08 * plan.hipY;
      out.heed = 0.4;
      out.lGrip = 0.1; out.rGrip = holds ? 1 : 0.7;
      break;
    }
    case 'fish': {
      // A cast now and then, then a long wait with a small tug of the tip.
      const t = turn(seconds, 18) * 18;
      const back = hump(0.2, 1, 1.15, 1.4, t);
      const out1 = hump(1.15, 1.4, 1.9, 3, t);
      const tug = holds ? 0.05 * wave(seconds, 2.3) : 0;
      const hold: [number, number, number] = [-0.35 * inward, -0.42 * A, 0.62 * A];
      const at = mix3(mix3(hold, [0.05 * A, 0.25 * A, 0.3 * A], back), [-0.3 * inward, -0.15 * A, 0.9 * A], out1);
      set(holds ? beside(at, 0.2, 0.12) : at, at);
      out.tilt = 0.85 + tug - 1.15 * back + 0.35 * out1;
      out.lean = 0.06 - 0.08 * back + 0.14 * out1;
      out.nod = 0.12;
      out.heed = 0.6;
      out.lGrip = 1; out.rGrip = 1;
      break;
    }
    case 'scoop': {
      // Down to the water and up to the mouth, both hands together.
      const up = hump(0.35, 0.55, 0.8, 0.95, turn(seconds, 3.4));
      const water = [-0.45 * inward, -0.72 * A, 0.66 * A];
      const at = mix3(water, mouth, holds ? 0 : up);
      set(at, holds ? [-0.1 * inward, -0.6 * A, 0.6 * A] : at);
      out.lean = 0.75 - 0.4 * up;
      out.hipY = plan.hipY * 0.52;
      out.hipZ = -0.2 * plan.hipY;
      out.nod = 0.1;
      out.heed = 0.25;
      out.lGrip = 0.45; out.rGrip = holds ? 1 : 0.45;
      break;
    }
    case 'sit': {
      sitDown(seat, false);
      if (drink) {
        const sip = hump(0.1, 0.22, 0.36, 0.48, turn(seconds, 9));
        const at = mix3([-0.2 * inward, -0.45 * A, 0.66 * A], mouth, sip);
        out.rx = -at[0]; out.ry = at[1]; out.rz = at[2];
        // The glass leans back over the lip.
        out.tilt = -0.75 * ramp(0.75, 1, sip);
        out.nod = -0.16 * sip;
        out.rGrip = 0.8;
      }
      out.lean = 0.05 + 0.03 * wave(seconds, 11);
      break;
    }
    case 'eat': {
      sitDown(seat, true);
      const bite = hump(0.1, 0.35, 0.55, 0.8, turn(seconds, 2.6));
      const at = mix3([-0.3 * inward, -0.62 * A, 0.62 * A], mouth, bite);
      out.rx = -at[0]; out.ry = at[1]; out.rz = at[2];
      out.rGrip = 0.8;
      out.lean = 0.12;
      out.nod = 0.12 * (1 - bite);
      break;
    }
    case 'sleep': {
      sitDown(0, true);
      set([-0.35 * inward, -0.6 * A, 0.62 * A], [-0.35 * inward, -0.6 * A, 0.62 * A]);
      out.lean = 0.3 + 0.02 * wave(seconds, 4.5);
      out.nod = 0.5;
      out.heed = 0;
      out.shut = 1;
      break;
    }
    case 'serve': {
      // Wiping the counter in slow rounds.
      const a = (seconds / 2.6) * Math.PI * 2;
      set([0.1 * A, -0.5 * A, 0.62 * A], [(0.02 + 0.16 * Math.cos(a)) * A, -0.46 * A, (0.72 + 0.1 * Math.sin(a)) * A]);
      out.lean = 0.14;
      out.twist = 0.05 * Math.cos(a);
      out.nod = 0.08;
      out.lGrip = 0.1; out.rGrip = 0.5;
      break;
    }
    case 'play': {
      const l = 0.05 * wave(seconds, 0.7);
      const r = 0.05 * wave(seconds + 0.2, 0.45);
      set([-0.2 * inward, (-0.4 + l) * A, 0.78 * A], [(-0.02 + r) * A, -0.4 * A, 0.78 * A]);
      out.lean = 0.12 + 0.03 * wave(seconds, 3.3);
      out.nod = 0.14;
      out.heed = 0.15;
      out.lGrip = 0.6; out.rGrip = 0.6;
      break;
    }
    case 'stand': {
      const shift = wave(seconds, 13);
      out.twist = 0.03 * shift;
      break;
    }
  }
  return out;
}

