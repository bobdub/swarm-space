import { beforeEach, describe, expect, it, vi } from 'vitest';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import { earthLocalToWorld, getEarthPose } from '@/lib/brain/earth';

const h = vi.hoisted(() => ({ user: null as { id: string; publicKey: string; privateKey: string } | null }));
vi.mock('@/lib/auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth')>()),
  getCurrentUser: () => h.user,
  getCachedPrivateKey: async () => h.user?.privateKey ?? null,
}));

import { LAND_CLAIM_TYPE, _resetLandClaimsForTest, mergeLandClaims, signLandClaim } from '../landClaimsStore';
import { tangentToSurfaceLocal } from '../landGrid';
import { clearLandPlotsCache, getPlotAtCell } from '../landPlots';
import { _resetLandRoadsForTest } from '../landRoads';
import { HITS_TO_BREAK, _resetStoneMineForTest } from '../stoneMineStore';
import { applyToolToTarget } from '../toolActions';
import type { ToolTarget } from '../toolTargets';

const swing = (tool: string) => {
  const point = earthLocalToWorld(tangentToSurfaceLocal(300.5 * 2.5, 200.5 * 2.5), getEarthPose());
  return applyToolToTarget(tool, { kind: 'surface', id: 'g', label: 'Ground', surfaceKind: 'ground', point } as ToolTarget, h.user!.id);
};
const plotId = () => getPlotAtCell(300, 200)!.id;

beforeEach(async () => {
  localStorage.clear();
  _resetLandClaimsForTest(); _resetLandRoadsForTest(); _resetStoneMineForTest(); clearLandPlotsCache();
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  const privateKey = arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  h.user = { id: await computeUserId(publicKey), publicKey, privateKey };
  await mergeLandClaims([await signLandClaim(
    { type: LAND_CLAIM_TYPE, cx: 300, cz: 200, ownerId: h.user.id, claimedAt: 1000, priceSwarm: 1, kind: 'road' }, privateKey, publicKey,
  )]);
});

describe('breaking a road by hand', () => {
  it.each(['tool_axe_stone', 'tool_pick_stone'])('takes several swings of %s', async (tool) => {
    for (let i = 1; i < HITS_TO_BREAK; i++) await swing(tool);
    expect(plotId()).toMatch(/^road:/);
    await swing(tool);
    expect(plotId()).toMatch(/^bare:/);
  });

  it('is not done by a shovel', async () => {
    for (let i = 0; i <= HITS_TO_BREAK; i++) await swing('tool_shovel_stone');
    expect(plotId()).toMatch(/^road:/);
  });
});
