import { beforeEach, describe, expect, it } from 'vitest';
import { tangentDirection } from '../landGrid';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import {
  LAND_CLAIM_TYPE, _resetLandClaimsForTest, listLandClaims, mergeLandClaims, signLandClaim, verifyLandClaim,
} from '../landClaimsStore';
import { canBuildAtCell, clearLandPlotsCache, getPlotAtCell, loadLandPlots, plotKind } from '../landPlots';
import { BAR_FORWARD_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { FIRE_PIT_ID } from '@/lib/brain/prefabHouseCatalog';
import { blockStatus, claimBlockWithMarker, loadDeeds, reconcileDeeds, type ClaimDeps } from '../boundaryMarker';
import { _resetCarvedCellsForTest, carveCell } from '../carvedCellsStore';
import { blockPitNormal } from '../digPit';
import { _resetLandRoadsForTest, acceptLandRoads, listLandRoads, signLandRoad, signPaving, type LandRoad } from '../landRoads';
import { titleAt } from '../landSales';
import { listingProblem } from '../realEstateMarket';
import { _resetWorldPlacementsForTest, acceptPeerPlacement } from '../worldPlacementsStore';
import { ROAD_BLOCK_PRICE_SWARM, breakRoadBlock, canPave, layRoadBlock, roadConnects } from '../roads';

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
  _resetLandRoadsForTest(); _resetCarvedCellsForTest(); _resetWorldPlacementsForTest();
  [alice, bob] = await Promise.all([makeIdentity(), makeIdentity()]);
});

const own = async (who: Identity, ...blocks: [number, number][]) => mergeLandClaims(await Promise.all(blocks.map(([x, z]) => claim(who, x, z))));
const lay = (who: Identity, cx: number, deps = depsFor(who), cz = 200) => layRoadBlock({ cx, cz, ownerId: who.id }, deps);

