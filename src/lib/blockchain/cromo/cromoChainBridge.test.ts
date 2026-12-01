import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('@/lib/crypto', () => ({ computeUserId: async (k: string) => `u-${k}` }));
vi.mock('../blockHeader', () => ({ verifyProducerSignature: async (_k: string, sig: string) => sig === 'good' }));
import { strandFromChain, braidWithPeer, getPeerBraids, clearPeerBraids } from './cromoChainBridge';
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
});
