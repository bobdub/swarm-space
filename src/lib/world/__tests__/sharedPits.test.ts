/**
 * Everyone sees everyone's holes: a hole dug on your own land reaches the
 * other players, deepens and fills in for them too, and nobody can dig up
 * land that is not theirs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import {
  DIG_MAX_DEPTH_M, _resetCarvedCellsForTest, carveCell, fillCell, getCarvedDepth, listCarvedCells,
} from '../carvedCellsStore';
import { blockPitNormal } from '../digPit';
import { LAND_CLAIM_TYPE, _resetLandClaimsForTest, recordLocalLandClaims, signLandClaim, type LandClaim } from '../landClaimsStore';
import {
  _resetSharedPitsForTest, acceptPeerPits, listSharedPits, recheckSharedPits, shareOwnPits, type SharedPit,
} from '../sharedPits';

interface Player { id: string; publicKey: string; key: string }
const auth = vi.hoisted(() => ({ user: null as { id: string; publicKey: string } | null, key: null as string | null }));
vi.mock('@/lib/auth', () => ({
  getCurrentUser: () => auth.user,
  getCachedPrivateKey: async () => auth.key,
}));

async function newPlayer(): Promise<Player> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  return { id: await computeUserId(publicKey), publicKey, key: arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey)) };
}

const [CX, CZ] = [40, 16];
const KEY = `block:${CX}:${CZ}`;
const claimFor = (p: Player, claimedAt = 1000): Promise<LandClaim> =>
  signLandClaim({ type: LAND_CLAIM_TYPE, cx: CX, cz: CZ, ownerId: p.id, claimedAt, priceSwarm: 3 }, p.key, p.publicKey);

let sent: SharedPit[] = [];
/** Sit down at another player's device, with nothing on it. */
function device(p: Player, claims: LandClaim[]): void {
  localStorage.clear();
  _resetLandClaimsForTest();
  _resetCarvedCellsForTest();
  sent = [];
  _resetSharedPitsForTest((pit) => sent.push(pit));
  recordLocalLandClaims(claims);
  auth.user = p;
  auth.key = p.key;
}
const dig = (step = 3.4) => carveCell(blockPitNormal(CX, CZ), step, KEY);

let digger: Player, other: Player;
beforeEach(async () => { [digger, other] = [await newPlayer(), await newPlayer()]; });

describe('holes are shared', () => {
  it('a hole reaches another player in the same place at the same depth, and is passed on', async () => {
    const claim = await claimFor(digger);
    device(digger, [claim]);
    dig(); dig();
    expect(await shareOwnPits()).toBe(1);
    expect(await shareOwnPits()).toBe(0);
    const wire = JSON.parse(JSON.stringify(sent)) as SharedPit[];

    device(other, [claim]);
    expect(await acceptPeerPits(wire)).toBe(1);
    expect(getCarvedDepth(KEY)).toBeCloseTo(6.8);
    expect(listCarvedCells()[0].normal).toEqual(blockPitNormal(CX, CZ));
    expect(sent).toHaveLength(1);
    expect(await acceptPeerPits(wire)).toBe(0);
    // Looking at it does not make it theirs to sign.
    expect(await shareOwnPits()).toBe(0);
  });

  it('filling it in level closes it for everyone, and the old hole does not come back', async () => {
    const claim = await claimFor(digger);
    device(digger, [claim]);
    dig();
    await shareOwnPits();
    fillCell(KEY);
    await shareOwnPits();
    const [opened, closed] = JSON.parse(JSON.stringify(sent)) as SharedPit[];
    expect(closed.depth).toBe(0);

    device(other, [claim]);
    await acceptPeerPits([opened]);
    expect(listCarvedCells()).toHaveLength(1);
    await acceptPeerPits([closed]);
    expect(listCarvedCells()).toHaveLength(0);
    expect(await acceptPeerPits([opened])).toBe(0);
    expect(listCarvedCells()).toHaveLength(0);
  });

  it('one that arrives before the land claim appears once the claim does', async () => {
    const claim = await claimFor(digger);
    device(digger, [claim]);
    dig();
    await shareOwnPits();
    const wire = [...sent];

    device(other, []);
    expect(await acceptPeerPits(wire)).toBe(0);
    expect(listSharedPits()).toHaveLength(0);
    recordLocalLandClaims([claim]);
    await recheckSharedPits();
    expect(getCarvedDepth(KEY)).toBeCloseTo(3.4);
  });

  it('is kept over a reload, and goes when the block turns out to be someone else\'s', async () => {
    const claim = await claimFor(digger, 2000);
    device(digger, [claim]);
    dig();
    await shareOwnPits();
    const wire = [...sent];

    device(other, [claim]);
    await acceptPeerPits(wire);
    _resetCarvedCellsForTest();
    _resetSharedPitsForTest();
    expect(listSharedPits()).toHaveLength(1);
    expect(getCarvedDepth(KEY)).toBeCloseTo(3.4);

    recordLocalLandClaims([await claimFor(other, 1000)]);
    await recheckSharedPits();
    expect(listCarvedCells()).toHaveLength(0);
  });

  it('waits while the key is locked, then goes out', async () => {
    device(digger, [await claimFor(digger)]);
    auth.key = null;
    dig();
    expect(await shareOwnPits()).toBe(0);
    auth.key = digger.key;
    expect(await shareOwnPits()).toBe(1);
  });
});

describe('nobody digs up land that is not theirs', () => {
  it('refuses a hole that is altered, too deep, from the future or by someone else', async () => {
    const claim = await claimFor(digger);
    device(digger, [claim]);
    dig();
    await shareOwnPits();
    const [good] = sent;
    // The other player signs a hole on a block they do not own.
    device(other, [await claimFor(other)]);
    dig();
    await shareOwnPits();
    const [theirs] = sent;

    device(other, [claim]);
    expect(await acceptPeerPits([
      { ...good, depth: 20 },
      { ...good, depth: DIG_MAX_DEPTH_M + 1 },
      { ...good, updatedAt: Date.now() + 3_600_000 },
      { ...theirs, ownerId: digger.id },
      theirs,
      null,
    ])).toBe(0);
    expect(listCarvedCells()).toHaveLength(0);
  });
});
