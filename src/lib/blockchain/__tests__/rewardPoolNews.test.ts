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
  // As the Wallet does: hear of the pool, read it again.
  const read = () => { heard += 1; if (heard < 20) void derivePoolFromChain(); };
  window.addEventListener('reward-pool-update', read);
  const settle = () => new Promise((done) => setTimeout(done, 50));
  try {
    await derivePoolFromChain();
    await settle();
    expect(heard).toBe(1);
    ledger.pending = [{ id: 'gift', type: 'pool_donate', from: 'ann', to: 'pool', amount: 5 } as SwarmTransaction];
    await derivePoolFromChain();
    await settle();
    expect(heard).toBe(2);
    expect((await getRewardPool())?.balance).toBe(5);
  } finally { window.removeEventListener('reward-pool-update', read); }
});
