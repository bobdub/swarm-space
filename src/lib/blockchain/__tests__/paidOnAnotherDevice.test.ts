import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeUserId, genIdentityKeyPair } from "@/lib/crypto";
import type { Post } from "@/types";
import type { SwarmBlock, SwarmTransaction } from "../types";
import type { UserMeta } from "@/lib/auth";

// Two browsers of one account: each has its own database, and its own copy of the ledger.
interface Device { db: Map<string, Map<string, unknown>>; pending: SwarmTransaction[]; blocks: SwarmBlock[] }
const fresh = (): Device => ({ db: new Map(), pending: [], blocks: [{ hash: "genesis", transactions: [] } as unknown as SwarmBlock] });
let here: Device;
let me: { id: string; publicKey: string };
let key: string;
const table = (name: string) => here.db.get(name) ?? here.db.set(name, new Map()).get(name)!;

vi.mock("@/lib/store", () => ({
  get: async (s: string, k: string) => structuredClone(table(s).get(k)),
  getAll: async (s: string) => structuredClone([...table(s).values()]),
  put: async (s: string, v: Record<string, string>) => { table(s).set(v.k ?? v.coinId ?? v.postId ?? v.id, structuredClone(v)); },
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: () => me as UserMeta, getCachedPrivateKey: async () => key }));
vi.mock("@/lib/storage/quotaGuard", () => ({ assertStorageWritable: async () => {} }));
vi.mock("../mineHealthValidator", () => ({ validateMineHealth: async () => ({ healthy: true, peerCount: 1 }) }));
vi.mock("../creatorVault", () => ({ getVaultForUser: async () => null }));
vi.mock("../coinChainMining", () => ({ ensureOwnedCoinChain: async () => null }));
vi.mock("../storage", () => ({ getRewardPool: async () => null, saveRewardPool: async () => {} }));
vi.mock("../deployPricing", () => ({ getDeployPricing: async () => ({ coinDeploySwarm: 100, coinPoolContribution: 50, coinLiquidityLock: 50 }) }));
vi.mock("../chain", () => {
  const all = () => [...here.blocks.flatMap((b) => b.transactions), ...here.pending];
  const chain = {
    whenReady: async () => {},
    getChain: () => here.blocks,
    getPendingTransactions: () => here.pending,
    hasTransaction: (id: string) => all().some((tx) => tx.id === id),
    addTransaction: (tx: SwarmTransaction) => { if (!chain.hasTransaction(tx.id)) here.pending.push(tx); },
    getSpendableBalance: (who: string) => 1000 - all().filter((tx) => tx.from === who && ["token_burn", "token_transfer"].includes(tx.type)).reduce((sum, tx) => sum + (tx.amount ?? 0), 0),
  };
  return { getSwarmChain: () => chain };
});

import { deployCoin } from "../coinDeployment";
import { getSwarmBalance } from "../token";
import { engraveColdKey, getColdKeyAuthority } from "../wallets/coldKey";
import { canViewWalledPost, unlockPost } from "../walledPost";

let a: Device;
let b: Device;
/** Mine what `from` has waiting; everyone has the block. */
const mine = (from: Device) => {
  const block = { hash: `h${a.blocks.length}`, transactions: from.pending } as unknown as SwarmBlock;
  for (const d of [a, b]) {
    d.blocks = [...d.blocks, block];
    d.pending = d.pending.filter((tx) => !block.transactions.some((t) => t.id === tx.id));
  }
};
const swarm = { type: "swarm", id: "SWARM", ticker: "SWARM", ratioToSwarm: 1 } as const;
const post = { id: "p1", author: "ann", content: "secret", createdAt: "2026-12-01T00:00:00.000Z", walled: true, wallCoinId: "c1", unlockCostTokenId: "t", unlockCostTicker: "ANN", unlockCostAmount: 50 } as unknown as Post;
const chainOf = (ticker: string) => ({ userId: me.id, chainName: "ArtVerse", ticker, projectGoal: "A shared art studio" });

