import { afterEach, expect, it, vi } from 'vitest';

const mesh = vi.hoisted(() => ({
  sent: [] as { c: string; p: unknown }[],
  on: new Map<string, (peer: string, payload: unknown) => void>(),
}));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'me', username: 'me' }) }));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({
  getSwarmMeshStandalone: () => ({
    broadcast: (c: string, p: unknown) => { mesh.sent.push({ c, p }); },
    send: async (c: string, _peer: string, p: unknown) => { mesh.sent.push({ c, p }); return true; },
    onMessage: (c: string, h: (peer: string, payload: unknown) => void) => { mesh.on.set(c, h); return () => {}; },
    getConnectedPeerIds: () => [],
  }),
}));

import { FIRE_PIT_ID } from '@/lib/brain/prefabHouseCatalog';
import { setEarthPoseTime } from '@/lib/brain/earth';
import { groundToScene, type LandWorldId } from '@/lib/brain/worldGround';
import { bootPlacementGossipBridge } from '../p2pPlacementBridge';
import { placePrefabAtHit } from '../placementController';
import { _resetWorldPlacementsForTest, listPlacements, recordLocalPlacement } from '../worldPlacementsStore';

afterEach(() => { _resetWorldPlacementsForTest(); setEarthPoseTime(null); });

it('keeps what is built off the Earth from versions that would draw it on the Earth', async () => {
  setEarthPoseTime(12_345);
  bootPlacementGossipBridge();
  await vi.waitFor(() => expect(mesh.on.has('world:placements:sync-response')).toBe(true));
  const build = (world: LandWorldId) => recordLocalPlacement(placePrefabAtHit({
    hitPoint: groundToScene([0, 1, 0], world), prefabId: FIRE_PIT_ID, actorId: 'me', noLabour: true, placementId: `pit-${world}`,
  })!);
  await build('earth');
  await build('moon');
  const ids = (p: unknown) => (p as { placementId: string }[]).map((r) => r.placementId);
  const on = (c: string) => mesh.sent.filter((m) => m.c === c).map((m) => m.p);
  expect(ids(on('world:placement'))).toEqual(['pit-earth']);
  expect(ids(on('world:placement:away'))).toEqual(['pit-moon']);

  mesh.on.get('world:placements:sync-request')!('peer', {});
  const [reply] = on('world:placements:sync-response') as { placements: unknown; away: unknown }[];
  expect(ids(reply.placements)).toEqual(['pit-earth']);
  expect(ids(reply.away)).toEqual(['pit-moon']);

  // A peer takes both, by the reply or live.
  const wire = JSON.parse(JSON.stringify(reply));
  _resetWorldPlacementsForTest();
  mesh.on.get('world:placements:sync-response')!('peer', wire);
  expect(ids(listPlacements()).sort()).toEqual(['pit-earth', 'pit-moon']);
  _resetWorldPlacementsForTest();
  mesh.on.get('world:placement:away')!('peer', wire.away[0]);
  await vi.waitFor(() => expect(listPlacements().map((r) => r.world)).toEqual(['moon']));
});
