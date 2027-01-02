import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pubLandingPos } from '@/lib/raven/ship/tavernDoorSite';
import { isCindraLava, standsInCindraLava } from '../cindraLava';
import { beginEarthFrame, endEarthFrame, getEarthPose, setEarthPoseTime, type Vec3 } from '../earth';
import { BODY_LIFT_M } from '../footing';
import { _resetLifeForTest, bindLifeUser, getLife, isGhost, onLifeDeath } from '../life/lifeStore';
import { stepInCindraLava } from '../life/volcanoFall';
import { placeBody } from '../placeBody';
import { PLANETS } from '../planets';
import { registerDeckSurface, unregisterDeckSurface } from '../sea/deckSupport';
import { PHYSICS_HZ, UqrcPhysics, type RescueReason } from '../uqrcPhysics';
import { groundToScene } from '../worldGround';

const COUNT = 20_000;
const spot = (i: number): Vec3 => {
  const y = 1 - (2 * (i + 0.5)) / COUNT;
  const a = i * 2.39996;
  const s = Math.sqrt(1 - y * y);
  return [s * Math.cos(a), y, s * Math.sin(a)];
};
const spots = Array.from({ length: COUNT }, (_, i) => spot(i));
const LAVA = spots.find(isCindraLava)!;
/** A body's centre with its feet `up` m over the ground. */
const over = (n: Vec3, up: number): Vec3 => {
  const r = PLANETS.cindra.radius + PLANETS.cindra.globe.groundAt(n) + BODY_LIFT_M + up;
  return [n[0] * r, n[1] * r, n[2] * r];
};

beforeEach(() => { localStorage.clear(); _resetLifeForTest(); });
afterEach(() => { endEarthFrame(); setEarthPoseTime(null); unregisterDeckSurface('floor'); });

function stand(n: Vec3, kind: 'self' | 'avatar' = 'self', up = 0) {
  setEarthPoseTime(0);
  endEarthFrame();
  const p = new UqrcPhysics();
  const step = (p as unknown as { tick(): void }).tick.bind(p);
  // From here on it knows how far the world goes in a step.
  step();
  p.addBody({
    id: 'ann', kind, pos: groundToScene(n, 'cindra', BODY_LIFT_M + up), vel: [0, 0, 0],
    mass: 1, trust: 1, meta: { attachedTo: 'earth-surface' },
  });
  let t = 0;
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * PHYSICS_HZ; i++) {
      setEarthPoseTime(++t / PHYSICS_HZ);
      endEarthFrame(); beginEarthFrame();
      step();
    }
  };
  return { p, run };
}

describe('the lava on Cindra', () => {
  it('is only in the cracks: most ground is safe', () => {
    const share = spots.filter(isCindraLava).length / COUNT;
    expect(share).toBeGreaterThan(0.015);
    expect(share).toBeLessThan(0.04);
  });

  it('burns feet that touch it, not a jump over it nor a floor built on it', () => {
    expect(standsInCindraLava(over(LAVA, 0))).toBe(true);
    expect(standsInCindraLava(over(LAVA, 0.3))).toBe(false);
    const top = PLANETS.cindra.globe.groundAt(LAVA) + 0.02;
    registerDeckSurface({ id: 'floor', world: 'cindra', elevationAt: () => top });
    expect(standsInCindraLava(over(LAVA, 0.02))).toBe(false);
  });

  it('kills whoever comes down on it, once, and leaves them a ghost in the pub', () => {
    bindLifeUser('ann');
    const deaths: string[] = [];
    let carried = 0;
    const { p, run } = stand(LAVA, 'self', 0.5);
    const toPub = () => { placeBody(p, 'ann', pubLandingPos()); };
    onLifeDeath((cause) => { deaths.push(cause); toPub(); });
    const why: RescueReason[] = [];
    p.setCoreRescue((_id, reason) => { why.push(reason); stepInCindraLava(() => { carried++; toPub(); }); });
    run(2);
    expect(why).toEqual(['cindra']);
    expect(deaths).toEqual(['lava']);
    expect(isGhost()).toBe(true);
    const body = p.getBody('ann')!;
    expect(body.footing).toBeUndefined();
    const pub = pubLandingPos();
    expect(Math.hypot(...body.pos.map((v, i) => v - pub[i]))).toBeLessThan(0.5);

    // A ghost that goes back in is only carried home.
    placeBody(p, 'ann', groundToScene(LAVA, 'cindra', BODY_LIFT_M, getEarthPose()));
    run(1);
    expect(deaths).toEqual(['lava']);
    expect(carried).toBe(1);
    expect(getLife().deaths).toBe(1);
  });

  it('leaves alone whoever stands on cold ground, and other players to their own device', () => {
    const cold = spots.find((n) => !isCindraLava(n))!;
    for (const { p, run } of [stand(cold), stand(LAVA, 'avatar')]) {
      let hits = 0;
      p.setCoreRescue(() => { hits++; });
      run(1);
      expect(p.getBody('ann')!.footing?.id).toBe('cindra');
      expect(hits).toBe(0);
    }
  });
});