describe('roads on land you own', () => {
  it('needs the land bought first, and then makes it public with no refund', async () => {
    const deps = depsFor(alice);
    await own(alice, [200, 200]);
    expect(await lay(alice, 201, deps)).toMatchObject({ ok: false, reason: expect.stringMatching(/Buy this land first/) });
    expect(deps.burned).toEqual([]);

    expect(await claimBlockWithMarker({ cx: 201, cz: 200, ownerId: alice.id }, { ...deps, priceOf: () => 3 })).toMatchObject({ ok: true });
    expect(loadDeeds(alice.id)).toHaveLength(1);
    expect(await lay(alice, 201, deps)).toMatchObject({ ok: true });
    expect(deps.burned).toEqual([3, ROAD_BLOCK_PRICE_SWARM]);
    const road = getPlotAtCell(201, 200)!;
    expect(plotKind(road)).toBe('commons');
    expect(road.id).toMatch(/^road:/);
    expect(road.unlocksLandmarks).toBe(false);
    expect(plotKind(getPlotAtCell(200, 200)!)).toBe('private');
    // Public ground: not even the one who laid it can build, sell or claim there, and no other block replaces it.
    expect(canBuildAtCell(201, 200, alice.id).ok).toBe(false);
    expect(titleAt(201, 200)).toBeNull();
    expect(listingProblem([{ cx: 201, cz: 200 }], alice.id)).toMatch(/only sell land you own/);
    expect(await claimBlockWithMarker({ cx: 201, cz: 200, ownerId: bob.id }, depsFor(bob))).toMatchObject({ ok: false });
    expect(await lay(alice, 201)).toMatchObject({ ok: false, reason: expect.stringMatching(/already a road/) });
  });

  it('carries on across several blocks, and from another player\'s road', async () => {
    await own(alice, [200, 200], [201, 200], [202, 200], [203, 200]);
    await own(bob, [204, 200]);
    for (const cx of [201, 202, 203]) expect(await lay(alice, cx)).toMatchObject({ ok: true });
    expect(loadLandPlots().filter((p) => p.id.startsWith('road:'))).toHaveLength(1);
    expect(await lay(bob, 204)).toMatchObject({ ok: true });
  });

  it('refuses a loose block, another player\'s land, water, a hole, and an empty purse', async () => {
    await own(alice, [200, 200], [201, 200], [300, 200]);
    await own(bob, [202, 200]);
    expect(await lay(alice, 300)).toMatchObject({ ok: false, reason: expect.stringMatching(/Start a road beside/) });
    expect(await lay(alice, 202)).toMatchObject({ ok: false, reason: expect.stringMatching(/another player/) });
    expect(await lay(alice, 199, { ...depsFor(alice), isWater: () => true })).toMatchObject({ ok: false, reason: expect.stringMatching(/water/) });
    const poor = depsFor(alice, 0);
    expect(await lay(alice, 201, poor)).toMatchObject({ ok: false, reason: expect.stringMatching(/SWARM/) });
    expect(poor.burned).toEqual([]);
    carveCell(blockPitNormal(201, 200), undefined, 'block:201:200');
    expect(await lay(alice, 201)).toMatchObject({ ok: false, reason: expect.stringMatching(/hole/) });
    expect(listLandRoads()).toEqual([]);
  });

  it('will not run under something you built there, but leaves the next block free', async () => {
    await own(alice, [200, 200], [201, 200]);
    const put = (placementId: string, prefabId: string, tx: number) => acceptPeerPlacement({
      placementId, anchorId: 'earth', prefabId, actorId: alice.id, hitPoint: [0, 0, 0], placedAtPoseTime: 0,
      localNormal: tangentDirection(tx, 200.5 * 2.5), yaw: 0, createdAt: Date.now(),
    } as never);
    put('pit', FIRE_PIT_ID, 200.5 * 2.5);
    expect(await lay(alice, 201)).toMatchObject({ ok: true });
    expect(await lay(alice, 200)).toMatchObject({ ok: false, reason: expect.stringMatching(/built on this block/) });
  });

  it('goes round the village bar, not through it', async () => {
    const cx = Math.floor(BAR_RIGHT_M / 2.5), cz = Math.floor(BAR_FORWARD_M / 2.5);
    const beside = Math.floor((BAR_RIGHT_M - BAR_HALF_W_M) / 2.5) - 1;
    await own(alice, [cx, cz], [beside, cz]);
    expect(await lay(alice, cx, undefined, cz)).toMatchObject({ ok: false, reason: expect.stringMatching(/building/) });
    expect(await lay(alice, beside, undefined, cz)).toMatchObject({ ok: true });
  });

  it("gives no land in its place when an earlier claim turns up, on the owner's other device too", async () => {
    await own(alice, [200, 200]);
    const deps = depsFor(alice);
    await claimBlockWithMarker({ cx: 201, cz: 200, ownerId: alice.id }, { ...deps, priceOf: () => 3 });
    // Paved elsewhere: only the record arrives here, and the deed is still held.
    await acceptLandRoads(await signLandRoad({ cx: 201, cz: 200, title: titleAt(201, 200)!, laidAt: T }, alice));
    expect(loadDeeds(alice.id)).toHaveLength(1);
    await own(bob, [201, 200]);
    expect(getPlotAtCell(201, 200)?.ownerId).toBe(bob.id);
    expect(await reconcileDeeds(alice.id, deps)).toEqual({ moved: 0, restored: 0, waiting: 0 });
    expect(loadDeeds(alice.id)).toEqual([]);
    expect(listLandClaims().filter((c) => c.ownerId === alice.id)).toHaveLength(1);
  });

  it('reads the same for a peer, whatever comes first, and only from the owner', async () => {
    await own(alice, [200, 200], [201, 200]);
    await lay(alice, 201);
    const claims = JSON.parse(JSON.stringify(listLandClaims())) as unknown[];
    const [road] = JSON.parse(JSON.stringify(listLandRoads())) as LandRoad[];
    _resetLandClaimsForTest(); _resetLandRoadsForTest(); localStorage.clear(); clearLandPlotsCache();

    expect(await acceptLandRoads({ ...road, cx: 200 })).toBe(0);
    const forged = await signLandRoad({ cx: 200, cz: 200, title: road.title, laidAt: T }, bob);
    await acceptLandRoads([road, forged]);
    await mergeLandClaims(claims);
    expect(plotKind(getPlotAtCell(201, 200)!)).toBe('commons');
    expect(plotKind(getPlotAtCell(200, 200)!)).toBe('private');
    // And after a reload.
    _resetLandRoadsForTest(); clearLandPlotsCache();
    expect(plotKind(getPlotAtCell(201, 200)!)).toBe('commons');
  });

  describe('broken and laid again', () => {
    const smash = (who: Identity, cx: number, now = T) => breakRoadBlock({ cx, cz: 200, actorId: who.id }, { ...depsFor(who), now: () => now });

    it('can be broken by anyone and stays public, for anyone to pave again', async () => {
      await own(alice, [200, 200], [201, 200]);
      await lay(alice, 201);
      expect(await smash(bob, 200)).toMatchObject({ ok: false, reason: expect.stringMatching(/no road/) });
      expect(await smash(bob, 201)).toMatchObject({ ok: true });
      const bare = getPlotAtCell(201, 200)!;
      expect([plotKind(bare), bare.id.startsWith('bare:')]).toEqual(['commons', true]);
      expect(canPave(blockStatus(201, 200, bob.id, () => false))).toBe(true);
      // Still nobody's: not to build on, claim or sell, not even for the one who paid for it.
      for (const who of [alice, bob]) {
        expect(canBuildAtCell(201, 200, who.id).ok).toBe(false);
        expect(await claimBlockWithMarker({ cx: 201, cz: 200, ownerId: who.id }, depsFor(who))).toMatchObject({ ok: false });
      }
      expect(titleAt(201, 200)).toBeNull();
      expect(await smash(bob, 201)).toMatchObject({ ok: false });

      const deps = depsFor(bob);
      expect(await lay(bob, 201, deps)).toMatchObject({ ok: true });
      expect(deps.burned).toEqual([ROAD_BLOCK_PRICE_SWARM]);
      expect(getPlotAtCell(201, 200)!.id).toMatch(/^road:/);
      expect(await smash(alice, 201)).toMatchObject({ ok: true });
    });

    it('works on roads laid the old way, but not on the pond or in the NPC village', async () => {
      await mergeLandClaims([await claim(alice, 300, 200, 'road')]);
      expect(await smash(bob, 300)).toMatchObject({ ok: true });
      expect(getPlotAtCell(300, 200)!.id).toMatch(/^bare:/);
      expect(await lay(bob, 300)).toMatchObject({ ok: true });
      expect(await breakRoadBlock({ cx: 33, cz: 37, actorId: bob.id }, depsFor(bob))).toMatchObject({ ok: false });
      expect(await lay(bob, 33, undefined, 37)).toMatchObject({ ok: false, reason: expect.stringMatching(/NPC village/) });
    });

    it('ends the same on every device: the latest record wins, and none makes land public', async () => {
      await own(alice, [200, 200], [201, 200]);
      await lay(alice, 201);
      await smash(bob, 201, T + 10);
      await lay(bob, 201, { ...depsFor(bob), now: () => T + 20 });
      const claims = listLandClaims();
      const records = JSON.parse(JSON.stringify(listLandRoads())) as unknown[];
      const older = await signPaving({ cx: 201, cz: 200, laid: false, at: T + 10 }, bob);
      const onPrivate = await signPaving({ cx: 200, cz: 200, laid: true, at: T + 30 }, bob);
      _resetLandClaimsForTest(); _resetLandRoadsForTest(); localStorage.clear(); clearLandPlotsCache();
      expect(await acceptLandRoads({ ...older, laid: true })).toBe(0);
      await acceptLandRoads([...records.reverse(), older, onPrivate]);
      await mergeLandClaims(claims);
      expect(getPlotAtCell(201, 200)!.id).toMatch(/^road:/);
      expect(plotKind(getPlotAtCell(200, 200)!)).toBe('private');
      _resetLandRoadsForTest(); clearLandPlotsCache();
      expect(getPlotAtCell(201, 200)!.id).toMatch(/^road:/);
    });
  });

  it('can start beside a place', () => {
    expect(roadConnects(400, 400, 'x', [], [{ n: tangentDirection(1001, 1001), reachM: 5 }])).toBe(true);
    expect(roadConnects(410, 400, 'x', [], [{ n: tangentDirection(1001, 1001), reachM: 5 }])).toBe(false);
  });

  it('keeps roads laid the old way, and signs the kind, so a peer cannot turn land into road or back', async () => {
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
