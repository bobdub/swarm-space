import { describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  voters: new Set<string>(),
  minedWith: null as unknown,
  tip: { hash: '00tip', index: 3, timestamp: '2020-01-01T00:00:00Z' },
  spotWait: 0,
  beatChecks: [] as boolean[],
}));
vi.mock('../../blockchain/chain', () => ({
  getSwarmChain: () => ({
    whenReady: async () => {},
    getLatestBlock: () => fake.tip,
    getVoters: () => new Set(fake.voters),
    minePendingTransactions: async (_m: string, _c: unknown, options: { witnesses: unknown }) => {
      fake.minedWith = options.witnesses;
      return { hash: '00new', index: 4, miner: 'me' };
    },
  }),
}));
vi.mock('../../blockchain/blockHeader', () => ({
  getLocalBlockSigner: async () => ({ userId: 'me', publicKey: 'pk', sign: async () => 'sig' }),
  beatIsFree: () => fake.beatChecks.shift() ?? true,
}));
vi.mock('../../blockchain/manifold', () => ({
  spotIndex: () => 0,
  msUntilSpot: () => fake.spotWait,
}));

const { StandaloneSwarmMesh } = await import('../swarmMesh.standalone');

type Round = { blockId: string; votes: Map<string, boolean>; totalPeers: number; witnesses?: Set<string>; chainHash?: string; isHollow: boolean; height: number; minedAt: number };
type Harness = {
  pendingBlockVotes: Map<string, Round>;
  announceChainBlock: (b: unknown) => void;
  mineChainBlock: (hollow: boolean, roundId?: string) => Promise<void>;
};

function round(witnesses: string[]): Harness {
  localStorage.clear();
  const h = new StandaloneSwarmMesh() as unknown as Harness;
  h.announceChainBlock = () => {};
  // Mining needs an online node with a connected peer: blocks no one hears about are never mined.
  const live = h as unknown as { phase: string; connections: Map<string, unknown> };
  live.phase = 'online';
  for (const id of witnesses) live.connections.set(id, {});
  h.pendingBlockVotes.set('r', {
    blockId: 'r', votes: new Map(), totalPeers: witnesses.length, witnesses: new Set(witnesses), isHollow: false, height: 1, minedAt: 0,
  });
  return h;
}

describe('CREATOR rounds use the chain voter list', () => {
  it('counts only connected peers the chain names as voters: newcomers wait', async () => {
    fake.voters = new Set(['veteran', 'me', 'offline-voter']);
    const h = round(['veteran', 'newcomer']);
    await h.mineChainBlock(false, 'r');
    const r = h.pendingBlockVotes.get('r')!;
    expect(r.chainHash).toBe('00new');
    expect([...r.witnesses!]).toEqual(['veteran']);
    expect(r.totalPeers).toBe(1);
    expect(Array.isArray(fake.minedWith)).toBe(true);
  });

  it('mines nothing while no peer is connected', async () => {
    fake.voters = new Set();
    fake.minedWith = null;
    const h = round([]);
    await h.mineChainBlock(false, 'r');
    expect(fake.minedWith).toBeNull();
    expect(h.pendingBlockVotes.has('r')).toBe(false);
  });

  it('keeps the connected peers while the chain names no voters yet', async () => {
    fake.voters = new Set();
    const h = round(['a', 'b']);
    await h.mineChainBlock(false, 'r');
    expect(h.pendingBlockVotes.get('r')!.totalPeers).toBe(2);
  });

  it('waits for its spot on the manifold, then stands down when an earlier spot took the beat', async () => {
    fake.voters = new Set();
    fake.minedWith = null;
    fake.spotWait = 5;
    fake.beatChecks = [true, false];
    const h = round(['a']) as Harness & { phase: string; toggles: { mining: boolean } };
    h.phase = 'online';
    h.toggles.mining = true;
    await h.mineChainBlock(false, 'r');
    expect(fake.minedWith).toBeNull();
    expect(h.pendingBlockVotes.has('r')).toBe(false);
    fake.spotWait = 0;
  });

  it('lets connected members vote when none of the named voters is online', async () => {
    fake.voters = new Set(['offline-voter']);
    const h = round(['newcomer', 'me']);
    await h.mineChainBlock(false, 'r');
    const r = h.pendingBlockVotes.get('r')!;
    expect([...r.witnesses!]).toEqual(['newcomer']);
    expect(r.totalPeers).toBe(1);
  });

  it("awaits no votes when only the miner's own devices are connected", async () => {
    fake.voters = new Set(['offline-voter']);
    const h = round(['me']) as Harness & { miningStats: { pendingBlocks: number; consensusFailures: number } };
    h.miningStats.pendingBlocks = 1;
    await h.mineChainBlock(false, 'r');
    expect(h.pendingBlockVotes.has('r')).toBe(false);
    expect(h.miningStats).toMatchObject({ pendingBlocks: 0, consensusFailures: 0 });
  });

  it('waits for votes from when the block is mined, and still settles after mining stops', async () => {
    vi.useFakeTimers();
    try {
      fake.voters = new Set();
      const h = round(['a']) as Harness & { miningStats: { pendingBlocks: number; consensusFailures: number }; stopMiningLoop: () => void; miningTimer: unknown };
      h.miningStats.pendingBlocks = 1;
      fake.spotWait = 24_000;
      (h as unknown as { toggles: { mining: boolean } }).toggles.mining = true;
      const mining = h.mineChainBlock(false, 'r');
      await vi.advanceTimersByTimeAsync(24_000);
      await mining;
      h.miningTimer = setInterval(() => {}, 1e6);
      h.stopMiningLoop();
      await vi.advanceTimersByTimeAsync(29_000);
      expect(h.miningStats.pendingBlocks).toBe(1);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(h.miningStats).toMatchObject({ pendingBlocks: 0, consensusFailures: 1 });
    } finally {
      fake.spotWait = 0;
      vi.useRealTimers();
    }
  });

  it('forgets blocks a closed page left awaiting votes', () => {
    localStorage.setItem('swarm-mesh-mining-stats', JSON.stringify({ confirmedBlocks: 4, pendingBlocks: 7 }));
    const h = new StandaloneSwarmMesh() as unknown as { miningStats: { pendingBlocks: number; confirmedBlocks: number } };
    expect(h.miningStats).toMatchObject({ confirmedBlocks: 4, pendingBlocks: 0 });
  });

  it('votes on a live block once catching up brings it in, and never on a stale one', () => {
    localStorage.clear();
    const h = new StandaloneSwarmMesh() as unknown as {
      unendorsedBlocks: Map<string, unknown>; endorseChainBlock: (b: { hash: string }, agree: boolean) => void;
      endorseCaughtUpBlocks: (chain: unknown[]) => void;
    };
    const voted: string[] = [];
    h.endorseChainBlock = (b, agree) => { if (agree) voted.push(b.hash); };
    const live = { hash: 'live', index: 5, timestamp: new Date().toISOString() };
    const rival = { ...live, hash: 'rival' };
    const old = { hash: 'old', index: 4, timestamp: '2020-01-01T00:00:00Z' };
    for (const b of [live, rival, old]) h.unendorsedBlocks.set(b.hash, b);
    h.endorseCaughtUpBlocks([old, live]);
    h.endorseCaughtUpBlocks([old, live]);
    expect(voted).toEqual(['live']);
    expect([...h.unendorsedBlocks.keys()]).toEqual(['rival']);
  });
});
