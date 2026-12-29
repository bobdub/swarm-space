/**
 * A creator token's deployment and what its vault really holds, on a real
 * chain: the price paid has to reach the vault, or the market must not stand
 * as if it had.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  now: Date.parse("2026-12-29T05:00:00Z"), user: null as null | { id: string; publicKey: string }, key: null as string | null, chain: null as unknown,
}));
vi.mock("@/lib/time/networkClock", () => ({ networkNow: () => f.now }));
vi.mock("../chainHealthBridge", () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {}, resolveFork: () => "keep" }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: () => f.user, getCachedPrivateKey: async () => f.key, WALLET_LOCK_EVENT: "wallet-lock-changed" }));
vi.mock("@/lib/storage/quotaGuard", () => ({ assertStorageWritable: async () => {} }));

const types = await import("../types");
types.SWARM_CONFIG.difficulty = 1;
const chainModule = await import("../chain");
const { SwarmChain } = chainModule;
vi.spyOn(chainModule, "getSwarmChain").mockImplementation(() => f.chain as never);
const { calculateMerkleRoot } = await import("../crypto");
const { genIdentityKeyPair, computeUserId } = await import("@/lib/crypto");
const { signWalletTip } = await import("../wallets/tipSignature");
const { headerFor, signerFromKeys } = await import("../blockHeader");
const { SPEND_CHECK_CUTOFF_MS } = await import("../issuance");
const { put, getAll } = await import("../../store");
const { getProfileToken } = await import("../storage");
const { getProfileTokenHolding } = await import("../profileTokenBalance");
const vaults = await import("../creatorVault");
const { creatorVaultBacking } = await import("../creatorVaultBacking");
const { vaultFromLedger } = await import("../creatorVaultLedger");
const { deployProfileToken } = await import("../profileToken");

type Chain = InstanceType<typeof SwarmChain>;
type Block = ReturnType<Chain["getChain"]>[number];
type Tx = Block["transactions"][number];
type Member = Awaited<ReturnType<typeof newMember>>;
const POOL = "community-pool";

async function newMember() {
  const keys = await genIdentityKeyPair();
  const userId = await computeUserId(keys.publicKey);
  return { ...keys, userId, signer: signerFromKeys(userId, keys.publicKey, keys.privateKey) };
}
let seq = 0;
const entry = (fields: Partial<Tx>): Tx => ({
  id: `t-${++seq}`, type: "token_transfer", from: "system", to: "swarm-network", amount: 0, fee: 0, nonce: ++seq,
  publicKey: "", signature: "", timestamp: new Date(f.now).toISOString(), ...fields,
} as Tx);
const signed = (by: Member, fields: Partial<Tx>) => signWalletTip(entry({ from: by.userId, publicKey: by.publicKey, ...fields }), by.privateKey);
async function forge(transactions: Tx[], at: number): Promise<Block> {
  const prev = chain.getLatestBlock();
  const all = [...transactions, entry({ type: "mining_reward", to: miner.userId, amount: 47.5 }), entry({ type: "mining_reward", to: POOL, amount: 2.5 })];
  const block = {
    index: prev.index + 1, timestamp: new Date(at).toISOString(), transactions: all, previousHash: prev.hash, hash: "", nonce: 0,
    difficulty: 1, miner: miner.userId, merkleRoot: await calculateMerkleRoot(all), ...headerFor(prev, at, miner.signer),
  };
  const mined = await (chain as unknown as { mineBlock(b: unknown): Promise<Block> }).mineBlock(block);
  return { ...mined, producerSignature: await miner.signer.sign(mined.hash) };
}
const accepts = async (...txs: Tx[]) => { f.now += 30_000; return chain.appendPeerBlock(await forge(txs, f.now)); };
const mine = async () => { f.now += 30_000; return chain.minePendingTransactions(miner.userId, undefined, { signer: miner.signer }); };

let chain: Chain, ann: Member, ben: Member, miner: Member;
const as = (m: Member, unlocked = true) => { f.user = { id: m.userId, publicKey: m.publicKey }; f.key = unlocked ? m.privateKey : null; };
const ledger = () => chain.getChain().flatMap((b) => b.transactions);
const credits = (m: Member, n: number) => put("creditBalances", { userId: m.userId, balance: n, totalEarned: n, totalSpent: 0, totalBurned: 0, lastUpdated: "" });
/** What a market page works out: the record's layers against the SWARM the vault holds. */
async function state(tokenId: string) {
  const vault = await vaults.getCreatorVault(tokenId);
  const address = `vault:creator:${tokenId}`;
  const held = chain.getSpendableBalance(address);
  return {
    layers: vault ? vault.buybackReserve + vault.stabilityFloor + vault.creatorEarnings + vault.communityContributed : null,
    held, mined: chain.getConfirmedBalance(address), backed: creatorVaultBacking(vault, held).backed,
    pending: chain.getPendingTransactions().map((t) => `${t.type}:${t.amount}`),
    explained: vaultFromLedger(ledger(), tokenId).explained,
  };
}

