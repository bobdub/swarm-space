import { beforeEach, describe, expect, it } from 'vitest';
import { weaveStrandBraid, type CromoStrand } from './cromoBraider.standalone';
import {
  CROMO_BRAID_STORE_KEY,
  isStoredBraid,
  readStoredPeerBraids,
  writeStoredPeerBraids,
  type PeerBraid,
} from './cromoBraidStore';

const strand = (id: string, blockCount = 10): CromoStrand => ({
  strandId: id,
  headHash: `head-${id}`,
  blockCount,
  anchors: [{ publicKey: `key-${id}`, isLockedAuthority: true, lastActiveBlockHeight: blockCount - 1 }],
});

async function entry(peerId: string, at = 1000): Promise<PeerBraid> {
  return { peerId, braid: await weaveStrandBraid(strand('A'), strand('B'), at) };
}

beforeEach(() => localStorage.clear());

describe('Cromo braid persistence', () => {
  it('restores a locally formed braid after a reload', async () => {
    const saved = await entry('peer-a');
    writeStoredPeerBraids([saved]);
    expect(readStoredPeerBraids()).toEqual([saved]);
    expect(localStorage.getItem(CROMO_BRAID_STORE_KEY)).toContain('peer-a');
  });

  it('refuses a saved health claim that disagrees with its signed anchors', async () => {
    const saved = await entry('peer-a');
    const tampered = { ...saved.braid, health: 'unhealthy', lockedWalletCount: 0 };
    expect(isStoredBraid(tampered)).toBe(false);
    writeStoredPeerBraids([{ peerId: 'peer-a', braid: tampered }]);
    expect(readStoredPeerBraids()).toEqual([]);
  });

  it('refuses braids dated far in the future', async () => {
    const saved = await entry('peer-a', Date.now() + 10 * 60_000);
    expect(isStoredBraid(saved.braid)).toBe(false);
    expect(readStoredPeerBraids()).toEqual([]);
  });

  it('keeps only the newest entry per peer and respects the bound', async () => {
    const older = await entry('peer-a', 1000);
    const newer = await entry('peer-b', 2000);
    writeStoredPeerBraids([older, newer, { ...older, braid: { ...older.braid, createdAt: 500 } }], 1);
    expect(readStoredPeerBraids()).toEqual([newer]);
  });
});
