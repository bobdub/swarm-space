import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../mineHealthValidator", () => ({ validateMineHealth: async () => ({ healthy: true }) })); // the member is mining
vi.mock("../storage", () => ({ getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {}, derivePoolFromChain: async () => {} }));
vi.mock("../chainHealthBridge", () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {}, resolveFork: () => "keep" }));
const f = vi.hoisted(() => ({
  now: Date.parse("2026-12-10T12:00:00Z"), vault: 0n as bigint | null, user: null as null | { id: string; publicKey: string }, key: null as string | null,
  chain: null as unknown, failRelease: false,
}));
vi.mock("@/lib/time/networkClock", () => ({ networkNow: () => f.now }));
vi.mock("../wallets/mintmeRpc", () => ({ mintMeFallbackProvider: () => ({
  getBlockNumber: async () => { if (f.vault === null) throw new Error("offline"); return 100; }, getBalance: async () => f.vault, destroy: () => {},
}) }));
vi.mock("../wallets/nativeMintmeCustody", () => ({ verifyNativeMintMeDeposit: async () => true }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: () => f.user, getCachedPrivateKey: async () => f.key }));
vi.mock("@/lib/storage/quotaGuard", () => ({ assertStorageWritable: async () => {} }));
vi.mock("../creditWrapping", async (original) => {
  const real = await original<typeof import("../creditWrapping")>();
  return { ...real, releaseMinedPoolSwarm: (p: Parameters<typeof real.releaseMinedPoolSwarm>[0]) => {
    if (f.failRelease) throw new Error("pool moved"); return real.releaseMinedPoolSwarm(p);
  } };
});

const { SWARM_CONFIG } = await import("../types");
SWARM_CONFIG.difficulty = 2;
const chainModule = await import("../chain");
const { SwarmChain } = chainModule;
vi.spyOn(chainModule, "getSwarmChain").mockImplementation(() => f.chain as never);
const { calculateMerkleRoot } = await import("../crypto");
const { genIdentityKeyPair, computeUserId } = await import("@/lib/crypto");
const { signWalletTip } = await import("../wallets/tipSignature");
const { headerFor, signerFromKeys } = await import("../blockHeader");
const { SPEND_CHECK_CUTOFF_MS } = await import("../issuance");
const { quoteNativeForSwarm, quoteSwarmForCreatorToken, quoteCreatorTokenForSwarm, quoteSwarmForNative } = await import("../marketVaultPricing");
const { vaultNativeUnits } = await import("../nativeVaultTrades");

type Chain = InstanceType<typeof SwarmChain>;
type Block = ReturnType<Chain["getChain"]>[number];
const ONE = 10n ** 18n;
const POOL = "community-pool";
const afterFork = (beats: number) => new Date(f.now - 600_000 + beats * 30_000).toISOString();

async function newMember() {
  const keys = await genIdentityKeyPair();
  const userId = await computeUserId(keys.publicKey);
  return { ...keys, userId, signer: signerFromKeys(userId, keys.publicKey, keys.privateKey) };
}
type Member = Awaited<ReturnType<typeof newMember>>;

async function forge(on: Chain, prev: Block, transactions: unknown[], timestamp: string, miner: Member): Promise<Block> {
  const block = { index: prev.index + 1, timestamp, transactions, previousHash: prev.hash, hash: "", nonce: 0, difficulty: 2,
    miner: miner.userId, merkleRoot: await calculateMerkleRoot(transactions as never), ...headerFor(prev, Date.parse(timestamp), miner.signer) };
  const mined = await (on as unknown as { mineBlock: (b: unknown) => Promise<Block> }).mineBlock(block);
  return { ...mined, producerSignature: await miner.signer.sign(mined.hash) };
}

let seq = 0;
const base = (id: string) => ({ id, fee: 0, nonce: ++seq, publicKey: "", signature: "", timestamp: new Date(f.now).toISOString() });
const rewards = (to: string) => [
  { ...base(`r-${++seq}`), type: "mining_reward", from: "system", to, amount: 47.5 },
  { ...base(`p-${++seq}`), type: "mining_reward", from: "system", to: POOL, amount: 2.5 },
];
const sign = (m: Member, tx: object) => signWalletTip({ ...tx, from: m.userId, publicKey: m.publicKey } as never, m.privateKey);
const payment = (m: Member, op: string, mintme: number) => sign(m, { ...base(`${op}:payment`), type: "custom_token_transfer", to: POOL, amount: mintme,
  meta: { currency: "MINTME", amountUnits: (BigInt(mintme) * ONE).toString(), marketVault: true, direction: "vault-buy", operationId: op } });
