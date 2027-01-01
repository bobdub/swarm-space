import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { buildNpcBodyGraph } from '../../npcBody';
import { seedFromString } from '../../personalitySeed';
import { INITIAL_NPCS } from '../../seedCommunity';
import type { NpcSex } from '../../npcTypes';
import { GROWN_AT_YEARS, legPhase, planKey, villagerPlan, type BodyPlan, type PlanSource } from '../bodyPlan';
import { BALL, HEEL, footStep, hipHeight, legLength, solveGait, solveLeg } from '../gait';
import { HEAD, LIDS, blankPose, blinkAt, jointCount, limbJoint, poseBody, reach, type PoseInput } from '../pose';
import type { Act, ActInput } from '../acts';
import { headingOf, sharedStride, startMotion, stepMotion } from '../motion';

function villager(name: string, sex: NpcSex = 'female', ageYears = 10): PlanSource {
  const seed = seedFromString(`npc:${name}`);
  return { id: `npc-${name}`, name, sex, seed, ageYears, body: buildNpcBodyGraph(seed) };
}
const CHILD = 'AriaBren-abc1';
const SPEEDS = [0.3, 0.8, 1.5, 2.5, 4.8, 8.8];
const ACTS: Act[] = ['stand', 'talk', 'chop', 'work', 'pick', 'hunt', 'fish', 'scoop', 'sit', 'eat', 'sleep', 'serve', 'play'];
const doing = (act: Act, over: Partial<ActInput> = {}): ActInput => ({ act, seconds: 0, holds: false, drink: false, seat: act === 'sit' ? 0.23 : 0, ...over });
const input = (over: Partial<PoseInput> = {}): PoseInput => ({
  speed: 0, phase: 0, move: 0, now: doing('stand'), before: null, mix: 1, seconds: 0, lookYaw: 0, lookPitch: 0, ...over,
});

/** The ankle, and the point of the sole the foot turns on, for solved leg angles. */
function footOf(plan: BodyPlan, i: number, hipY: number, a: { hip: number; knee: number; ankle: number }, pitch: number) {
  const l = plan.limbs[i];
  const down = (len: number, turn: number) => ({ z: -Math.sin(turn) * len, y: -Math.cos(turn) * len });
  const t = down(l.upper, a.hip);
  const s = down(l.lower, a.hip + a.knee);
  const ankle = { z: t.z + s.z, y: hipY + t.y + s.y };
  const pz = (pitch > 0 ? BALL : -HEEL) * l.end;
  const tilt = a.hip + a.knee + a.ankle;
  return { z: ankle.z + pz * Math.cos(tilt) - l.ankle * Math.sin(tilt), y: ankle.y - pz * Math.sin(tilt) - l.ankle * Math.cos(tilt), pz };
}

describe('body plan', () => {
  it('is the same for the same villager, and differs between villagers', () => {
    expect(villagerPlan(villager('Aria'))).toEqual(villagerPlan(villager('Aria')));
    const looks = new Set(INITIAL_NPCS.map((n) => {
      const { palette, hair, headR, girth } = villagerPlan(villager(n.name, n.sex));
      return JSON.stringify([palette, hair, headR, girth]);
    }));
    expect(looks.size).toBe(INITIAL_NPCS.length);
  });

  it('grows a village-born child into an adult, large head first', () => {
    const at = (age: number) => villagerPlan(villager(CHILD, 'female', age));
    const heights = [0, 2, 4, GROWN_AT_YEARS].map((age) => at(age).headY + at(age).headR);
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThan(heights[i - 1]);
    const share = (p: BodyPlan) => p.headR / p.hipY;
    expect(share(at(0))).toBeGreaterThan(share(at(GROWN_AT_YEARS)) * 1.2);
    expect(at(GROWN_AT_YEARS + 5).hipY).toBe(at(GROWN_AT_YEARS).hipY);
  });

  it('draws the founders grown at any age this device counts', () => {
    expect(villagerPlan(villager('Aria', 'female', 0)).hipY).toBe(villagerPlan(villager('Aria', 'female', 9)).hipY);
  });

  it('keeps one drawing between growth steps', () => {
    expect(planKey(villager(CHILD, 'female', 3))).toBe(planKey(villager(CHILD, 'female', 3.01)));
    expect(planKey(villager(CHILD, 'female', 3))).not.toBe(planKey(villager(CHILD, 'female', 4)));
  });

  it('takes heavier slots and more mineral bone from the chemistry', () => {
    const plain = villager('Cai', 'male');
    const heavy = { ...plain, body: plain.body.map((s) => ({ ...s, mass: s.mass * 2 })) };
    expect(villagerPlan(heavy).girth).toBeGreaterThan(villagerPlan(plain).girth);
    expect(villagerPlan(heavy).limbs[0].thick).toBeGreaterThan(villagerPlan(plain).limbs[0].thick);
    const bony = { ...plain, body: plain.body.map((s) => ({ ...s, constituents: [{ symbol: 'Ca', count: 2 }, { symbol: 'C', count: 2 }] })) };
    expect(legLength(villagerPlan(bony).limbs[0])).toBeGreaterThan(legLength(villagerPlan(plain).limbs[0]));
  });
});