beforeEach(async () => {
  const keys = await genIdentityKeyPair();
  me = { id: await computeUserId(keys.publicKey), publicKey: keys.publicKey };
  key = keys.privateKey;
  a = fresh();
  b = fresh();
  for (const d of [a, b]) { here = d; table("posts").set("p1", structuredClone(post)); }
  here = a;
});

describe("cold key plate", () => {
  it("is known on the other device from the ledger, and costs nothing there", async () => {
    await engraveColdKey(me.id);
    mine(a);
    here = b;
    expect(await getColdKeyAuthority(me.id)).toEqual({ kind: "engraved" });
    await engraveColdKey(me.id);
    expect(await getSwarmBalance(me.id)).toBe(999);
    expect(table("swarmCoins").size).toBe(1);
  });

  it("locks 1 SWARM when both engrave before hearing of each other", async () => {
    await engraveColdKey(me.id);
    here = b;
    await engraveColdKey(me.id);
    mine(a);
    expect(await getSwarmBalance(me.id)).toBe(999);
  });

  it("is not proved by somebody else's payment or a smaller one", async () => {
    const to = `vault:coldkey:${me.id}`;
    here.pending.push({ id: "x", type: "token_transfer", from: "kim", to, amount: 1 } as SwarmTransaction, { id: "y", type: "token_transfer", from: me.id, to, amount: 0.5 } as SwarmTransaction);
    expect(await getColdKeyAuthority(me.id)).toBeNull();
  });

  it("still engraves when somebody else took the shared id first", async () => {
    here.pending.push({ id: `coldkey:${me.id}`, type: "token_burn", from: "kim", to: "0x0", amount: 1 } as SwarmTransaction);
    await engraveColdKey(me.id);
    expect(await getSwarmBalance(me.id)).toBe(999);
  });
});

describe("unlocked post", () => {
  it("opens on the other device and is not charged again", async () => {
    await unlockPost(me.id, "p1", swarm);
    here = b;
    expect(canViewWalledPost(post, me.id)).toBe(false);
    mine(a);
    expect(canViewWalledPost(post, me.id)).toBe(true);
    expect(canViewWalledPost(post, "kim")).toBe(false);
    expect(canViewWalledPost({ ...post, id: "p2" }, me.id)).toBe(false);
    await expect(unlockPost(me.id, "p1", swarm)).rejects.toThrow("already unlocked");
    expect(await getSwarmBalance(me.id)).toBe(995);
  });

  it("is paid once in SWARM when both unlock before hearing of each other", async () => {
    await unlockPost(me.id, "p1", swarm);
    here = b;
    await unlockPost(me.id, "p1", swarm);
    mine(a);
    expect(await getSwarmBalance(me.id)).toBe(995);
    expect(b.pending).toEqual([]);
  });
});

describe("own chain", () => {
  it("is not deployed or charged again from the other device", async () => {
    await deployCoin(chainOf("ART"));
    mine(a);
    here = b;
    await expect(deployCoin(chainOf("TWO"))).rejects.toThrow("ArtVerse (ART)");
    expect(await getSwarmBalance(me.id)).toBe(900);
  });

  it("is not blocked by an entry the member never signed", async () => {
    here.pending.push({ id: "x", type: "coin_deploy", from: me.id, to: "swarm-network", amount: 0, signature: "", publicKey: me.id, meta: {} } as unknown as SwarmTransaction);
    expect((await deployCoin(chainOf("ART"))).coin.ticker).toBe("ART");
  });

  it("burns one fee when both deploy before hearing of each other", async () => {
    await deployCoin(chainOf("ART"));
    here = b;
    await deployCoin(chainOf("TWO"));
    mine(a);
    expect(await getSwarmBalance(me.id)).toBe(900);
    expect(b.pending).toEqual([]);
  });
});
