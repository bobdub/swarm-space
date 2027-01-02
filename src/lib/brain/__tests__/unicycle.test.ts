import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BODY_SHELL_RADIUS, EARTH_RADIUS, beginEarthFrame, earthLocalToWorld, endEarthFrame, getEarthPose, quatRotate, setEarthPoseTime,
  worldPosToLocalNormal, type Vec3,
} from '../earth';
import { groundElevationAt } from '../groundHeight';
import { getEarthLocalSiteFrame } from '../earth';
import { PHYSICS_HZ, UqrcPhysics } from '../uqrcPhysics';
import { balanceLean, slopePull, steerWheel, type V3 } from '../unicycle';

const T0 = 30_000_000;
const site = getEarthLocalSiteFrame('swarm-shared-village');

/** A rider on open ground, driven tick by tick on the shared clock. */
function rider(on: boolean, start: Vec3 = site.normal as Vec3, forward: Vec3 = site.forward as Vec3) {
  setEarthPoseTime(T0); endEarthFrame();
  const p = new UqrcPhysics();
  const h = BODY_SHELL_RADIUS + Math.max(0, groundElevationAt(start)) + 0.05;
  p.addBody({
    id: 'self', kind: 'self', pos: [...earthLocalToWorld([start[0] * h, start[1] * h, start[2] * h], getEarthPose())] as Vec3,
    vel: [0, 0, 0], mass: 1, trust: 0.5, meta: { attachedTo: 'earth-surface' },
  });
  p.setWheel('self', on);
  const right: Vec3 = [
    forward[1] * start[2] - forward[2] * start[1], forward[2] * start[0] - forward[0] * start[2], forward[0] * start[1] - forward[1] * start[0],
  ];
  const tick = (p as unknown as { tick(): void }).tick.bind(p);
  let i = 0;
  const run = (seconds: number, fwd: number, side = 0) => {
    for (let k = 0; k < seconds * PHYSICS_HZ; k++) {
      i++;
      setEarthPoseTime(T0 + i / PHYSICS_HZ); endEarthFrame(); beginEarthFrame();
      const w = (v: Vec3) => quatRotate(getEarthPose().spinQuat, v);
      p.setIntent('self', { fwd, right: side, yaw: 0, basis: { up: w(start), forward: w(forward), right: w(right) } });
      tick();
    }
  };
  const at = () => worldPosToLocalNormal(p.getBody('self')!.pos, getEarthPose()) as Vec3;
  const speed = () => {
    const v = quatRotate(getEarthPose().invSpinQuat, p.getBody('self')!.vel);
    const n = at();
    const r = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
    return Math.hypot(v[0] - r * n[0], v[1] - r * n[1], v[2] - r * n[2]);
  };
  return { p, run, at, speed, wheel: () => p.getWheel('self')! };
}
const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * EARTH_RADIUS;

/** Dry ground whose steepest way down is as steep as asked, and which way that is. */
function hillside(min: number, max: number): { n: Vec3; down: Vec3 } {
  for (let i = 0; i < 60_000; i++) {
    const y = 1 - (2 * (i + 0.5)) / 60_000, r = Math.sqrt(1 - y * y);
    const n: Vec3 = [Math.cos(i * 2.39996) * r, y, Math.sin(i * 2.39996) * r];
    if (groundElevationAt(n) < 6) continue;
    const a = Math.hypot(n[0], n[2]) || 1;
    const e: Vec3 = [-n[2] / a, 0, n[0] / a];
    const f: Vec3 = [n[1] * e[2] - n[2] * e[1], n[2] * e[0] - n[0] * e[2], n[0] * e[1] - n[1] * e[0]];
    const rise = (d: Vec3, m: number) => {
      const k = m / EARTH_RADIUS;
      return (groundElevationAt([n[0] + d[0] * k, n[1] + d[1] * k, n[2] + d[2] * k]) - groundElevationAt(n)) / m;
    };
    const ge = rise(e, 10), gf = rise(f, 10), g = Math.hypot(ge, gf);
    if (g < min || g > max) continue;
    const down: Vec3 = [0, 1, 2].map((k) => -(e[k] * ge + f[k] * gf) / g) as Vec3;
    if ([5, 20, 40].every((m) => { const s = -rise(down, m); return s > min * 0.8 && s < max * 1.2; })) return { n, down };
  }
  throw new Error('no such hillside');
}

