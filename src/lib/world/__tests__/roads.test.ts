import { beforeEach, describe, expect, it } from 'vitest';
import { tangentDirection } from '../landGrid';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import {
  LAND_CLAIM_TYPE, _resetLandClaimsForTest, listLandClaims, mergeLandClaims, signLandClaim, verifyLandClaim,
} from '../landClaimsStore';
import { canBuildAtCell, clearLandPlotsCache, getPlotAtCell, loadLandPlots, plotKind } from '../landPlots';
import { BAR_FORWARD_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import type { ClaimDeps } from '../boundaryMarker';
import { ROAD_BLOCK_PRICE_SWARM, layRoadBlock, roadConnects } from '../roads';

interface Identity { id: string; publicKey: string; privateKey: string }
async function makeIdentity(): Promise<Identity> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  const privateKey = arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return { id: await computeUserId(publicKey), publicKey, privateKey };
}
const T = 1_700_000_000_000;
function depsFor(who: Identity, balance = 100): ClaimDeps & { burned: number[] } {
  const burned: number[] = [];
  return {
    burned,
    getUser: () => ({ id: who.id, publicKey: who.publicKey }),
    getPrivateKey: async () => who.privateKey,
    getBalance: async () => balance,
    burn: async ({ amount }) => { burned.push(amount); },
    now: () => T,
    isWater: () => false,
  };
}
const claim = (who: Identity, cx: number, cz: number, kind?: 'road') => signLandClaim(
  { type: LAND_CLAIM_TYPE, cx, cz, ownerId: who.id, claimedAt: T - 1000, priceSwarm: 1, ...(kind ? { kind } : null) },
  who.privateKey, who.publicKey,
);

let alice: Identity, bob: Identity;
beforeEach(async () => {
  _resetLandClaimsForTest();
  clearLandPlotsCache();
  localStorage.clear();
  [alice, bob] = await Promise.all([makeIdentity(), makeIdentity()]);
});

describe('roads anyone can lay', () => {
  it('lays connected blocks from your own land as public ground', async () => {
    await mergeLandClaims([await claim(alice, 200, 200)]);
    const deps = depsFor(alice);
    for (const cx of [201, 202, 203]) expect(await layRoadBlock({ cx, cz: 200, ownerId: alice.id }, deps)).toMatchObject({ ok: true });
    expect(deps.burned).toEqual([1, 1, 1].map((n) => n * ROAD_BLOCK_PRICE_SWARM));
    const road = getPlotAtCell(202, 200)!;
    expect(plotKind(road)).toBe('commons');
    expect(road.id).toMatch(/^road:/);
    expect(road.unlocksLandmarks).toBe(false);
    expect(loadLandPlots().filter((p) => p.id.startsWith('road:'))).toHaveLength(1);
    expect(plotKind(getPlotAtCell(200, 200)!)).toBe('private');
    // Public ground: not even the one who laid it can build there.
    expect(canBuildAtCell(202, 200, alice.id).ok).toBe(false);
    // Another player carries the same road on.
    expect(await layRoadBlock({ cx: 204, cz: 200, ownerId: bob.id }, depsFor(bob))).toMatchObject({ ok: true });
  });

  it('refuses a loose block, taken ground, water, and an empty purse', async () => {
    const lay = (cx: number, deps = depsFor(alice)) => layRoadBlock({ cx, cz: 200, ownerId: alice.id }, deps);
    expect(await lay(300)).toMatchObject({ ok: false, reason: expect.stringMatching(/Start a road beside/) });
    await mergeLandClaims([await claim(alice, 200, 200), await claim(bob, 202, 200)]);
    expect(await lay(200)).toMatchObject({ ok: false, reason: expect.stringMatching(/your private land/) });
    expect(await lay(202)).toMatchObject({ ok: false, reason: expect.stringMatching(/another player/) });
    expect(await lay(201, { ...depsFor(alice), isWater: () => true })).toMatchObject({ ok: false, reason: expect.stringMatching(/water/) });
    const poor = depsFor(alice, 0);
    expect(await lay(201, poor)).toMatchObject({ ok: false, reason: expect.stringMatching(/SWARM/) });
    expect(poor.burned).toEqual([]);
    expect(await lay(201)).toMatchObject({ ok: true });
    expect(await lay(201)).toMatchObject({ ok: false, reason: expect.stringMatching(/already a road/) });
  });

  it('goes round the village bar, not through it', async () => {
    const cx = Math.floor(BAR_RIGHT_M / 2.5), cz = Math.floor(BAR_FORWARD_M / 2.5);
    const lay = (x: number, z: number) => layRoadBlock({ cx: x, cz: z, ownerId: alice.id }, depsFor(alice));
    expect(await lay(cx, cz)).toMatchObject({ ok: false, reason: expect.stringMatching(/building/) });
    expect(await lay(Math.floor((BAR_RIGHT_M - BAR_HALF_W_M) / 2.5) - 1, cz)).toMatchObject({ ok: true });
  });

  it('can start beside a place', () => {
    expect(roadConnects(400, 400, 'x', [], [{ n: tangentDirection(1001, 1001), reachM: 5 }])).toBe(true);
    expect(roadConnects(410, 400, 'x', [], [{ n: tangentDirection(1001, 1001), reachM: 5 }])).toBe(false);
  });

  it('signs the kind, so a peer cannot turn land into road or back', async () => {
    const land = await claim(alice, 5, 5);
    const road = await claim(alice, 6, 5, 'road');
    expect(await verifyLandClaim(land)).toBe(true);
    expect(await verifyLandClaim(road)).toBe(true);
    expect(await verifyLandClaim({ ...land, kind: 'road' })).toBe(false);
    expect(await verifyLandClaim({ ...road, kind: undefined })).toBe(false);
    await mergeLandClaims([road]);
    expect(listLandClaims()[0].kind).toBe('road');
  });
});
