import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import type { SwarmTransaction } from '../types';

const ledger = vi.hoisted(() => ({ pending: [] as unknown[] }));
vi.mock('../chain', () => ({
  getSwarmChain: () => ({ whenReady: async () => {}, getChain: () => [], getPendingTransactions: () => ledger.pending }),
}));
import { derivePoolFromChain, getRewardPool } from '../storage';

it('announces the pool only when it has changed, so a page that reads it on that news comes to rest', async () => {
  let heard = 0;
  const reads: Promise<unknown>[] = [];
  // As the Wallet does: hear of the pool, read it again.
  const read = () => { heard += 1; if (heard < 20) reads.push(derivePoolFromChain()); };
  window.addEventListener('reward-pool-update', read);
  /** Read it, and wait for every reading that sets off. */
  const readAll = async () => {
    reads.push(derivePoolFromChain());
    while (reads.length) await reads.pop();
  };
  try {
    await readAll();
    expect(heard).toBe(1);
    ledger.pending = [{ id: 'gift', type: 'pool_donate', from: 'ann', to: 'pool', amount: 5 } as SwarmTransaction];
    await readAll();
    expect(heard).toBe(2);
    expect((await getRewardPool())?.balance).toBe(5);
  } finally { window.removeEventListener('reward-pool-update', read); }
});