describe('gait', () => {
  const plan = villagerPlan(villager('Aria'));

  it.each(SPEEDS)('keeps a foot on the ground where it was put at %s m/s', (speed) => {
    const gait = solveGait(plan, speed);
    let planted: number | null = null;
    let last = Infinity;
    for (let p = 0; p < gait.duty; p += 0.01) {
      const step = footStep(gait, p);
      const hipY = hipHeight(gait, p);
      const at = footOf(plan, 0, hipY, solveLeg(plan.limbs[0], hipY, step.z, step.y, step.pitch, { hip: 0, knee: 0, ankle: 0 }), step.pitch);
      expect(at.y).toBeCloseTo(0, 5);
      // The body has moved p strides on: over the ground, the foot's own middle has not moved.
      const ground = at.z - at.pz + p * gait.stride;
      planted ??= ground;
      expect(ground).toBeCloseTo(planted, 5);
      expect(at.z).toBeLessThanOrEqual(last + plan.limbs[0].end);
      last = at.z;
    }
  });

  it.each(SPEEDS)('never folds a knee backwards or past its limit at %s m/s', (speed) => {
    const gait = solveGait(plan, speed);
    for (let p = 0; p < 1; p += 0.01) {
      const step = footStep(gait, p);
      const { knee } = solveLeg(plan.limbs[0], hipHeight(gait, p), step.z, step.y, step.pitch, { hip: 0, knee: 0, ankle: 0 });
      expect(knee).toBeGreaterThanOrEqual(0);
      expect(knee).toBeLessThanOrEqual(plan.limbs[0].maxFold + 1e-6);
    }
  });

  it('moves a foot without a jump from landing to landing', () => {
    const gait = solveGait(plan, 3);
    let before = footStep(gait, 0.999);
    before = { ...before };
    for (let p = 0; p < 1; p += 0.002) {
      const s = footStep(gait, p);
      expect(Math.abs(s.z - before.z)).toBeLessThan(0.02);
      expect(Math.abs(s.y - before.y)).toBeLessThan(0.01);
      expect(Math.abs(s.pitch - before.pitch)).toBeLessThan(0.08);
      before = { ...s };
    }
  });

  it('gives longer legs a wider and slower stride, and a heavier trunk a flatter bob', () => {
    const long: BodyPlan = { ...plan, hipY: plan.hipY * 2, limbs: plan.limbs.map((l) => ({ ...l, upper: l.upper * 2, lower: l.lower * 2, ankle: l.ankle * 2 })) };
    for (const v of [1, 4]) {
      expect(solveGait(long, v).stride).toBeGreaterThan(solveGait(plan, v).stride);
      expect(v / solveGait(long, v).stride).toBeLessThan(v / solveGait(plan, v).stride);
      expect(Math.abs(solveGait({ ...plan, heft: 2 }, v).bob)).toBeLessThan(Math.abs(solveGait(plan, v).bob));
    }
  });

  it('leaves the ground only when it runs', () => {
    expect(solveGait(plan, 0.8).duty).toBeGreaterThan(0.5);
    expect(solveGait(plan, 4.8).duty).toBeLessThan(0.5);
  });

  it('walks a body with four legs, always with feet on the ground', () => {
    const legs = plan.limbs.filter((l) => l.kind === 'leg');
    const four: BodyPlan = { ...plan, limbs: [0, 1].flatMap((pair) => legs.map((l) => ({ ...l, root: [l.root[0], l.root[1], 0.3 - 0.6 * pair] as const, phase: legPhase(pair, 2, l.side) }))) };
    expect(new Set(four.limbs.map((l) => l.phase)).size).toBe(4);
    const pose = blankPose(four);
    expect(pose.turns).toHaveLength(jointCount(four));
    const gait = solveGait(four, 0.8);
    for (let phase = 0; phase < 1; phase += 0.05) {
      poseBody(pose, four, input({ speed: 0.8, move: 1, phase }));
      expect(four.limbs.filter((l) => footStep(gait, phase + l.phase).grounded).length).toBeGreaterThanOrEqual(2);
      for (const t of pose.turns) expect(t.length()).toBeCloseTo(1, 5);
    }
  });
});

