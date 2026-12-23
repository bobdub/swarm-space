import { afterEach, describe, expect, it } from 'vitest';
import {
  BODY_CENTER_HEIGHT, BODY_SHELL_RADIUS, EARTH_ORBIT_PERIOD, EARTH_RADIUS, beginEarthFrame, earthLocalToWorld, endEarthFrame, getEarthPose,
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

/**
 * The field a walker feels turns with the planet's six-hour orbit, and at some
 * hours it leans on them sideways, so the house is tried all the way round.
 */
const TIMES = Array.from({ length: 12 }, (_, i) => 30_000_000 + (i * EARTH_ORBIT_PERIOD) / 12);
const s = buildingShape(USER_HOUSE_ID)!;
const t = tangentToSurfaceLocal(28.75, -1.25);
const l = Math.hypot(...t);
const frame = structureFrame([t[0] / l, t[1] / l, t[2] / l] as Vec3, 0.4);
const fit = fitToGround(frame, s);

/**
 * Walk at the house from 4 m in front of it, starting `r` metres right of the
 * door, and keep to that line the way a player steers.
 */
function walkIn(T0: number, r: number, seconds: number) {
  registerDeckSurface(structureDeck('house', frame, s, fit));
  // Before the physics: it lays its field round the planet where the clock puts it.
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
  let at = { r, f: -s.halfD - 4, feet: 0 };
  for (let i = 0; i < PHYSICS_HZ * seconds; i++) {
    setEarthPoseTime(T0 + (i + 1) / PHYSICS_HZ); endEarthFrame(); beginEarthFrame();
    const pose = getEarthPose();
    const w = (v: Vec3) => quatRotate(pose.spinQuat, v);
    p.setIntent('self', { fwd: 1, right: Math.max(-1, Math.min(1, 2 * (r - at.r))), yaw: 0, basis: { forward: w(frame.forward), right: w(frame.right), up: w(frame.normal) } } as never);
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

  it.each(TIMES)('goes in through the door, stands on the floor, and stops at the back wall (clock %d)', (T0) => {
    const end = walkIn(T0, 0, 8);
    expect(end.f).toBeGreaterThan(0);
    expect(end.f).toBeLessThan(s.halfD - s.wallT);
    // On the planks, never sunk to the ground below; the field floats the feet a hand's breadth over them.
    expect(end.feet).toBeGreaterThan(fit.floor - 0.02);
    expect(end.feet).toBeLessThan(fit.floor + 0.2);
  });

  it.each(TIMES)('is held outside by the wall beside the door (clock %d)', (T0) => {
    const end = walkIn(T0, 2, 3);
    expect(end.f).toBeLessThan(-s.halfD - 0.2);
    expect(end.inWall).toBe(0);
  });
});
