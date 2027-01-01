/**
 * Where a walker on another world is, between one step of the physics and the
 * next frame. Verdane crosses the scene by metres in that time, so a place read
 * at the wrong pose is one somewhere else on the ground: the map shook and no
 * claim could be held on one block.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { beginEarthFrame, followTraveller, getEarthPose, setEarthPoseTime, type Vec3 } from '../earth';
import { isGroundThatWay } from '../skyBlockers';
import { UqrcPhysics, type Body } from '../uqrcPhysics';
import { groundToScene, landUnder, upAt, worldRadius } from '../worldGround';

const START = 5000;
const HERE: Vec3 = [0.6, 0.48, 0.64];
const STEP = 1 / 60;

afterEach(() => { setEarthPoseTime(null); followTraveller([0, 0, 0]); });

/** Metres over Verdane's ground between two of its directions. */
const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * worldRadius('verdane');

function onVerdane() {
  setEarthPoseTime(START);
  const physics = new UqrcPhysics();
  const at = groundToScene(HERE, 'verdane', 1);
  physics.addBody({ id: 'me', kind: 'self', pos: [...at], vel: [0, 0, 0], mass: 1, trust: 1, meta: { attachedTo: 'earth-surface' } } as Body);
  const me = physics.getBody('me')!;
  let now = START;
  const step = (dt = STEP) => { setEarthPoseTime(now += dt); (physics as unknown as { tick(): void }).tick(); };
  /** What the scene does at the top of a frame (`EarthPoseTicker`). */
  const frame = (later: number) => {
    setEarthPoseTime(now + later);
    const { center } = physics.placedAt('me');
    followTraveller([me.pos[0] - center[0], me.pos[1] - center[1], me.pos[2] - center[2]]);
    beginEarthFrame();
    physics.beginFrame(0);
  };
  for (let i = 0; i < 90; i++) step();
  return { physics, me, step, frame, now: () => now };
}

describe('a walker on a world that moves', () => {
  it('stands on one spot in every frame, however long after the step it comes', () => {
    const { me, step, frame } = onVerdane();
    frame(0);
    const spot = landUnder(me.pos as Vec3).n;
    for (const later of [0.001, 0.016, 0.004, 0.05, 0.25, 0.009]) {
      frame(later);
      const { world, n } = landUnder(me.pos as Vec3);
      expect(world).toBe('verdane');
      expect(apart(n, spot)).toBeLessThan(0.02);
      step(Math.max(later, STEP));
    }
  });

  it('is placed by the pose it was last carried to, and the step goes on from there', () => {
    const { physics, me, step, frame } = onVerdane();
    expect(physics.placedAt('me')).toBe(physics.placedAt('nobody'));
    frame(0.2);
    expect(physics.placedAt('me')).toBe(getEarthPose());
    const before = landUnder(me.pos as Vec3).n;
    step(0.2);
    expect(apart(landUnder(me.pos as Vec3, physics.placedAt('me')).n, before)).toBeLessThan(0.02);
    expect(Math.hypot(...me.footing!.now)).toBeGreaterThan(worldRadius('verdane') * 0.9);
  });

  it('is left where somebody else put it', () => {
    const { physics, me, frame } = onVerdane();
    const there = groundToScene([0, 0.6, 0.8], 'verdane', 1);
    me.pos = [...there] as typeof me.pos;
    frame(0);
    expect(me.pos).toEqual(there);
    expect(physics.placedAt('me')).toBe(physics.placedAt('nobody'));
  });
});

describe('what a click at the sky meets', () => {
  const eye = () => groundToScene(HERE, 'verdane', 2);
  const towards = (up: number): Vec3 => {
    const u = upAt(eye());
    const side: Vec3 = [u[1], -u[0], 0];
    const l = Math.hypot(...side);
    return u.map((v, i) => v * up + (side[i] / l) * Math.sqrt(1 - up * up)) as Vec3;
  };

  it('is the ground of the planet you stand on, and the sky only above it', () => {
    setEarthPoseTime(START);
    expect(isGroundThatWay(eye(), towards(-1))).toBe(true);
    expect(isGroundThatWay(eye(), towards(-0.3))).toBe(true);
    expect(isGroundThatWay(eye(), towards(0.95))).toBe(false);
  });

  it('is another world when one stands there', () => {
    setEarthPoseTime(START);
    const { center } = getEarthPose();
    const from = eye();
    const d = center.map((v, i) => v - from[i]);
    const l = Math.hypot(...d);
    expect(isGroundThatWay(from, d.map((v) => v / l) as Vec3)).toBe(true);
  });
});