describe('the unicycle', () => {
  beforeEach(() => { setEarthPoseTime(T0); });
  afterEach(() => { endEarthFrame(); setEarthPoseTime(null); });

  it('goes faster than walking on the same push, and coasts when the pedals stop', () => {
    const foot = rider(false), wheel = rider(true);
    foot.run(3, 1); const walking = foot.speed(); const footAt = foot.at(); foot.run(1, 0);
    wheel.run(3, 1); const rolling = wheel.speed(); const wheelAt = wheel.at(); wheel.run(1, 0);
    expect(rolling).toBeGreaterThan(walking * 1.15);
    expect(rolling).toBeLessThan(walking * 1.6);
    expect(apart(footAt, foot.at())).toBeLessThan(1);
    expect(apart(wheelAt, wheel.at())).toBeGreaterThan(8);
    expect(wheel.speed()).toBeLessThan(rolling);
  });

  it('is held still when nobody pedals, though the field pulls', () => {
    const r = rider(true);
    r.run(1, 0);
    const from = r.at();
    r.run(4, 0);
    expect(r.wheel().rolling).toBe(true);
    expect(apart(from, r.at())).toBeLessThan(0.05);
  });

  it('brakes when pulled back, then rolls backwards without turning round', () => {
    const r = rider(true);
    r.run(2, 1);
    const heading = [...r.wheel().heading!] as Vec3;
    r.run(0.3, -1);
    expect(r.wheel().speed).toBeGreaterThan(0);
    r.run(3, -1);
    expect(r.wheel().speed).toBeLessThan(-3);
    const now = r.wheel().heading!;
    expect(heading[0] * now[0] + heading[1] * now[1] + heading[2] * now[2]).toBeGreaterThan(0.95);
  });

  it('never slides sideways, and leans into a turn', () => {
    const r = rider(true);
    r.run(2, 1);
    r.run(0.4, 0, 1);
    const h = r.wheel().heading!;
    const v = quatRotate(getEarthPose().invSpinQuat, r.p.getBody('self')!.vel);
    const n = r.at();
    const side = [n[1] * h[2] - n[2] * h[1], n[2] * h[0] - n[0] * h[2], n[0] * h[1] - n[1] * h[0]];
    expect(Math.abs(v[0] * side[0] + v[1] * side[1] + v[2] * side[2])).toBeLessThan(0.3);
    expect(Math.abs(r.wheel().roll)).toBeGreaterThan(0.2);
  });

  it('rolls faster down a hill than up it', () => {
    const { n, down } = hillside(0.12, 0.35);
    const ride = (d: Vec3) => { const r = rider(true, n, d); r.run(1.5, 1); return r.speed(); };
    expect(ride(down)).toBeGreaterThan(ride([-down[0], -down[1], -down[2]]) + 1);
  });

  it('is carried, not ridden, while swimming', () => {
    let sea: Vec3 | null = null;
    for (let i = 0; !sea && i < 200; i++) {
      const y = 1 - (2 * (i + 0.5)) / 200, r = Math.sqrt(1 - y * y);
      const n: Vec3 = [Math.cos(i * 2.4) * r, y, Math.sin(i * 2.4) * r];
      if (groundElevationAt(n) < -10) sea = n;
    }
    const a = Math.hypot(sea![0], sea![2]);
    const r = rider(true, sea!, [-sea![2] / a, 0, sea![0] / a]);
    r.run(0.5, 1);
    expect(r.wheel().rolling).toBe(false);
  });
});

describe('steering one wheel', () => {
  const up: V3 = [0, 1, 0], ahead: V3 = [0, 0, 1];
  it('turns tighter when slow than when fast', () => {
    const turn = (speed: number) => Math.abs(steerWheel(ahead, up, [1, 0, 0], false, speed, 1 / 60).turn);
    expect(turn(2)).toBeGreaterThan(turn(20) * 3);
  });
  it('pushes only along the wheel', () => {
    expect(steerWheel(ahead, up, [1, 0, 0], false, 5, 1 / 60).pedal).toBeCloseTo(0);
    expect(steerWheel(ahead, up, [0, 0, 1], false, 5, 1 / 60).pedal).toBeCloseTo(1);
    expect(steerWheel(ahead, up, [0, 0, -1], true, 5, 1 / 60).pedal).toBeCloseTo(-1);
  });
  it('takes the slope and the lean from gravity', () => {
    expect(slopePull(0)).toBeCloseTo(0);
    expect(slopePull(-1)).toBeCloseTo(9.81 * Math.SQRT1_2);
    expect(balanceLean(9.81)).toBeCloseTo(Math.PI / 4);
  });
});
