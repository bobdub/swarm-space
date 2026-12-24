import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'me', username: 'me' }) }));
const land = vi.hoisted(() => ({ plot: null as null | { ownerId: string; kind: string } }));
vi.mock('@/lib/world/landPlots', async (orig) => ({
  ...(await orig<typeof import('@/lib/world/landPlots')>()),
  getPlotAtTangent: () => land.plot,
}));

import { GAME_DAY_SECONDS, STRUCTURE_SHELL_RADIUS, endEarthFrame, getEarthPose, quatRotate, setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { FIRE_PIT_ID, TRADING_STAND_ID } from '@/lib/brain/prefabHouseCatalog';
import { tangentToSurfaceLocal } from '@/lib/world/landGrid';
import { firePitDaysLeft } from '@/lib/world/firePitLife';
import { movedPlacementHandle, placePrefabAtHit } from '@/lib/world/placementController';
import {
  _resetWorldPlacementsForTest, acceptPeerPlacement, buildGlobalTombstoneSnapshot, listPlacements,
  recordLocalPlacement, setActiveUniverse, sweepSpentFirePits, touchLocalPlacement, updateLocalPlacement,
} from '@/lib/world/worldPlacementsStore';

const BUILT = 1000;
const at = (s: number) => { endEarthFrame(); setEarthPoseTime(s); };
const days = (n: number) => at(BUILT + n * GAME_DAY_SECONDS);
const ground = (tx: number): Vec3 => {
  const v = tangentToSurfaceLocal(tx, 10);
  const l = Math.hypot(...v);
  const pose = getEarthPose();
  const w = quatRotate(pose.spinQuat, [v[0] / l, v[1] / l, v[2] / l]);
  return w.map((c, i) => pose.center[i] + c * STRUCTURE_SHELL_RADIUS) as Vec3;
};
const place = (prefabId = FIRE_PIT_ID, actorId = 'me') => placePrefabAtHit({ hitPoint: ground(10), prefabId, actorId })!;
const standing = () => listPlacements().length;

describe('a Fire Pit off its builder\'s land', () => {
  beforeEach(() => {
    localStorage.clear();
    _resetWorldPlacementsForTest();
    setActiveUniverse('global');
    land.plot = null;
    at(BUILT);
  });
  afterEach(() => { endEarthFrame(); setEarthPoseTime(null); });

  it('is gone after 3 in-game days, not before, and leaves no tombstone', async () => {
    await recordLocalPlacement(place());
    days(2.99);
    expect(sweepSpentFirePits()).toBe(0);
    days(3);
    expect(sweepSpentFirePits()).toBe(1);
    expect(standing()).toBe(0);
    expect(buildGlobalTombstoneSnapshot()).toEqual([]);
  });

  it('stays on the builder\'s own land, but not on anyone else\'s', async () => {
    const rec = await recordLocalPlacement(place());
    days(50);
    land.plot = { ownerId: 'me', kind: 'private' };
    expect(firePitDaysLeft(rec)).toBeNull();
    expect(sweepSpentFirePits()).toBe(0);
    for (const plot of [{ ownerId: 'other', kind: 'private' }, { ownerId: 'me', kind: 'commons' }]) {
      land.plot = plot;
      expect(firePitDaysLeft(rec)).toBe(0);
    }
  });

  it('gets no extra time from Refresh, and a new 3 days from a move', async () => {
    const rec = await recordLocalPlacement(place());
    days(2);
    await touchLocalPlacement(rec.placementId);
    expect(firePitDaysLeft(listPlacements()[0])).toBeCloseTo(1);
    await updateLocalPlacement(movedPlacementHandle(rec, ground(40), 0, 0));
    expect(firePitDaysLeft(listPlacements()[0])).toBeCloseTo(3);
  });

  it('from a peer is set aside when spent, and taken up once the claim is known', () => {
    const rec = { ...place(FIRE_PIT_ID, 'peer'), createdAt: Date.now() };
    days(4);
    acceptPeerPlacement(rec);
    expect(standing()).toBe(0);
    land.plot = { ownerId: 'peer', kind: 'private' };
    sweepSpentFirePits();
    expect(standing()).toBe(1);
  });

  it('never touches other pieces', async () => {
    await recordLocalPlacement(place(TRADING_STAND_ID));
    days(50);
    expect(sweepSpentFirePits()).toBe(0);
  });
});
