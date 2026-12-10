import { describe, it, expect, beforeEach, vi } from 'vitest';
const session = vi.hoisted(() => ({ id: 'me' }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => session }));
vi.mock('@/lib/brain/builderBlockEngine', () => ({
  getBuilderBlockEngine: () => ({ removeBlock: () => {}, placeBlock: () => {} }),
}));
vi.mock('@/lib/world/placementController', () => ({
  placePrefabAtHit: () => null,
  poseTimeFromCreatedAt: (t: number) => t,
}));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({
  getSwarmMeshStandalone: () => ({ onMessage: () => () => {}, broadcast: () => {} }),
}));

import {
  acceptPeerPlacement,
  attachPlacementGossip,
  buildGlobalPlacementSnapshot,
  keepOwnStandsOpen,
  listPlacements,
  mergePlacementSnapshot,
  setActiveUniverse,
  _resetWorldPlacementsForTest,
  type PlacementRecord,
} from '@/lib/world/worldPlacementsStore';
import { _resetWallInteractionsForTest } from '@/lib/world/wallInteractionsStore';
import { TRADING_STAND_ID } from '@/lib/brain/prefabHouseCatalog';
import { setBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';

const DAY = 24 * 60 * 60 * 1000;
const stand = (id: string, actorId: string, ageMs: number, extra: Partial<PlacementRecord> = {}) => ({
  placementId: id,
  anchorId: `anchor:${id}`,
  prefabId: TRADING_STAND_ID,
  actorId,
  hitPoint: [0, 0, 0] as [number, number, number],
  placedAtPoseTime: 0,
  yaw: 0,
  createdAt: Date.now() - ageMs,
  universeKey: 'global',
  ...extra,
});

describe('Trading Stands stay shared while their owner plays', () => {
  beforeEach(() => {
    session.id = 'me';
    localStorage.clear();
    _resetWorldPlacementsForTest();
    _resetWallInteractionsForTest();
    setBuilderRenderMode('stacked');
    setActiveUniverse('global');
  });

  it('refreshes an owner\'s week-old stand so it is gossiped and seeded to peers again', async () => {
    acceptPeerPlacement(stand('mine', 'me', 9 * DAY));
    // Before: kept locally, but not seeded (each player saw only their own).
    expect(buildGlobalPlacementSnapshot()).toEqual([]);
    const sent: PlacementRecord[] = [];
    const detach = attachPlacementGossip((r) => sent.push(r));
    expect(await keepOwnStandsOpen()).toBe(1);
    detach();
    expect(sent.map((r) => r.placementId)).toEqual(['mine']);
    const snap = buildGlobalPlacementSnapshot();
    expect(snap.map((r) => r.placementId)).toEqual(['mine']);
    // A peer who joins now sees the stand.
    session.id = 'peer';
    _resetWorldPlacementsForTest();
    setActiveUniverse('global');
    expect(mergePlacementSnapshot(snap)).toBe(1);
    expect(listPlacements().map((r) => r.placementId)).toEqual(['mine']);
  });

  it('leaves other players\' stands, walls and recently active stands alone', async () => {
    acceptPeerPlacement(stand('theirs', 'peer', 2 * DAY));
    acceptPeerPlacement(stand('fresh', 'me', DAY / 2));
    acceptPeerPlacement({ ...stand('wall', 'me', 3 * DAY), prefabId: 'wall-oak' });
    acceptPeerPlacement(stand('hub', 'me', 9 * DAY, { universeKey: 'project-x' }));
    expect(await keepOwnStandsOpen()).toBe(0);
  });
});
