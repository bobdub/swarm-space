import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../storage", () => ({ getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {} }));
vi.mock("../chainHealthBridge", () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {}, resolveFork: () => "keep" }));
// A fixed mesh clock, so blocks keep the rules of their day whenever the tests run.
vi.mock("@/lib/time/networkClock", () => ({ networkNow: () => Date.parse("2026-11-21T12:00:00Z") }));
const checked = vi.hoisted(() => ({ hashes: 0 }));
vi.mock("../crypto", async (original) => {
  const real = await original<typeof import("../crypto")>();
  return { ...real, calculateHash: (block: Parameters<typeof real.calculateHash>[0]) => { checked.hashes++; return real.calculateHash(block); } };
});

const { SWARM_CONFIG } = await import("../types");
SWARM_CONFIG.difficulty = 1; // these tests are about checking blocks, not mining them
const { SwarmChain } = await import("../chain");
const { createBreather } = await import("@/lib/utils/breather");

async function minedChain(blocks: number) {
  const chain = new SwarmChain();
  await chain.whenReady();
  for (let i = 0; i < blocks; i++) {
    chain.addTransaction({
      id: `tx-${i}`, type: "transfer", from: "alice", to: "bob", amount: 1, fee: 0, nonce: 0,
      publicKey: "", signature: "", timestamp: new Date().toISOString(),
    } as never);
    await chain.minePendingTransactions("miner");
  }
  return chain;
}

afterEach(() => vi.restoreAllMocks());

describe("checking a peer's chain leaves room for the page", () => {
  it("does not check our own blocks again when a peer's blocks are added on top", async () => {
    const chain = await minedChain(3);
    checked.hashes = 0;
    expect(await chain.isValidPeerChain([...chain.getChain()])).toBe(true);
    expect(checked.hashes).toBe(1); // the genesis block, always
  });

  it("checks every block of a peer's copy, even one that claims to be ours", async () => {
    const chain = await minedChain(3);
    const copy = structuredClone(chain.getChain());
    checked.hashes = 0;
    expect(await chain.isValidPeerChain(copy)).toBe(true);
    expect(checked.hashes).toBe(copy.length);

    copy[2].transactions[0].amount = 1_000_000; // same index, same claimed hash
    expect(await chain.isValidPeerChain(copy)).toBe(false);
  });
});

describe("createBreather", () => {
  it("rests only once a slice of work is done, then starts a new slice", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const breathe = createBreather(8);
    now = 7;
    expect(breathe()).toBeNull();
    now = 8;
    const rest = breathe();
    expect(rest).toBeInstanceOf(Promise);
    await rest;
    expect(breathe()).toBeNull();
  });
});
