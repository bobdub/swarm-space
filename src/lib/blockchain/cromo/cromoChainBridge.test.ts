import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('@/lib/crypto', () => ({ computeUserId: async (k: string) => `u-${k}` }));
vi.mock('../blockHeader', () => ({ verifyProducerSignature: async (_k: string, sig: string) => sig === 'good' }));
import { strandFromChain, braidWithPeer, getPeerBraids, clearPeerBraids } from './cromoChainBridge';
import { readStoredPeerBraids } from './cromoBraidStore';
import type { SwarmBlock } from '../types';

const block = (index: number, key?: string, sig?: string, hash = `h${index}${key ?? ''}`) => ({
  index, hash, timestamp: '', transactions: [], previousHash: '', nonce: 0, difficulty: 1, merkleRoot: '',
  ...(key ? { producer: { userId: `u-${key}`, publicKey: key }, producerSignature: sig } : {}),
}) as SwarmBlock;

beforeEach(() => clearPeerBraids());

describe('cromo chain bridge', () => {
  it('a producer counts as locked only with a verified signature', async () => {
    const s = await strandFromChain([block(0), block(1, 'A', 'good'), block(2, 'B', 'bad')]);
    expect(s!.anchors.find((a) => a.publicKey === 'A')!.isLockedAuthority).toBe(true);
    expect(s!.anchors.find((a) => a.publicKey === 'B')!.isLockedAuthority).toBe(false);
  });
  it('braids a peer chain and keeps it', async () => {
    const g = block(0);
    const braid = await braidWithPeer([g, block(1, 'A', 'good')], [g, block(1, 'B', 'good')], 'peer-x');
    expect(braid!.health).toBe('healthy');
    expect(getPeerBraids()[0].peerId).toBe('peer-x');
  });
  it('an identical chain is not braided with itself', async () => {
    const c = [block(0), block(1, 'A', 'good')];
    expect(await braidWithPeer(c, c, 'peer-y')).toBeNull();
  });
  it('persists the braid and deduplicates an unchanged peer sync', async () => {
    const g = block(0);
    const local = [g, block(1, 'A', 'good')];
    const peer = [g, block(1, 'B', 'good')];
    const first = await braidWithPeer(local, peer, 'peer-x');
    const saved = readStoredPeerBraids();
    const second = await braidWithPeer(local, peer, 'peer-x');
    expect(second).toBe(first);
    expect(saved).toHaveLength(1);
    expect(readStoredPeerBraids()).toEqual(saved);
  });
  it('both devices derive the same cromo id from their exchanged chains', async () => {
    const g = block(0);
    const local = [g, block(1, 'A', 'good')];
    const peer = [g, block(1, 'B', 'good')];
    const here = await braidWithPeer(local, peer, 'peer-b');
    const there = await braidWithPeer(peer, local, 'peer-a');
    expect(there!.cromoId).toBe(here!.cromoId);
  });
  it('forgets a stale saved braid when the chains converge', async () => {
    const g = block(0);
    const chain = [g, block(1, 'A', 'good')];
    await braidWithPeer(chain, [g, block(1, 'B', 'good')], 'peer-x');
    expect(await braidWithPeer(chain, chain, 'peer-x')).toBeNull();
    expect(getPeerBraids()).toEqual([]);
    expect(readStoredPeerBraids()).toEqual([]);
  });
});