describe('pose', () => {
  const plan = villagerPlan(villager('Bren', 'male'));
  const right = plan.limbs.findIndex((l) => l.kind === 'arm' && l.side === -1);

  it('brings the wrist to where it was asked', () => {
    const arm = plan.limbs[right];
    const shoulder = new Quaternion();
    for (const to of [[0.05, 0.1, 0.18], [-0.05, -0.2, 0.1], [0, -0.1, 0.2], [-0.1, 0.12, -0.05]]) {
      const target = new Vector3(...to as [number, number, number]);
      const fold = reach(arm, target, shoulder);
      const elbow = new Vector3(0, -arm.upper, 0);
      const wrist = new Vector3(0, -Math.cos(fold) * arm.lower, Math.sin(fold) * arm.lower).add(elbow).applyQuaternion(shoulder);
      expect(wrist.distanceTo(target)).toBeLessThan(1e-6);
    }
  });

  it.each(ACTS)('has a sound pose for %s at any moment, for child and adult', (act) => {
    for (const p of [plan, villagerPlan(villager(CHILD, 'female', 0))]) {
      const pose = blankPose(p);
      for (let s = 0; s < 20; s += 0.37) {
        for (const holds of [false, true]) {
          poseBody(pose, p, input({ now: doing(act, { seconds: s, holds, drink: holds && act === 'sit' }), seconds: s }));
          expect(pose.hips.y).toBeGreaterThan(0);
          expect(pose.hips.y).toBeLessThanOrEqual(p.hipY * 1.2);
          for (const t of pose.turns) expect(t.length()).toBeCloseTo(1, 5);
        }
      }
    }
  });

  it('swings each arm with the leg across from it', () => {
    const forward = (i: number, phase: number) => {
      const pose = poseBody(blankPose(plan), plan, input({ speed: 1.2, move: 1, phase }));
      return new Vector3(0, -1, 0).applyQuaternion(pose.turns[limbJoint(i)]).z;
    };
    const leftArm = plan.limbs.findIndex((l) => l.kind === 'arm' && l.side === 1);
    // At phase 0 the left foot lands in front.
    expect(forward(0, 0)).toBeGreaterThan(forward(1, 0));
    expect(forward(right, 0)).toBeGreaterThan(forward(leftArm, 0));
  });

  it('sits on a unicycle and keeps each foot on its pedal', () => {
    const leg = plan.limbs[0];
    const ride = { on: 1, hipY: leg.thick + 0.5, hubY: 0.18, crank: 0.08, angle: 0 };
    const knee = (angle: number, i: number) => {
      const pose = poseBody(blankPose(plan), plan, input({ speed: 4.8, move: 1, phase: 0.3, ride: { ...ride, angle } }));
      expect(pose.hips.y).toBeCloseTo(ride.hipY, 6);
      return pose.turns[limbJoint(i) + 1].angleTo(new Quaternion());
    };
    const down = plan.limbs[0].side === 1 ? Math.PI / 2 : -Math.PI / 2;
    // The leg whose pedal is at the bottom is the straighter one.
    expect(knee(down, 0)).toBeLessThan(knee(-down, 0));
    expect(knee(down, 0)).toBeLessThan(knee(down, 1));
  });

  it('is the same on every device at the same moment, and holds no chance', () => {
    const at = (s: number) => poseBody(blankPose(plan), plan, input({ now: doing('chop', { seconds: s, holds: true }), seconds: s })).turns.map((t) => t.toArray());
    expect(at(1234.5)).toEqual(at(1234.5));
    expect(at(1234.5)).not.toEqual(at(1235.1));
  });

  it('blinks briefly, once every few seconds, and shuts the eyes in sleep', () => {
    let shut = 0;
    const n = 36000;
    for (let i = 0; i < n; i++) if (blinkAt(i / 100) > 0.05) shut++;
    expect(shut / n).toBeGreaterThan(0.02);
    expect(shut / n).toBeLessThan(0.08);
    const lids = (act: Act) => poseBody(blankPose(plan), plan, input({ now: doing(act), seconds: 0 })).turns[LIDS].x;
    expect(lids('sleep')).toBeGreaterThan(0.7);
    expect(lids('stand')).toBeLessThan(0.1);
  });

  it('turns the head to who it heeds, no further than a neck goes', () => {
    const turn = (lookYaw: number) => 2 * Math.asin(poseBody(blankPose(plan), plan, input({ lookYaw })).turns[HEAD].y);
    expect(turn(0.6)).toBeGreaterThan(0.4);
    expect(turn(-0.6)).toBeLessThan(-0.4);
    expect(turn(3)).toBeLessThan(1.2);
  });
});