const payout = (to: string, op: string, swarm: number, id = `${op}:payout`) => ({ ...base(id), type: "credit_lock", from: POOL, to, amount: swarm,
  meta: { marketVault: true, direction: "vault-buy", operationId: op, paidAsset: "MINTME" } });
const sale = (m: Member, id: string, swarm: number, units: bigint) => sign(m, { ...base(id), type: "token_transfer", to: POOL, amount: swarm,
  meta: { marketVault: true, direction: "vault-sell", operationId: id, receivedAsset: "MINTME", receivedUnits: units.toString() } });

/** 1,000 SWARM in the pool (600 liquid), and 100 SWARM plus 50 MINTME for `member`. */
async function vaultChain(member: Member, miner: Member) {
  const chain = new SwarmChain();
  await chain.whenReady();
  const { NATIVE_MINTME_CUSTODY } = await import("../wallets/nativeMintmeLedger");
  const address = `0x${"a".repeat(40)}`, units = 50n * ONE;
  const deposit = { ...base(`mintme-sync:${address}:${units}`), type: "external_deposit", from: address, to: member.userId, amount: 50, publicKey: address,
    meta: { currency: "MINTME", custody: NATIVE_MINTME_CUSTODY, custodyAddress: address, mode: "sync", cumulativeUnits: `${units}`, amountUnits: `${units}` } };
  const first = await forge(chain, chain.getChain()[0], [
    { ...base("gift"), type: "pool_donate", from: "old-donor", to: POOL, amount: 1000 },
    { ...base("fund"), type: "token_transfer", from: "old-escrow", to: member.userId, amount: 100 },
    deposit, ...rewards(miner.userId),
  ], new Date(SPEND_CHECK_CUTOFF_MS - 60_000).toISOString(), miner);
  expect(await chain.appendPeerBlock(first)).toBe(true);
  f.chain = chain;
  f.user = { id: member.userId, publicKey: member.publicKey };
  f.key = member.privateKey;
  return { chain, first };
}
const tryBlock = async (chain: Chain, prev: Block, txs: unknown[], miner: Member, beats = 1) =>
  chain.appendPeerBlock(await forge(chain, prev, [...txs, ...rewards(miner.userId)], afterFork(beats), miner));

beforeEach(() => { f.vault = 0n; f.failRelease = false; });

describe("one MINTME and ETH curve for both directions", () => {
  const state = (pool: number) => ({ poolBalance: pool, knownMined: 5000 });
  it("never pays back more than went in, starting from either side", () => {
    for (const held of [0.5, 40, 5000]) for (const coin of ["MINTME", "ETH"] as const) for (const swarm of [0.001, 1, 5]) {
      const coins = quoteSwarmForNative(state(1000), coin, held, swarm, 1e9).out;
      expect(quoteNativeForSwarm(state(1000 + swarm), coin, held - coins, coins, 1e9).out).toBeLessThanOrEqual(swarm + 1e-9);
      const got = quoteNativeForSwarm(state(1000), coin, held, swarm, 1e9).out;
      expect(quoteSwarmForNative(state(1000 - got), coin, held + swarm, got, 1e9).out).toBeLessThanOrEqual(swarm + 1e-9);
    }
  });
  it("sells near the base rate from a small holding and takes at most 10% of it", () => {
    expect(quoteSwarmForNative(state(1000), "MINTME", 5, 1, 10)).toEqual({ out: expect.closeTo(0.108, 2), error: null });
    expect(quoteSwarmForNative(state(1000), "MINTME", 5, 10, 10).error).toMatch(/at most 0.5 MINTME/);
    expect(quoteSwarmForNative(state(1000), "ETH", 0, 1, 10).error).toMatch(/holds no ETH/);
  });
  it("keeps a spread on creator tokens", () => {
    const bought = quoteSwarmForCreatorToken(0.5, 1000, 10, 10).out;
    expect(quoteCreatorTokenForSwarm(state(1000), 0.5, bought, bought).out).toBeLessThan(10);
  });
});