beforeEach(async () => {
  localStorage.clear();
  f.now += 10 * 24 * 60 * 60 * 1000;
  [ann, ben, miner] = await Promise.all([newMember(), newMember(), newMember()]);
  const { openDB } = await import("../../store");
  const db = await openDB();
  await Promise.all([...db.objectStoreNames].map((name) => new Promise<void>((done) => {
    const t = db.transaction(name, "readwrite"); t.objectStore(name).clear(); t.oncomplete = () => done(); t.onerror = () => done();
  })));
  chain = new SwarmChain();
  await chain.whenReady();
  f.chain = chain;
  expect(await chain.appendPeerBlock(await forge([
    entry({ type: "pool_donate", from: "old-donor", to: POOL, amount: 10_000 }),
    entry({ from: "old-escrow", to: ann.userId, amount: 150 }),
    entry({ from: "old-escrow", to: ben.userId, amount: 1000 }),
    entry({ type: "custom_token_transfer", from: ben.userId, to: POOL, amount: 5000, meta: { currency: "CREDITS", marketVault: true, direction: "donation" } }),
  ], SPEND_CHECK_CUTOFF_MS - 60_000))).toBe(true);
  as(ann);
});

describe("a creator token's deployment and the SWARM in its vault", () => {
  const landed = { layers: 100, held: 100, mined: 100, backed: true, pending: [], explained: true };

  it("paid in SWARM: the price is in the vault once mined, and the record is the ledger's", async () => {
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    expect(await state(token.tokenId)).toMatchObject({ layers: 100, held: 100, mined: 0, backed: true });
    await mine();
    expect(await state(token.tokenId)).toEqual(landed);
  });

  it("paid in Credits: the pool's SWARM is in the vault once mined", async () => {
    await credits(ann, 100_000);
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "credits" });
    await mine();
    expect(await state(token.tokenId)).toEqual(landed);
  });

  it("with the wallet locked: refused before anything is written", async () => {
    as(ann, false);
    await expect(deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" })).rejects.toThrow(/locked/i);
    expect(await getProfileToken(ann.userId)).toBeNull();
    expect(chain.getPendingTransactions()).toEqual([]);
  });

  it("whose SWARM was spent elsewhere first: the deployment is undone, not left standing on a vault that holds nothing", async () => {
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    expect((await getProfileTokenHolding(ann.userId, token.tokenId))?.amount).toBe(100);
    // Her other device's payment of 100 is mined by a peer before this one, so the chain can't fund the price.
    expect(await accepts(await signed(ann, { to: ben.userId, amount: 100 }))).toBe(true);
    await vi.waitFor(async () => expect(await getProfileToken(ann.userId)).toBeNull());
    // Neither the payment nor the deployment is left to be mined, and nothing of the market stays on the device.
    expect(chain.getPendingTransactions()).toEqual([]);
    expect(await vaults.getCreatorVault(token.tokenId)).toBeNull();
    expect(await getProfileTokenHolding(ann.userId, token.tokenId)).toBeNull();
    await mine();
    expect(ledger().some((tx) => tx.type === "profile_token_deploy")).toBe(false);
    // She was not charged: the 50 SWARM she has left is still hers.
    expect(chain.getSpendableBalance(ann.userId)).toBe(50);
    expect((await getAll<{ id: string; title: string }>("notifications")).map((n) => n.title)).toEqual(["ANN was not deployed"]);
  });
});