describe('motion between heartbeats', () => {
  const strideOf = () => 1.5;
  /** Walk along +tz at `speed`, a new spot every 1/8 s, drawn 60 times a second. */
  function walk(speed: number, seconds: number, draw: (m: ReturnType<typeof startMotion>, now: number) => void) {
    const m = startMotion({ tx: 0, tz: 0 }, 1);
    for (let f = 0; f < seconds * 60; f++) {
      const now = f / 60;
      stepMotion(m, { tx: 0, tz: (Math.floor(now * 8) / 8) * speed }, now, 1 / 60, null, strideOf);
      draw(m, now);
    }
    return m;
  }

  it('glides instead of jumping eight times a second, and knows its speed', () => {
    let last = 0;
    const steps: number[] = [];
    const m = walk(4.8, 3, (at, now) => { if (now > 1.5) steps.push((at.tz - last) * 60); last = at.tz; });
    // Every frame within a tenth of the villager's own speed.
    expect(Math.min(...steps)).toBeGreaterThan(4.3);
    expect(Math.max(...steps)).toBeLessThan(5.3);
    expect(m.speed).toBeGreaterThan(3.8);
    expect(m.speed).toBeLessThan(5.3);
    expect(m.move).toBeGreaterThan(0.95);
    expect(Math.abs(m.heading - headingOf(0, 1))).toBeLessThan(0.05);
  });

  it('is in the same step for two watchers who came at different times', () => {
    const speed = 4.8;
    const watch = (from: number, fps: number, until: number) => {
      const spotAt = (t: number) => ({ tx: 0, tz: (Math.floor(t * 8) / 8) * speed });
      const m = startMotion(spotAt(from), 0);
      // Their last frames fall at slightly different moments: compare each with its own.
      let ahead = 0;
      for (let f = 0; from + f / fps <= until; f++) {
        const t = from + f / fps;
        stepMotion(m, spotAt(t), f / fps, 1 / fps, null, strideOf, sharedStride(speed, strideOf(), t));
        ahead = m.phase - sharedStride(speed, strideOf(), t).phase;
      }
      return ahead;
    };
    for (const until of [1006, 1006.13, 1006.31]) {
      const apart = watch(1000, 60, until) - watch(1003.37, 45, until);
      expect(Math.abs(apart - Math.round(apart))).toBeLessThan(0.05);
    }
  });

  it('comes to rest on the villager’s own spot and turns to its work', () => {
    const m = walk(2, 1, () => {});
    const spot = { ...m.to };
    for (let f = 60; f < 240; f++) stepMotion(m, spot, f / 60, 1 / 60, { tx: spot.tx + 1, tz: spot.tz }, strideOf);
    expect([m.tx, m.tz]).toEqual([spot.tx, spot.tz]);
    expect(m.move).toBe(0);
    expect(m.heading).toBeCloseTo(headingOf(1, 0), 2);
  });

  it('is put straight down after a jump, as when the village wakes', () => {
    const m = startMotion({ tx: 0, tz: 0 }, 0);
    stepMotion(m, { tx: 50, tz: 0 }, 10, 1 / 60, null, strideOf);
    expect(m.tx).toBe(50);
    expect(m.phase).toBe(0);
  });
});