describe("MINTME trades every peer checks", () => {
  it("accepts a paid trade and refuses an unpaid, repeated, overpriced or forged one", async () => {
    const [member, thief, miner] = await Promise.all([newMember(), newMember(), newMember()]);
    const { chain, first } = await vaultChain(member, miner);
    expect(await tryBlock(chain, first, [payout(member.userId, "none", 5)], miner)).toBe(false);
    expect(await tryBlock(chain, first, [await payment(member, "a", 1), payout(member.userId, "a", 5), payout(member.userId, "a", 5, "again")], miner)).toBe(false);
    expect(await tryBlock(chain, first, [await payment(member, "b", 1), payout(member.userId, "b", 60)], miner)).toBe(false);
    expect(await tryBlock(chain, first, [await payment(member, "c", 51)], miner)).toBe(false);
    expect(await tryBlock(chain, first, [{ ...await payment(member, "d", 1), publicKey: thief.publicKey }], miner)).toBe(false);
    expect(await tryBlock(chain, first, [await payment(member, "e", 1), payout(member.userId, "e", 9.8)], miner)).toBe(true);
    expect(chain.getNativeMintMeBalanceUnits(member.userId)).toBe(49n * ONE);
    expect(chain.getConfirmedBalance(member.userId)).toBeCloseTo(109.8);
  }, 60_000);

  it("sells only what the vault holds, near its price", async () => {
    const [member, miner] = await Promise.all([newMember(), newMember()]);
    const { chain, first } = await vaultChain(member, miner);
    expect(await tryBlock(chain, first, [await sale(member, "empty", 1, ONE / 10n)], miner)).toBe(false);
    expect(await tryBlock(chain, first, [await payment(member, "in", 20), await sale(member, "greedy", 1, ONE)], miner)).toBe(false);
    expect(await tryBlock(chain, first, [await payment(member, "in2", 20), await sale(member, "fair", 1, ONE / 10n)], miner)).toBe(true);
    expect(chain.getNativeMintMeBalanceUnits(member.userId)).toBe(30n * ONE + ONE / 10n);
    expect(vaultNativeUnits(chain.getChain().flatMap((b) => b.transactions), "MINTME")).toBe(20n * ONE - ONE / 10n);
    expect(chain.getConfirmedBalance(member.userId)).toBe(99);
  }, 60_000);

  it("sells MINTME mined for the community, whose vault has no key", async () => {
    const [member, miner] = await Promise.all([newMember(), newMember()]);
    const { chain, first } = await vaultChain(member, miner);
    f.vault = 40n * ONE;
    const { swapSwarmForNative } = await import("../marketVault");
    const quote = await swapSwarmForNative(member.userId, "MINTME", 2);
    expect(quote.out).toBeGreaterThan(0.2);
    const [tx] = chain.getPendingTransactions();
    expect(await tryBlock(chain, first, [tx], miner)).toBe(true);
    expect(chain.getPendingTransactions()).toEqual([]);
    expect(Number(chain.getNativeMintMeBalanceUnits(member.userId)) / 1e18).toBeCloseTo(50 + quote.out);
  }, 60_000);
});

describe("trading from the wallet", () => {
  it("pays MINTME for SWARM, and gives the MINTME back when the pool can't pay", async () => {
    const [member, miner] = await Promise.all([newMember(), newMember()]);
    const { chain, first } = await vaultChain(member, miner);
    const { swapNativeForSwarm } = await import("../marketVault");
    f.failRelease = true;
    await expect(swapNativeForSwarm(member.userId, "MINTME", 1)).rejects.toThrow("pool moved");
    expect(chain.getPendingTransactions()).toEqual([]);
    expect(chain.getNativeMintMeBalanceUnits(member.userId)).toBe(50n * ONE);
    f.failRelease = false;
    const quote = await swapNativeForSwarm(member.userId, "MINTME", 1);
    expect(quote.out).toBeCloseTo(600 / 61, 4);
    expect(await tryBlock(chain, first, chain.getPendingTransactions(), miner)).toBe(true);
    expect(chain.getNativeMintMeBalanceUnits(member.userId)).toBe(49n * ONE);
  }, 60_000);

  it("calls off both legs when the MINTME was spent elsewhere first", async () => {
    const [member, miner] = await Promise.all([newMember(), newMember()]);
    const { chain, first } = await vaultChain(member, miner);
    const { swapNativeForSwarm } = await import("../marketVault");
    await swapNativeForSwarm(member.userId, "MINTME", 5);
    expect(chain.getPendingTransactions()).toHaveLength(2);
    // Another device paid nearly all of it in first.
    expect(await tryBlock(chain, first, [await payment(member, "phone", 48)], miner)).toBe(true);
    expect(chain.getPendingTransactions()).toEqual([]);
    expect(chain.getNativeMintMeBalanceUnits(member.userId)).toBe(2n * ONE);
  }, 60_000);
});
