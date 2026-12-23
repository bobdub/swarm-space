import { afterEach, describe, expect, it } from 'vitest';
import {
  BODY_CENTER_HEIGHT, BODY_SHELL_RADIUS, EARTH_RADIUS, beginEarthFrame, earthLocalToWorld, endEarthFrame, getEarthPose,
  quatRotate, setEarthPoseTime, worldPosToLocalNormal, type Vec3,
} from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { USER_HOUSE_ID } from '@/lib/brain/prefabHouseCatalog';
import { _resetDecksForTest, registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { PHYSICS_HZ, UqrcPhysics } from '@/lib/brain/uqrcPhysics';
import { tangentToSurfaceLocal } from '../landGrid';
import { structureDeck } from '../structureDeck';
import { fitToGround, normalToSite, siteToNormal, structureFrame } from '../structureFrame';
import { buildingShape } from '../structureShape';

const T0 = 30_000_000;
const s = buildingShape(USER_HOUSE_ID)!;
const t = tangentToSurfaceLocal(28.75, -1.25);
const l = Math.hypot(...t);
const frame = structureFrame([t[0] / l, t[1] / l, t[2] / l] as Vec3, 0.4);
const fit = fitToGround(frame, s);

/** Walk straight at the house from 4 m in front of it, starting `r` metres right of the door. */
function walkIn(r: number, seconds: number) {
  registerDeckSurface(structureDeck('house', frame, s, fit));
  // The clock first: the field is made for where the Earth is then.
  setEarthPoseTime(T0); endEarthFrame();
  const p = new UqrcPhysics();
  const n = siteToNormal(frame, r, -s.halfD - 4);
  const h = BODY_SHELL_RADIUS + Math.max(0, groundElevationAt(n)) + 0.05;
  p.addBody({
    id: 'self', kind: 'self', pos: [...earthLocalToWorld([n[0] * h, n[1] * h, n[2] * h], getEarthPose())] as Vec3,
    vel: [0, 0, 0], mass: 1, trust: 0.5, meta: { attachedTo: 'earth-surface' },
  });
  const tick = (p as unknown as { tick(): void }).tick.bind(p);
  let inWall = 0;
  let at = { r: 0, f: 0, feet: 0 };
  for (let i = 0; i < PHYSICS_HZ * seconds; i++) {
    setEarthPoseTime(T0 + (i + 1) / PHYSICS_HZ); endEarthFrame(); beginEarthFrame();
    const pose = getEarthPose();
    const w = (v: Vec3) => quatRotate(pose.spinQuat, v);
    p.setIntent('self', { fwd: 1, right: 0, yaw: 0, basis: { forward: w(frame.forward), right: w(frame.right), up: w(frame.normal) } } as never);
    tick();
    const b = p.getBody('self')!;
    const site = normalToSite(frame, worldPosToLocalNormal(b.pos, pose) as Vec3)!;
    at = { ...site, feet: Math.hypot(...[0, 1, 2].map((k) => b.pos[k] - pose.center[k])) - BODY_CENTER_HEIGHT - EARTH_RADIUS };
    if (Math.abs(site.r) > s.doorHalf && site.f > -s.halfD - 0.2 && site.f < -s.halfD + s.wallT) inWall++;
  }
  return { ...at, inWall };
}

describe('walking up to a house', () => {
  afterEach(() => { _resetDecksForTest(); endEarthFrame(); setEarthPoseTime(null); });

  it('goes in through the door, stands on the floor, and stops at the back wall', () => {
    const end = walkIn(0, 8);
    expect(end.f).toBeGreaterThan(0);
    expect(end.f).toBeLessThan(s.halfD - s.wallT);
    // The feet ride a hand's breadth of cushion over the planks.
    expect(Math.abs(end.feet - fit.floor)).toBeLessThan(0.1);
  });

  it('is held outside by the wall beside the door', () => {
    // Long enough to press on the wall, not to drift along it as far as the door.
    const end = walkIn(2, 1.5);
    expect(end.f).toBeLessThan(-s.halfD - 0.2);
    expect(end.inWall).toBe(0);
  });
});
