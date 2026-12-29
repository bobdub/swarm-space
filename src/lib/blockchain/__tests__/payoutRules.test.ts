import "fake-indexeddb/auto";
import type { SwarmCoin } from "../types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  now: Date.parse("2027-02-01T12:00:00Z"), user: null as null | { id: string; publicKey: string }, key: null as string | null, chain: null as unknown,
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
const { tokenCurrency } = await import("../deposits/tokenNetworks");
const { getAll, put } = await import("../../store");
const { creatorMarketOf } = await import("../creatorMarketLedger");
const { creditReleaseRoom } = await import("../payoutRules");
const market = await import("../marketVault");
const vaults = await import("../creatorVault");
const { addVaultLiquidity } = await import("../creatorVaultLiquidity");
const { deployProfileToken } = await import("../profileToken");
const { getCreditBalance } = await import("../../credits");
const { getProfileTokenHolding } = await import("../profileTokenBalance");
const { listSwarmForSale, reserveListing, confirmPayment, settleListing, cancelListing } = await import("../coinMarket");
const sealed = await import("../sealedCoinMarket");
const { sealedCoinHistory } = await import("../sealedCoins");
const { buildPayloadEntry, sealLocalContent } = await import("../contentPayload");
const { payBuyIn, settleEscrow } = await import("@/lib/pub/stakes");
const stands = await import("@/lib/world/tradingStand/tradingStandStore");
const { VILLAGE_SHELF, villageStandScope } = await import("@/lib/world/tradingStand/villageStand");
const { SURPLUS_GOODS, surplusDeliveries } = await import("@/lib/brain/npc/villageSurplus");
const { getEarthPoseTime } = await import("@/lib/brain/earth");
const { CHEST_PURPOSES, VILLAGE_CHEST_ADDRESS, chestSlot, chestSpendId, chestSpendMeta } = await import("@/lib/world/tradingStand/villageChest");
const { payFromChest } = await import("@/lib/world/tradingStand/villageTab");
const { heldGood } = await import("@/lib/world/tradingStand/goods");
const { _resetHarvestedForTest, recordHarvestForResource } = await import("@/lib/remix/harvestedInventory");
const { _resetPlayModeForTest } = await import("@/lib/world/playMode");

type Chain = InstanceType<typeof SwarmChain>;
type Block = ReturnType<Chain["getChain"]>[number];
type Tx = Block["transactions"][number];
type Member = Awaited<ReturnType<typeof newMember>>;

const POOL = "community-pool";
const CONTRACT = `0x${"ab".repeat(20)}`;
const DREAMS = tokenCurrency(CONTRACT);
/** A token someone made themselves: real on its chain, worth nothing to anybody. */
const MADE_UP = `0x${"cd".repeat(20)}`;
const DAY = 24 * 60 * 60 * 1000;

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

let chain: Chain, ann: Member, ben: Member, miner: Member;
const as = (m: Member) => { f.user = { id: m.userId, publicKey: m.publicKey }; f.key = m.privateKey; };
/** What the mesh runtime says of this device; Market swaps need it to be mining. */
const mining = (miningActive: boolean) => Object.assign(window, { __swarmMeshState: { miningActive, connectedPeers: 1, updatedAt: Date.now() } });
/** Mine what is waiting; every entry of the trade must have been taken. */
async function settles() {
  f.now += 30_000;
  expect(await chain.minePendingTransactions(miner.userId, undefined, { signer: miner.signer })).not.toBeNull();
  expect(chain.getPendingTransactions().map((t) => `${t.type} ${t.from}→${t.to} ${JSON.stringify(t.meta)}`)).toEqual([]);
}
const ledger = () => chain.getChain().flatMap((b) => b.transactions);
const credits = (m: Member, n: number) => put("creditBalances", { userId: m.userId, balance: n, totalEarned: n, totalSpent: 0, totalBurned: 0, lastUpdated: "" });

/** 10,000 SWARM in the pool (6,000 liquid) and 1,000 for each member, with 200 tokens and 5,000 Credits in the vault. */
beforeEach(async () => {
  localStorage.clear();
  mining(true);
  f.now += 10 * DAY;
  [ann, ben, miner] = await Promise.all([newMember(), newMember(), newMember()]);
  const { openDB } = await import("../../store");
  const db = await openDB();
  await Promise.all([...db.objectStoreNames].map((name) => new Promise<void>((done) => {
    const t = db.transaction(name, "readwrite"); t.objectStore(name).clear(); t.oncomplete = () => done(); t.onerror = () => done();
  })));
  chain = new SwarmChain();
  await chain.whenReady();
  f.chain = chain;
  const old = SPEND_CHECK_CUTOFF_MS - 60_000;
  expect(await chain.appendPeerBlock(await forge([
    entry({ type: "pool_donate", from: "old-donor", to: POOL, amount: 10_000 }),
    entry({ from: "old-escrow", to: ann.userId, amount: 1000 }),
    entry({ from: "old-escrow", to: ben.userId, amount: 1000 }),
    entry({ type: "custom_token_transfer", from: "old-escrow", to: ann.userId, amount: 1000, meta: { currency: DREAMS } }),
    entry({ type: "custom_token_transfer", from: "old-escrow", to: ann.userId, amount: 5_000_000, meta: { currency: tokenCurrency(MADE_UP) } }),
    entry({ type: "custom_token_transfer", from: "old-escrow", to: POOL, amount: 200, meta: { currency: DREAMS } }),
    entry({ type: "custom_token_transfer", from: ben.userId, to: POOL, amount: 5000, meta: { currency: "CREDITS", marketVault: true, direction: "donation" } }),
  ], old))).toBe(true);
  as(ann);
});

describe("every trade the app makes is one peers accept", () => {
  it("Market Vault: Credits and tokens, both ways", async () => {
    await credits(ann, 100_000);
    await market.buySwarmFromVault(ann.userId, 100);
    await market.sellSwarmForCredits(ann.userId, 3);
    await settles();
    const { getAvailableTokenBalance } = await import("../deposits/customTokens");
    expect(getAvailableTokenBalance(ann.userId, CONTRACT)).toBe(1000);
    await market.swapTokenForSwarm(ann.userId, CONTRACT, 500);
    await settles();
    await market.swapSwarmForToken(ann.userId, CONTRACT, 100);
    await settles();
  });

  describe("a sealed coin", () => {
    type Wire = { getConnectedPeerIds(): string[]; send(c: string, peer: string, p: unknown): boolean; onMessage(): () => void };
    let sent: unknown[];
    let to: string[];
    let wire: Wire;
    let stop: () => void = () => {};
    const coins = () => getAll<SwarmCoin>("swarmCoins");
    const swarm = (m: Member) => chain.getConfirmedBalance(m.userId);
    /** Ann seals a 40 MB file and puts it on sale. */
    async function sealedCoin() {
      sent = []; to = [];
      wire = { getConnectedPeerIds: () => ["peer-1", "peer-2"], send: (_c, peer, p) => { sent.push(p); to.push(peer); return true; }, onMessage: () => () => {} };
      stop();
      stop = sealed.startSealedCoinMarket(wire);
      await put("manifests", { fileId: "film", mime: "video/mp4", size: 40_000_000, chunks: ["c1", "c2"], key: "never sent" });
      const entry = await buildPayloadEntry("posts", { id: "post-1", author: ann.userId, content: "A film", manifestIds: ["film"] });
      await put("swarmCoins", { coinId: "mined:ann:0", ownerId: ann.userId, status: "wallet", weight: 0, maxWeight: 100, wrappedTokens: [], minedAt: "2027-01-01T00:00:00Z", fillState: "filling", payloadEntries: [entry], sealBytes: entry.sizeBytes } satisfies SwarmCoin);
      expect(await sealLocalContent(ann.userId, "manual", "mined:ann:0")).toBe(1);
    }
    async function onSale() {
      await sealedCoin();
      const saleId = await sealed.sellSealedCoin(ann.userId, "mined:ann:0");
      await expect(sealed.sellSealedCoin(ann.userId, "mined:ann:0")).rejects.toThrow("Only a sealed coin");
      await settles();
      return saleId;
    }
    const offer = async (m: Member) => (await sealed.getSealedCoinView(m.userId)).offers[0];
    const step = async (m: Member) => { as(m); await sealed.settleSealedCoins(m.userId); await sealed.settleSealedCoins(m.userId); };
    afterEach(() => stop());

    it("is locked until it sells, and pays its seller once the buyer holds it", async () => {
      const saleId = await onSale();
      expect(swarm(ann)).toBe(999);
      expect(await sealedCoinHistory(await coins(), ann.userId)).toMatchObject([{ held: false }]);
      as(ben);
      const { price, bytes } = await offer(ben);
      // 1 SWARM for the coin, and 40 MB of the 1,074 MB one coin can seal.
      expect(price).toBeCloseTo(1 + bytes / 1_073_741_824, 3);
      const orderId = await sealed.buySealedCoin(ben.userId, saleId, price);
      await expect(sealed.buySealedCoin(ben.userId, saleId, price)).rejects.toThrow("already paid");
      expect((await sealed.getSealedCoinView(ben.userId)).buying).toEqual(new Set([saleId]));
      await settles();
      expect((await sealed.getSealedCoinView(ben.userId)).buying.size).toBe(0);
      // Nothing is handed over before the coin is released.
      await sealed.onSealedCoinMessage("peer-ann", { t: "want", saleId });
      expect(sent).toEqual([]);
      await step(ann);
      await settles();
      expect([swarm(ann), swarm(ben)]).toEqual([999, expect.closeTo(1001 - price, 6)]);
      await step(ben);
      expect(sent).toContainEqual({ t: "want", saleId });
      await expect(sealed.cancelSealedCoinOrder(ben.userId, orderId)).rejects.toThrow("can't be taken back");
      as(ann);
      sent = [];
      await sealed.onSealedCoinMessage("peer-ben", { t: "want", saleId });
      const parcel = sent[0] as { entries: { sizeBytes: number }[] };
      expect(JSON.stringify(parcel)).not.toContain("never sent");
      // A member between them asks on, once, and passes the coin back without keeping it.
      as(miner);
      [sent, to] = [[], []];
      const before = (await coins()).length;
      await sealed.onSealedCoinMessage("peer-1", { t: "want", saleId });
      await sealed.onSealedCoinMessage("peer-2", { t: "want", saleId });
      expect([sent, to]).toEqual([[{ t: "want", saleId }], ["peer-2"]]);
      [sent, to] = [[], []];
      await sealed.onSealedCoinMessage("peer-2", { ...parcel, entries: [] });
      expect(sent).toEqual([]);
      await sealed.onSealedCoinMessage("peer-2", parcel);
      expect([sent, to]).toEqual([[parcel], ["peer-1"]]);
      expect(await coins()).toHaveLength(before);
      stop();
      stop = sealed.startSealedCoinMarket(wire);
      as(ben);
      // Data that isn't what was listed pays nobody.
      await sealed.onSealedCoinMessage("peer-ann", { ...parcel, entries: [{ ...parcel.entries[0], id: "another post" }] });
      expect(sealedCoinHistory(await coins(), ben.userId)).toEqual([]);
      await sealed.onSealedCoinMessage("peer-ann", parcel);
      await step(ben);
      await settles();
      expect(swarm(ann)).toBeCloseTo(999 + price, 6);
      expect(sealedCoinHistory(await coins(), ben.userId)).toMatchObject([{ held: true, bytes, entries: 1 }]);
      await step(ann);
      expect(sealedCoinHistory(await coins(), ann.userId)).toEqual([]);
      const told = (await getAll<{ userId: string; title: string }>("notifications")).filter((n) => n.userId === ann.userId).map((n) => n.title);
      expect(told.sort()).toEqual(["You were paid for your sealed coin", "Your sealed coin was bought"]);
      expect(chain.getPendingTransactions()).toEqual([]);
    });

    it("stays on the shelf when the ledger is followed at the same moment, or from another tab", async () => {
      await sealedCoin();
      const shelf = async () => (await coins()).find((c) => c.coinId === "mined:ann:0")!;
      const [saleId] = await Promise.all([sealed.sellSealedCoin(ann.userId, "mined:ann:0"), sealed.settleSealedCoins(ann.userId)]);
      expect((await shelf()).vaultAddress).toBe(`market_escrow:${saleId}`);
      await settles();
      // Something put it back in the wallet while the ledger has it on sale.
      const { vaultAddress: _sale, locked: _locked, ...rest } = await shelf();
      await put("swarmCoins", { ...rest, status: "wallet" });
      await step(ann);
      expect(await shelf()).toMatchObject({ status: "vaulted", vaultAddress: `market_escrow:${saleId}` });
      // A listing this device can't see: the coin waits half an hour, then comes back.
      await put("swarmCoins", { ...await shelf(), coinId: "mined:ann:9", vaultAddress: "market_escrow:lost", custodyChain: [{ at: new Date().toISOString(), from: ann.userId, to: "market_escrow:lost", reason: "" }] });
      const lost = async () => (await coins()).find((c) => c.coinId === "mined:ann:9")!;
      await step(ann);
      expect((await lost()).status).toBe("vaulted");
      await put("swarmCoins", { ...await lost(), custodyChain: [{ at: new Date(Date.now() - 31 * 60_000).toISOString(), from: ann.userId, to: "market_escrow:lost", reason: "" }] });
      await step(ann);
      expect((await lost()).status).toBe("wallet");
    });

    it("goes to the first buyer, and gives the others their SWARM back", async () => {
      const saleId = await onSale();
      as(ben);
      const { price } = await offer(ben);
      await sealed.buySealedCoin(ben.userId, saleId, price);
      // The seller changes their mind in the same block as the order.
      as(ann);
      await sealed.withdrawSealedCoin(ann.userId, saleId);
      await settles();
      await step(ann);
      expect(sealedCoinHistory(await coins(), ann.userId)).toMatchObject([{ held: true }]);
      await step(ben);
      await settles();
      expect([swarm(ann), swarm(ben)]).toEqual([1000, 1000]);
    });

    it("isn't released for less than its price, and an order called off in time leaves nothing waiting", async () => {
      const saleId = await onSale();
      expect(await accepts(await signed(ben, { type: "coin_market_list", to: "market_escrow:low", amount: 0.5, meta: { listingId: "low", kind: "sealed-coin-order", saleId } }))).toBe(true);
      await step(ann);
      expect(chain.getPendingTransactions()).toEqual([]);
      as(ben);
      const orderId = await sealed.buySealedCoin(ben.userId, saleId, (await offer(ben)).price).catch((e: Error) => e.message);
      expect(orderId).toContain("already paid");
      await sealed.cancelSealedCoinOrder(ben.userId, "low");
      await settles();
      const second = await sealed.buySealedCoin(ben.userId, saleId, (await offer(ben)).price);
      await settles();
      // Ben takes the order back while Ann releases the coin: his entry came first, so hers is called off.
      await sealed.cancelSealedCoinOrder(ben.userId, second);
      as(ann);
      await sealed.settleSealedCoins(ann.userId);
      f.now += 30_000;
      await chain.minePendingTransactions(miner.userId, undefined, { signer: miner.signer });
      expect(chain.getPendingTransactions()).toEqual([]);
      expect([swarm(ann), swarm(ben)]).toEqual([999, 1000]);
      expect((await offer(ben)).id).toBe(saleId);
    });
  });

  it("no swap at the SWARM Market while the member isn't mining, and nothing is taken", async () => {
    const assets = await import("../creatorMarketAssets");
    const { getAvailableTokenBalance } = await import("../deposits/customTokens");
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    await credits(ann, 100_000);
    const swarm = chain.getBalance(ann.userId);
    const dreams = { kind: "token", ref: CONTRACT } as const;
    mining(false);
    for (const swap of [
      () => market.buySwarmFromVault(ann.userId, 1), () => market.sellSwarmForCredits(ann.userId, 1),
      () => market.swapTokenForSwarm(ann.userId, CONTRACT, 500), () => market.swapSwarmForToken(ann.userId, CONTRACT, 1),
      () => market.swapNativeForSwarm(ann.userId, "MINTME", 1), () => market.swapSwarmForNative(ann.userId, "MINTME", 1),
      () => market.swapCreatorTokenForSwarm(ann.userId, token.tokenId, 1, 0.8), () => market.swapSwarmForCreatorToken(ann.userId, token.tokenId, 1, 0.8),
      () => assets.addLiquidityWith({ creatorId: ann.userId, tokenId: token.tokenId, asset: dreams, amount: 500 }),
    ]) await expect(swap()).rejects.toThrow("you must be mining");
    for (const quote of [assets.quotePay, assets.quoteReceive, assets.quoteSwap]) {
      expect((await quote(ann.userId, dreams, 1)).error).toContain("you must be mining");
    }
    expect(chain.getPendingTransactions()).toEqual([]);
    expect(chain.getBalance(ann.userId)).toBe(swarm);
    expect(getAvailableTokenBalance(ann.userId, CONTRACT)).toBe(1000);
    expect(await getCreditBalance(ann.userId)).toBe(100_000);
    // Selling back to the creator's own vault is no swap: a holder can always leave.
    await vaults.sellCreatorTokens({ sellerId: ann.userId, tokenId: token.tokenId, tokens: 1 });
    await settles();
  });

  it("mining that has just stopped is not mining, but a block mined in the last minute counts, as the Whitepaper says", async () => {
    const { saveMiningSession } = await import("../storage");
    const ended = { id: "s1", userId: ann.userId, status: "completed", startedAt: new Date(Date.now() - 600_000).toISOString(), endedAt: new Date(Date.now() - 1_000).toISOString() };
    await saveMiningSession(ended as never);
    mining(false);
    expect(await market.swapGateProblem(ann.userId)).toContain("you must be mining");
    // A session left marked active by a closed tab doesn't count while the mesh says otherwise, nor do heavy coins.
    await saveMiningSession({ ...ended, status: "active", endedAt: undefined } as never);
    await put("swarmCoins", { coinId: "heavy", ownerId: ann.userId, status: "wallet", weight: 90, maxWeight: 100, wrappedTokens: [] });
    expect(await market.swapGateProblem(ann.userId)).toContain("you must be mining");
    f.now += 30_000;
    await chain.minePendingTransactions(miner.userId, undefined, { signer: miner.signer, allowEmpty: true });
    expect(await market.swapGateProblem(ann.userId)).toContain("you must be mining");
    expect(await market.swapGateProblem(miner.userId)).toBeNull();
    f.now += 61_000;
    expect(await market.swapGateProblem(miner.userId)).toContain("you must be mining");
    mining(true);
    expect(await market.swapGateProblem(ann.userId)).toBeNull();
  });

  describe("a Credits purchase that is cut short", () => {
    const trades = () => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.includes("credit-trades")) ?? "") ?? "[]") as { id: string }[];
    const stop = (when: "before" | "after") => {
      const add = chain.addTransaction.bind(chain);
      return vi.spyOn(chain, "addTransaction").mockImplementationOnce((tx) => { if (when === "after") add(tx); throw new Error("stopped"); });
    };

    it("gives the Credits back once when its SWARM can't be queued", async () => {
      await credits(ann, 100_000);
      stop("before");
      await expect(market.buySwarmFromVault(ann.userId, 1)).rejects.toThrow("stopped");
      expect(await getCreditBalance(ann.userId)).toBe(100_000);
      expect(chain.getPendingTransactions()).toEqual([]);
      expect(trades()).toEqual([]);
      const { refundCharge } = await import("../../credits");
      const { getAll } = await import("../../store");
      const [charge] = (await getAll<{ id: string; fromUserId: string }>("creditTransactions")).filter((t) => t.fromUserId === ann.userId);
      expect(await refundCharge(ann.userId, charge.id)).toBe(false);
      expect(await getCreditBalance(ann.userId)).toBe(100_000);
      // And the member can try again.
      await market.buySwarmFromVault(ann.userId, 1);
      expect(await getCreditBalance(ann.userId)).toBeLessThan(100_000);
      await settles();
    });

    it("is not refunded when its SWARM was queued after all", async () => {
      await credits(ann, 100_000);
      stop("after");
      const { credits: paid } = await market.buySwarmFromVault(ann.userId, 1);
      expect(await getCreditBalance(ann.userId)).toBe(100_000 - paid);
      await settles();
      expect(chain.getBalance(ann.userId)).toBe(1001);
    });

    it("gets its SWARM once when the tab closed in between, however often it is asked", async () => {
      const { settleCreditTrades } = await import("../creditTrades");
      await credits(ann, 100_000);
      const { credits: paid } = await market.buySwarmFromVault(ann.userId, 1);
      const [payout] = chain.getPendingTransactions();
      chain.withdrawPending(payout.id); // the queue never reached the disk
      await Promise.all([settleCreditTrades(ann.userId), settleCreditTrades(ann.userId)]);
      expect(chain.getPendingTransactions().map((t) => t.id)).toEqual([payout.id]);
      await settles();
      expect(chain.getBalance(ann.userId)).toBe(1001);
      expect(await getCreditBalance(ann.userId)).toBe(100_000 - paid);
      await settleCreditTrades(ann.userId);
      expect(trades()).toEqual([]);
      expect(chain.getPendingTransactions()).toEqual([]);
      // Nor can the same payout be paid twice by a peer that kept a copy.
      expect(await accepts(payout)).toBe(false);
    });

    it("is paid once when a wrap is tried again after its SWARM was queued, or lost", async () => {
      const { payCreditsForSwarm } = await import("../creditTrades");
      await credits(ann, 1000);
      const wrap = { id: "wrap:r1", userId: ann.userId, credits: 100, label: "wrap", release: { to: ann.userId, amount: 1, reason: "wrap" } };
      await payCreditsForSwarm(wrap);
      await payCreditsForSwarm(wrap);
      expect(await getCreditBalance(ann.userId)).toBe(900);
      chain.withdrawPending("wrap:r1");
      stop("before");
      await payCreditsForSwarm(wrap); // can't be queued now: stays paid, and waits
      expect(trades().map((t) => t.id)).toEqual(["wrap:r1"]);
      await payCreditsForSwarm(wrap);
      expect(await getCreditBalance(ann.userId)).toBe(900);
      await settles();
      await payCreditsForSwarm(wrap);
      expect(chain.getPendingTransactions()).toEqual([]);
      expect(chain.getBalance(ann.userId)).toBe(1001);
      expect(await getCreditBalance(ann.userId)).toBe(900);
    });

    it("takes nothing for a trade whose Credits were spent elsewhere first", async () => {
      await credits(ann, 200);
      const both = await Promise.allSettled([market.buySwarmFromVault(ann.userId, 1), (await import("../../credits")).deductCredits(ann.userId, 150, "something else")]);
      expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(chain.getPendingTransactions().length).toBe(both[0].status === "fulfilled" ? 1 : 0);
      expect(await getCreditBalance(ann.userId)).toBeGreaterThanOrEqual(0);
    });
  });

  it("a swap whose payout can't be queued takes its payment back", async () => {
    const { getAvailableTokenBalance } = await import("../deposits/customTokens");
    const swarm = chain.getBalance(ann.userId);
    for (const swap of [() => market.swapTokenForSwarm(ann.userId, CONTRACT, 500), () => market.swapSwarmForToken(ann.userId, CONTRACT, 1), () => market.sellSwarmForCredits(ann.userId, 1)]) {
      const add = chain.addTransaction.bind(chain);
      const spy = vi.spyOn(chain, "addTransaction").mockImplementation((tx) => { if (tx.meta?.tradeLeg === "payout") throw new Error("stopped"); add(tx); });
      await expect(swap()).rejects.toThrow("stopped");
      spy.mockRestore();
      expect(chain.getPendingTransactions()).toEqual([]);
    }
    expect(getAvailableTokenBalance(ann.userId, CONTRACT)).toBe(1000);
    expect(chain.getBalance(ann.userId)).toBe(swarm);
    expect(await getCreditBalance(ann.userId)).toBe(0);
  });

  it("every payment into a creator vault is split over its layers, and the community's 5% reaches the pool", async () => {
    const pool = () => chain.getConfirmedBalance(POOL);
    const share = async (pays: () => Promise<unknown>) => { const before = pool(); await pays(); await settles(); return pool() - before; };
    let tokenId = "";
    expect(await share(async () => { tokenId = (await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" })).token.tokenId; })).toBeCloseTo(5, 6);
    as(ben);
    let cost = 0;
    expect(await share(async () => { cost = (await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId, tokens: 20 })).cost; })).toBeCloseTo(cost * 0.05, 5);
    as(ann);
    expect(await share(() => addVaultLiquidity({ creatorId: ann.userId, tokenId, amount: 20 }))).toBeCloseTo(1, 6);
    // Credits: the pool pays 2 SWARM in and gets its share of them back.
    await credits(ann, 200);
    const { depositAssetToCreatorVault } = await import("../creatorVaultAssets");
    expect(await share(() => depositAssetToCreatorVault({ fromId: ann.userId, tokenId, asset: { kind: "credits" }, amount: 200 }))).toBeCloseTo(-1.9, 6);
    // Two members buying at once each pass on their own.
    let second = 0;
    expect(await share(async () => {
      as(ben); cost = (await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId, tokens: 3 })).cost;
      as(ann); second = (await vaults.buyCreatorTokens({ buyerId: ann.userId, tokenId, tokens: 2 })).cost;
    })).toBeCloseTo((cost + second) * 0.05, 5);
    const { vaultFromLedger } = await import("../creatorVaultLedger");
    const { vault, explained } = vaultFromLedger(ledger(), tokenId);
    expect(explained).toBe(true);
    expect(vault.communityForwarded).toBeCloseTo(vault.communityContributed, 6);
    expect(vault.communityContributed).toBeCloseTo(vault.totalDeposited * 0.05, 5);
    expect(vault.creatorEarnings).toBeCloseTo(vault.totalDeposited * 0.15, 5);
    expect(vault.buybackReserve).toBeCloseTo(vault.totalDeposited * 0.4, 5);
    expect(vault.stabilityFloor).toBeCloseTo(vault.totalDeposited * 0.4, 5);
    expect(chain.getConfirmedBalance(`vault:creator:${tokenId}`)).toBeCloseTo(vault.totalDeposited * 0.95, 5);
  });

  it("Credits put in a vault are wrapped once, when the tab closed before or after their release was queued", async () => {
    const { token: { tokenId } } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    const { depositAssetToCreatorVault } = await import("../creatorVaultAssets");
    const deposit = (amount: number) => depositAssetToCreatorVault({ fromId: ann.userId, tokenId, asset: { kind: "credits" }, amount });
    const wrapped = () => ledger().filter((tx) => tx.type === "credit_lock" && tx.to === `vault:creator:${tokenId}`).map((tx) => tx.amount);
    await credits(ann, 1000);
    for (const queued of [true, false]) {
      const before = (await vaults.getCreatorVault(tokenId))!;
      const start = wrapped().length;
      await deposit(200);
      const release = chain.getPendingTransactions().find((tx) => tx.type === "credit_lock")!;
      // As the closed tab left it: the Credits still staged, the release queued or lost.
      await vaults.saveCreatorVault({ ...before, stagedCredits: 200, wrapping: { id: release.id, swarm: 2 } } as never);
      if (!queued) for (const tx of chain.getPendingTransactions()) chain.withdrawPending(tx.id);
      expect(await deposit(100)).toMatchObject({ liquidSwarm: 3, stagedCredits: 0 });
      await settles();
      expect(wrapped().slice(start).sort()).toEqual([1, 2]);
      const { vaultFromLedger } = await import("../creatorVaultLedger");
      expect((await vaults.getCreatorVault(tokenId))!.totalDeposited).toBeCloseTo(vaultFromLedger(ledger(), tokenId).vault.totalDeposited, 6);
    }
  });

  it("shares an older version left in a vault go to the pool with the creator's next top-up, once", async () => {
    const { token: { tokenId } } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    const passedOn = chain.getPendingTransactions().find((tx) => tx.meta?.layer === "community")!;
    chain.withdrawPending(passedOn.id);
    await settles();
    const before = chain.getConfirmedBalance(POOL);
    await addVaultLiquidity({ creatorId: ann.userId, tokenId, amount: 20 });
    await settles();
    expect(chain.getConfirmedBalance(POOL) - before).toBeCloseTo(6, 6);
    await addVaultLiquidity({ creatorId: ann.userId, tokenId, amount: 20 });
    await settles();
    expect(chain.getConfirmedBalance(POOL) - before).toBeCloseTo(7, 6);
  });

  it("a member's own SWARM can always be donated to the community pool, a creator's earnings too", async () => {
    const { donateToRewardPool } = await import("../creditWrapping");
    const { token: { tokenId } } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    const before = chain.getConfirmedBalance(POOL);
    await vaults.withdrawCreatorEarnings({ creatorId: ann.userId, tokenId, amount: 15 });
    await donateToRewardPool(ann.userId, 200);
    await settles();
    expect(chain.getConfirmedBalance(POOL) - before).toBeCloseTo(200, 6);
  });

  it("a creator market from launch to close", async () => {
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    await addVaultLiquidity({ creatorId: ann.userId, tokenId: token.tokenId, amount: 50 });
    as(ben);
    await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId: token.tokenId, tokens: 140 });
    await settles();
    expect(creatorMarketOf(ledger(), token.tokenId).creator).toBe(ann.userId);
    expect(creatorMarketOf(ledger(), token.tokenId).circulating).toBeCloseTo(240, 6);
    await vaults.sellCreatorTokens({ sellerId: ben.userId, tokenId: token.tokenId, tokens: 40 });
    await settles();
    const spot = await market.getCreatorMarketRate(token.tokenId);
    const rate = await market.getCreatorMarketRate(token.tokenId, 60);
    // Sixty at once are worth less each than one.
    expect(rate).toBeLessThan(spot);
    await market.swapCreatorTokenForSwarm(ben.userId, token.tokenId, 60, rate);
    await settles();
    expect(creatorMarketOf(ledger(), token.tokenId).held(ben.userId)).toBeCloseTo(40, 6);
    expect((await getProfileTokenHolding(ben.userId, token.tokenId))?.amount).toBeCloseTo(40, 6);
    await market.swapSwarmForCreatorToken(ben.userId, token.tokenId, 1, await market.getCreatorMarketRate(token.tokenId));
    await settles();
    as(ann);
    const vault = await vaults.getCreatorVault(token.tokenId);
    await vaults.withdrawCreatorEarnings({ creatorId: ann.userId, tokenId: token.tokenId, amount: vault!.creatorEarnings });
    await vaults.closeCreatorMarket({ creatorId: ann.userId, tokenId: token.tokenId });
    await settles();
  });

  it("a creator token at its vault-backed price: raised by a buy, lowered by a sell, lifted by added liquidity", async () => {
    const { vaultFromLedger, sameAsLedger } = await import("../creatorVaultLedger");
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    const price = () => creatorMarketOf(ledger(), token.tokenId).price;
    expect(price()).toBeCloseTo(1.6, 9);
    as(ben);
    const swarm = chain.getBalance(ben.userId);
    const { cost } = await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId: token.tokenId, tokens: 10 });
    await settles();
    expect(cost).toBeCloseTo(21, 6);
    expect(creatorMarketOf(ledger(), token.tokenId).held(ben.userId)).toBeCloseTo(10, 6);
    expect(price()).toBeCloseTo(1.76, 6);
    as(ann);
    await addVaultLiquidity({ creatorId: ann.userId, tokenId: token.tokenId, amount: 20 });
    await settles();
    expect(creatorMarketOf(ledger(), token.tokenId).circulating).toBeCloseTo(110, 6);
    expect(price()).toBeCloseTo((2 * 112.8) / 110, 6);
    as(ben);
    const { proceeds, source } = await vaults.sellCreatorTokens({ sellerId: ben.userId, tokenId: token.tokenId, tokens: 10 });
    await settles();
    expect(source).toBe("backing");
    expect(proceeds).toBeCloseTo(112.8 * (1 - (100 / 110) ** 2), 5);
    expect(chain.getBalance(ben.userId)).toBeCloseTo(swarm - cost + proceeds, 5);
    expect(price()).toBeCloseTo((2 * 112.8 * (100 / 110) ** 2) / 100, 5);
    // The device's record is the one the ledger gives every peer.
    const view = vaultFromLedger(ledger(), token.tokenId);
    expect(view.explained).toBe(true);
    expect(sameAsLedger((await vaults.getCreatorVault(token.tokenId))!, view.vault)).toBe(true);
  });

  it("a creator token bought with another asset and sold for one, through the SWARM Market", async () => {
    const assets = await import("../creatorMarketAssets");
    const { getAvailableTokenBalance } = await import("../deposits/customTokens");
    as(ben);
    const { token } = await deployProfileToken({ userId: ben.userId, name: "Ben", ticker: "BEN", paymentAsset: "swarm" });
    await settles();
    as(ann);
    // Dreams is in her wallet's list, as asset discovery leaves it.
    localStorage.setItem(`swarm-custom-tokens:${ann.userId}`, JSON.stringify([{ address: CONTRACT, symbol: "DREAMS", decimals: 12 }]));
    expect((await assets.listPayAssets(ann.userId, token.tokenId)).map((a) => a.key)).toContain(`token:${CONTRACT}`);
    // Half a token takes the backing from 80 to 80 · 1.005² = 80.802; the rest is the creator's and the community's. Ann pays it in Dreams.
    const cost = vaults.quoteBuy(await vaults.getCreatorVault(token.tokenId), 0.5).cost;
    expect(cost).toBeCloseTo(1.0025, 6);
    const quote = await assets.quotePay(ann.userId, { kind: "token", ref: CONTRACT }, cost);
    expect(quote.error).toBeNull();
    const swarmBefore = chain.getBalance(ann.userId);
    const paid = await assets.payWith(ann.userId, { kind: "token", ref: CONTRACT }, cost);
    expect(paid).toBeCloseTo(quote.amount, 6);
    await vaults.buyCreatorTokens({ buyerId: ann.userId, tokenId: token.tokenId, tokens: 0.5 });
    await settles();
    expect(getAvailableTokenBalance(ann.userId, CONTRACT)).toBeCloseTo(1000 - paid, 6);
    // The swap covered the purchase: her SWARM is where it was, give or take the rounding.
    expect(chain.getBalance(ann.userId) - swarmBefore).toBeGreaterThanOrEqual(0);
    expect(chain.getBalance(ann.userId) - swarmBefore).toBeLessThan(0.001);
    expect(creatorMarketOf(ledger(), token.tokenId).held(ann.userId)).toBeCloseTo(0.5, 6);
    // The purchase raised the price.
    expect(creatorMarketOf(ledger(), token.tokenId).price).toBeCloseTo(1.608, 5);

    expect((await assets.listReceiveAssets(ann.userId, token.tokenId)).map((a) => a.key)).toContain(`token:${CONTRACT}`);
    const { proceeds } = await vaults.sellCreatorTokens({ sellerId: ann.userId, tokenId: token.tokenId, tokens: 0.25 });
    expect(proceeds).toBeCloseTo(80.802 * (1 - (100.25 / 100.5) ** 2), 5);
    const offered = await assets.quoteReceive(ann.userId, { kind: "token", ref: CONTRACT }, proceeds);
    expect(offered.error).toBeNull();
    const dreamsBefore = getAvailableTokenBalance(ann.userId, CONTRACT);
    expect(await assets.receiveIn(ann.userId, { kind: "token", ref: CONTRACT }, proceeds)).toBeCloseTo(offered.amount, 6);
    await settles();
    expect(getAvailableTokenBalance(ann.userId, CONTRACT) - dreamsBefore).toBeCloseTo(offered.amount, 6);
    expect(creatorMarketOf(ledger(), token.tokenId).held(ann.userId)).toBeCloseTo(0.25, 6);
    expect(creatorMarketOf(ledger(), token.tokenId).price).toBeCloseTo(1.604, 5);
  });

  it("another asset added to a creator vault becomes SWARM in its layers, lifts the price and mints nothing", async () => {
    const assets = await import("../creatorMarketAssets");
    const { vaultFromLedger, sameAsLedger } = await import("../creatorVaultLedger");
    const { getAvailableTokenBalance } = await import("../deposits/customTokens");
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    const before = creatorMarketOf(ledger(), token.tokenId);
    const dreams = { kind: "token", ref: CONTRACT } as const;
    const add = (creatorId: string, asset: Parameters<typeof assets.addLiquidityWith>[0]["asset"], amount: number) =>
      assets.addLiquidityWith({ creatorId, tokenId: token.tokenId, asset, amount });
    const quote = await assets.quoteSwap(ann.userId, dreams, 500);
    expect(quote.error).toBeNull();
    const got = await add(ann.userId, dreams, 500);
    await settles();
    expect(got).toBeCloseTo(quote.amount, 6);
    expect(got).toBeGreaterThan(0);
    expect(getAvailableTokenBalance(ann.userId, CONTRACT)).toBe(500);
    const after = creatorMarketOf(ledger(), token.tokenId);
    expect(after.circulating).toBe(before.circulating);
    expect(after.backing).toBeCloseTo(before.backing + got * 0.8, 5);
    expect(after.price).toBeGreaterThan(before.price);
    const view = vaultFromLedger(ledger(), token.tokenId);
    expect(view.explained).toBe(true);
    expect(sameAsLedger((await vaults.getCreatorVault(token.tokenId))!, view.vault)).toBe(true);

    // Refused before anything is swapped: more than she has, the vault's own token, and someone else's vault.
    await expect(add(ann.userId, dreams, 501)).rejects.toThrow("More than your available");
    await expect(add(ann.userId, { kind: "creator", tokenId: token.tokenId }, 1)).rejects.toThrow("its own token");
    as(ben);
    const { token: benToken } = await deployProfileToken({ userId: ben.userId, name: "Ben", ticker: "BEN", paymentAsset: "swarm" });
    await settles();
    await expect(add(ben.userId, { kind: "creator", tokenId: benToken.tokenId }, 1)).rejects.toThrow("Only the creator");
    expect(creatorMarketOf(ledger(), benToken.tokenId).held(ben.userId)).toBeCloseTo(100, 6);
    expect(getAvailableTokenBalance(ann.userId, CONTRACT)).toBe(500);
  });

  it("a made-up token put in a creator vault takes what swapping it takes from the SWARM Market, and its owner gets out less", async () => {
    const assets = await import("../creatorMarketAssets");
    const madeUp = { kind: "token", ref: MADE_UP } as const;
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    const swap = await assets.quoteSwap(ann.userId, madeUp, 500_000);
    expect(swap.error).toBeNull();
    const wallet = chain.getBalance(ann.userId);
    const got = await assets.addLiquidityWith({ creatorId: ann.userId, tokenId: token.tokenId, asset: madeUp, amount: 500_000 });
    await settles();
    expect(got).toBe(swap.amount);
    // She takes everything out of the vault again: every token sold, every earning claimed.
    const { proceeds } = await vaults.sellCreatorTokens({ sellerId: ann.userId, tokenId: token.tokenId, tokens: 100 });
    const { creatorEarnings } = (await vaults.getCreatorVault(token.tokenId))!;
    await vaults.withdrawCreatorEarnings({ creatorId: ann.userId, tokenId: token.tokenId, amount: creatorEarnings });
    await settles();
    // 95 of the 100 SWARM she opened with comes back by the same way, deposit or not.
    const taken = chain.getBalance(ann.userId) - wallet - 95;
    expect(proceeds + creatorEarnings - 95).toBeCloseTo(taken, 4);
    expect(taken).toBeCloseTo(got * 0.95, 3);
  });

  it("a creator token bought with Credits and with another creator token, and sold for Credits", async () => {
    const assets = await import("../creatorMarketAssets");
    const { token: annToken } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    as(ben);
    const { token: benToken } = await deployProfileToken({ userId: ben.userId, name: "Ben", ticker: "BEN", paymentAsset: "swarm" });
    await settles();
    // Ben pays for ANN with the BEN he opened his own market with.
    const pays = (await assets.listPayAssets(ben.userId, annToken.tokenId)).map((a) => a.key);
    expect(pays).toContain(`creator:${benToken.tokenId}`);
    expect(pays).not.toContain(`creator:${annToken.tokenId}`);
    const cost = vaults.quoteBuy(await vaults.getCreatorVault(annToken.tokenId), 3).cost;
    const inBen = await assets.quotePay(ben.userId, { kind: "creator", tokenId: benToken.tokenId }, cost);
    expect(inBen.error).toBeNull();
    await assets.payWith(ben.userId, { kind: "creator", tokenId: benToken.tokenId }, cost);
    await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId: annToken.tokenId, tokens: 3 });
    await settles();
    expect(creatorMarketOf(ledger(), annToken.tokenId).held(ben.userId)).toBeCloseTo(3, 6);
    expect(creatorMarketOf(ledger(), benToken.tokenId).held(ben.userId)).toBeCloseTo(100 - inBen.amount, 6);

    // And with Credits, then sells one back for Credits.
    await credits(ben, 10_000);
    const again = vaults.quoteBuy(await vaults.getCreatorVault(annToken.tokenId), 2).cost;
    const inCredits = await assets.quotePay(ben.userId, { kind: "credits" }, again);
    expect(inCredits.error).toBeNull();
    expect(await assets.payWith(ben.userId, { kind: "credits" }, again)).toBe(inCredits.amount);
    await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId: annToken.tokenId, tokens: 2 });
    await settles();
    expect(await getCreditBalance(ben.userId)).toBe(10_000 - inCredits.amount);
    const { proceeds } = await vaults.sellCreatorTokens({ sellerId: ben.userId, tokenId: annToken.tokenId, tokens: 1 });
    const offered = await assets.quoteReceive(ben.userId, { kind: "credits" }, proceeds);
    expect(offered.error).toBeNull();
    expect(await assets.receiveIn(ben.userId, { kind: "credits" }, proceeds)).toBe(offered.amount);
    await settles();
    expect(creatorMarketOf(ledger(), annToken.tokenId).held(ben.userId)).toBeCloseTo(4, 6);
  });

  it("a creator market launched with Credits", async () => {
    await credits(ann, 100_000);
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "credits" });
    await settles();
    expect(creatorMarketOf(ledger(), token.tokenId)).toMatchObject({ circulating: 100, backing: 80, creditBacking: 0, creditsDue: 0 });
  });

  it("a creator market launched with Credits on a day the Market Vault can release none: open at once, never asked for SWARM", async () => {
    const { openingDueOf, creditsDueOf, settleOpeningCredits, payOpeningDue, reconcileCreatorVault, vaultFromLedger, sameAsLedger } = await import("../creatorVaultLedger");
    await credits(ben, 1_000_000); as(ben);
    await market.buySwarmFromVault(ben.userId, 560);
    await settles();
    as(ann);
    await credits(ann, 100_000);
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "credits" });
    const { tokenId } = token;
    const paid = 100_000 - await getCreditBalance(ann.userId);
    expect(paid).toBeGreaterThanOrEqual(10_000);
    // The deployment is mined by itself; nothing is left waiting with it.
    await settles();
    expect(await openingDueOf(tokenId)).toBe(0);
    expect(await creditsDueOf(tokenId)).toBe(100);
    const swarm = chain.getBalance(ann.userId);
    await expect(payOpeningDue(ann.userId, tokenId)).rejects.toThrow(/nothing more to pay/);
    // Buyers come and go meanwhile, paid out of what buyers put in.
    as(ben);
    await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId, tokens: 20 });
    await settles();
    await vaults.sellCreatorTokens({ sellerId: ben.userId, tokenId, tokens: 5 });
    await settles();
    as(ann);
    await expect(vaults.sellCreatorTokens({ sellerId: ann.userId, tokenId, tokens: 1 })).rejects.toThrow(/once the Market Vault has released/);
    await expect(settleOpeningCredits(ann.userId, tokenId)).rejects.toThrow(/more SWARM for Credits today/);
    const price = creatorMarketOf(ledger(), tokenId).price;

    // The next day her own visit to the market settles it, once, for nothing more.
    f.now += DAY;
    await reconcileCreatorVault(tokenId);
    await reconcileCreatorVault(tokenId);
    await settles();
    expect(ledger().filter((tx) => tx.id === `creator-credits:${tokenId}`)).toHaveLength(1);
    expect(await creditsDueOf(tokenId)).toBe(0);
    expect(creatorMarketOf(ledger(), tokenId).price).toBeCloseTo(price, 6);
    expect(await getCreditBalance(ann.userId)).toBe(100_000 - paid);
    expect(chain.getBalance(ann.userId)).toBe(swarm);
    const view = vaultFromLedger(ledger(), tokenId);
    expect(view.explained).toBe(true);
    expect(sameAsLedger((await vaults.getCreatorVault(tokenId))!, view.vault)).toBe(true);
    expect((await vaults.sellCreatorTokens({ sellerId: ann.userId, tokenId, tokens: 1 })).proceeds).toBeGreaterThan(1.5);
    await settles();
  });

  it("a sell-back whose price another trade took is called off, and the seller keeps the tokens", async () => {
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    const { tokenId } = token;
    await settles();
    as(ben);
    await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId, tokens: 20 });
    await settles();
    const swarm = chain.getBalance(ben.userId);
    const { proceeds } = await vaults.sellCreatorTokens({ sellerId: ben.userId, tokenId, tokens: 10 });
    const his = chain.getPendingTransactions();
    // Ann's sale, made on her device, is mined by a peer first, after Ben signed out of this one and Ann in.
    as(ann);
    const before = creatorMarketOf(ledger(), tokenId);
    const { backedSellProceeds } = await import("../creatorPricing");
    const hers = backedSellProceeds(before, 40);
    expect(await accepts(await signed(ann, { from: `vault:creator:${tokenId}`, to: ann.userId, amount: hers, meta: { vaultCustody: true, direction: "release", tokenId, layer: "backing", tokens: 40 } as never }))).toBe(true);
    await vi.waitFor(async () => expect((await getProfileTokenHolding(ben.userId, tokenId))?.amount).toBeCloseTo(20, 6));
    expect(chain.getPendingTransactions()).toEqual([]);
    expect(chain.getBalance(ben.userId)).toBeCloseTo(swarm, 6);
    // Announced again by a peer that lags behind, or made on another device: this one gives nothing back.
    expect(await vaults.undoRefusedTrades(his)).toBe(0);
    expect(await vaults.undoRefusedTrades(his.map((tx) => ({ ...tx, meta: { ...tx.meta, operationId: "creator-sell:elsewhere" } })))).toBe(0);
    expect((await getProfileTokenHolding(ben.userId, tokenId))?.amount).toBeCloseTo(20, 6);
    // Signed in again, he can sell at the price that sale left.
    as(ben);
    const again = await vaults.sellCreatorTokens({ sellerId: ben.userId, tokenId, tokens: 10 });
    expect(again.proceeds).toBeLessThan(proceeds);
    await settles();
    expect(chain.getBalance(ben.userId)).toBeCloseTo(swarm + again.proceeds, 6);
  });

  it("a sell-back called off before the seller's device has finished writing it leaves the tokens with the seller, and no note", async () => {
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    const { tokenId } = token;
    await settles();
    as(ben);
    await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId, tokens: 20 });
    await settles();
    const custody = await import("../creatorVaultCustody");
    const { backedSellProceeds } = await import("../creatorPricing");
    const hers = backedSellProceeds(creatorMarketOf(ledger(), tokenId), 40);
    const release = custody.releaseFromCreatorVault;
    const spy = vi.spyOn(custody, "releaseFromCreatorVault").mockImplementationOnce(async (params) => {
      await release(params);
      expect(chain.getPendingTransactions()).toHaveLength(1);
      expect(await accepts(await signed(ann, { from: `vault:creator:${tokenId}`, to: ann.userId, amount: hers, meta: { vaultCustody: true, direction: "release", tokenId, layer: "backing", tokens: 40 } as never }))).toBe(true);
      expect(chain.getPendingTransactions()).toEqual([]);
    });
    await vaults.sellCreatorTokens({ sellerId: ben.userId, tokenId, tokens: 10 });
    spy.mockRestore();
    await vi.waitFor(async () => expect((await getProfileTokenHolding(ben.userId, tokenId))?.amount).toBeCloseTo(20, 6));
    expect(chain.getPendingTransactions()).toEqual([]);
  });

  it("creator tokens sold to the SWARM Market fetch no more than their vault would pay, so buying many to sell them there gains nothing", async () => {
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    as(ben);
    const { cost } = await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId: token.tokenId, tokens: 150 });
    await settles();
    const quote = await (await import("../creatorMarketAssets")).quoteSwap(ben.userId, { kind: "creator", tokenId: token.tokenId }, 150);
    expect(quote.error).toBeNull();
    expect(quote.amount).toBeCloseTo(cost * 0.8, 4);
    // Priced one by one they would fetch more than they cost, and peers don't take that payout.
    const atSpot = 150 * creatorMarketOf(ledger(), token.tokenId).price;
    expect(atSpot).toBeGreaterThan(cost);
    const payment = await signed(ben, { type: "custom_token_transfer", to: POOL, amount: 150, tokenId: token.tokenId, meta: { currency: `CREATOR:${token.tokenId}`, marketVault: true, operationId: "op-spot", tradeLeg: "payment" } as never });
    const payout = await signed(ben, { type: "credit_lock", from: POOL, to: ben.userId, amount: atSpot, meta: { marketVault: true, operationId: "op-spot", tradeLeg: "payout", creditsLocked: 0 } as never });
    expect(await accepts(payment, payout)).toBe(false);
  });

  it("a sale to the SWARM Market split in parts, or shared with the creator vault, still fetches less than the tokens cost", async () => {
    const { token: { tokenId } } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    as(ben);
    const { cost } = await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId, tokens: 150 });
    await settles();
    let got = 0;
    const rates: number[] = [];
    for (let i = 0; i < 2; i++) {
      const rate = await market.getCreatorMarketRate(tokenId, 50);
      rates.push(rate);
      got += (await market.swapCreatorTokenForSwarm(ben.userId, tokenId, 50, rate)).out;
      if (i) await settles(); // the second part is priced while the first still waits for a block
    }
    expect(rates[1]).toBeLessThan(rates[0]);
    got += (await vaults.sellCreatorTokens({ sellerId: ben.userId, tokenId, tokens: 50 })).proceeds;
    await settles();
    expect(got).toBeCloseTo(cost * 0.8, 3);
    // Peers refuse a part priced as if the Market held none.
    const again = creatorMarketOf(ledger(), tokenId);
    expect(again.held(POOL)).toBeCloseTo(100, 6);
    const { backedSellProceeds } = await import("../creatorPricing");
    const forgetful = backedSellProceeds({ backing: again.backing, circulating: again.circulating }, 50);
    as(ann);
    expect(await accepts(await signed(ann, { from: `vault:creator:${tokenId}`, to: ann.userId, amount: forgetful, meta: { vaultCustody: true, direction: "release", tokenId, layer: "backing", tokens: 50 } as never }))).toBe(false);
  });

  it("SWARM listed on the coin market: sold, and called off", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => f.now);
    const ask = { sellerId: ann.userId, swarmAmount: 10, askAmount: 500, askCurrency: "MINTME" as const };
    const sale = await listSwarmForSale(ask);
    f.now += 120_000;
    const withdrawn = await listSwarmForSale(ask).catch(() => null);
    await settles();
    as(ben);
    await reserveListing({ listingId: sale.listingId, buyerId: ben.userId });
    await confirmPayment({ listingId: sale.listingId, buyerId: ben.userId, paymentTxHash: "0xabcdef" });
    await settles();
    as(ann);
    await settleListing({ listingId: sale.listingId, sellerId: ann.userId });
    if (withdrawn) await cancelListing({ listingId: withdrawn.listingId, actorId: ann.userId });
    await settles();
    expect(chain.getConfirmedBalance(ben.userId)).toBe(1010);
    vi.restoreAllMocks();
    vi.spyOn(chainModule, "getSwarmChain").mockImplementation(() => f.chain as never);
  });

  it("a pub pot, paid by a player who lost", async () => {
    await payBuyIn({ tableId: "t1", peerId: ann.userId, amount: 5 });
    as(ben);
    await payBuyIn({ tableId: "t1", peerId: ben.userId, amount: 5 });
    await settles();
    await settleEscrow({ tableId: "t1", winnerPeerId: ann.userId, pot: 10 });
    await settles();
    expect(chain.getConfirmedBalance(ann.userId)).toBe(1005);
  });

  it("a Trading Stand: stocked, funded, bought from and sold to", async () => {
    _resetHarvestedForTest(); _resetPlayModeForTest({ online: true });
    recordHarvestForResource("wood", 400, "online");
    const scope = stands.standVaultScope("p1");
    const stand = { placementId: "p1", ownerId: ann.userId };
    await stands.donateGoodsToStand(ann.userId, scope, stand, "wood", 100);
    await stands.donateToStandVault(ann.userId, scope, stand, { kind: "SWARM" }, 200);
    await credits(ann, 50_000); await credits(ben, 50_000);
    await stands.donateToStandVault(ann.userId, scope, stand, { kind: "CREDITS" }, 20_000);
    await stands.donateToStandVault(ann.userId, scope, stand, { kind: "TOKEN", contract: CONTRACT }, 500);
    await settles();
    for (const currency of ["SWARM", "CREDITS", DREAMS]) {
      // The owner buys at their own stand and gets their share back.
      await stands.buyFromStand({ userId: ann.userId, scope, good: "wood", qty: 3, currency, stand });
      await settles();
      await stands.sellToStand({ userId: ann.userId, scope, good: "wood", qty: currency === DREAMS ? 1 : 20, currency, stand }).catch((e: Error) => {
        // One token is worth little here: the stand may not hold enough of it.
        if (currency !== DREAMS) throw e;
      });
      await settles();
    }
    // Credits to the owner travel to a member this device knows.
    await put("users", { id: ann.userId, username: "ann" });
    as(ben);
    for (const currency of ["SWARM", "CREDITS"]) {
      await stands.buyFromStand({ userId: ben.userId, scope, good: "wood", qty: 5, currency, stand });
      await settles();
    }
  });

  it("the village's Trading Stand: sells what its villagers spared, buys from players and spends its chest", async () => {
    _resetHarvestedForTest(); _resetPlayModeForTest({ online: true });
    await credits(ben, 50_000);
    as(ben);
    const scope = villageStandScope();
    const bag = heldGood("food");
    const before = (await stands.getStandLocalStock(scope)).food!;
    expect(before).toBeGreaterThan(20);
    const quote = await stands.buyFromStand({ userId: ben.userId, scope, good: "food", qty: 10, currency: "SWARM" });
    // Shown the same before and after the block, less what was bought.
    expect((await stands.getStandLocalStock(scope)).food).toBe(before - 10);
    await settles();
    expect((await stands.getStandLocalStock(scope)).food).toBe(before - 10);
    const deliveries = () => ledger().filter((t) => t.meta?.direction === "village-delivery");
    const delivered = deliveries().length;
    expect(delivered).toBeGreaterThan(0);
    // What else is in the bag can round up to a little more food.
    expect(heldGood("food") - bag).toBeGreaterThanOrEqual(10);
    // With no owner to pay, all but the community's 5% stays in the chest.
    expect(chain.getConfirmedBalance(scope.address)).toBeCloseTo(quote.swarm * 0.95, 5);
    // The same vegetables aren't delivered twice.
    await stands.buyFromStand({ userId: ben.userId, scope, good: "food", qty: 5, currency: "CREDITS" });
    await settles();
    expect(deliveries()).toHaveLength(delivered);
    // Two buyers who each write a day's vegetables give it the same id, so it adds up once.
    expect(new Set(deliveries().map((t) => t.id)).size).toBe(delivered);
    for (const t of deliveries()) expect(t.id).toBe(`village-delivery-${t.meta?.suppliedTo}`);
    // Everything else they gather is for sale too, and each good is delivered on its own.
    const others = await stands.getStandLocalStock(scope);
    for (const good of SURPLUS_GOODS.filter((g) => g !== "food")) {
      const brought = surplusDeliveries(good, 0, getEarthPoseTime()).reduce((n, d) => n + d.qty, 0);
      expect(others[good] ?? 0, good).toBe(Math.min(VILLAGE_SHELF, brought));
    }
    await stands.buyFromStand({ userId: ben.userId, scope, good: "water", qty: 2, currency: "SWARM" });
    await settles();
    const after = await stands.getStandLocalStock(scope);
    expect(ledger().some((t) => t.id === `village-delivery-water-${t.meta?.suppliedTo}`)).toBe(true);
    expect(after).toEqual({ ...others, water: others.water! - 2 });
    expect((await stands.getStandLocalStock(scope)).food).toBe(before - 15);

    chain.addTransaction(await signed(ann, { to: scope.address, amount: 20 }));
    await settles();
    recordHarvestForResource("wood", 400, "online");
    await stands.sellToStand({ userId: ben.userId, scope, good: "wood", qty: 10, currency: "SWARM" });
    await settles();
    // Any member's device may carry out what the villagers spend.
    for (const [purpose, amount] of [["drinks", 4], ["arcade", 0.2]] as const) {
      const pool = chain.getConfirmedBalance(POOL);
      const slot = chestSlot(f.now);
      chain.addTransaction(await signed(ann, { id: chestSpendId(purpose, slot), from: scope.address, to: POOL, amount, meta: chestSpendMeta(purpose, slot) as never }));
      await settles();
      expect(chain.getConfirmedBalance(POOL) - pool).toBeCloseTo(amount, 5);
    }
    // And that is what an evening out writes, once each, in SWARM or else in Credits.
    as(ann);
    chain.addTransaction(await signed(ann, { to: scope.address, amount: 30 }));
    await settles();
    const evening = { day: 4000, hour: 19, slot: chestSlot(f.now) + 1 };
    f.now += 3 * 60 * 60 * 1000;
    for (const purpose of CHEST_PURPOSES) {
      const paid = await payFromChest(chain, purpose, evening);
      expect(paid?.amount).toBeGreaterThan(0);
      expect(await payFromChest(chain, purpose, evening)).toBeNull();
      await settles();
      expect(ledger().filter((t) => t.id === paid!.id)).toHaveLength(1);
    }
  });
});

describe("payouts nobody owes are refused", () => {
  const op = "op-1";
  const vaultMeta = (extra: object) => ({ marketVault: true, operationId: op, tradeLeg: "payout", ...extra });
  const release = (by: Member, amount: number, meta: object, to = by.userId) => signed(by, { type: "credit_lock", from: POOL, to, amount, meta: meta as never });

  it("from the Market Vault without a payment, to someone else, twice, or for more than it was worth", async () => {
    const paid = await signed(ann, { type: "custom_token_transfer", to: POOL, amount: 500, meta: vaultMeta({ currency: DREAMS, direction: "vault-buy", tradeLeg: "payment" }) });
    const fair = 6000 * 500 / (5_000_000 + 200 + 500);
    const terms = vaultMeta({ direction: "vault-buy", paidAsset: DREAMS });
    expect(await accepts(await release(ann, fair, terms))).toBe(false);
    expect(await accepts(await signed(ann, { from: POOL, to: ann.userId, amount: 1 }))).toBe(false);
    expect(await accepts(paid, await release(ann, fair * 1.5, terms))).toBe(false);
    expect(await accepts(paid, await release(ben, fair, terms))).toBe(false);
    expect(await accepts(paid, await release(ben, fair, terms, ann.userId))).toBe(false);
    expect(await accepts(paid, await release(ann, fair, terms), await release(ann, fair, terms))).toBe(false);
    expect(await accepts(paid, await release(ann, fair, terms))).toBe(true);
    // The same payment can't be claimed again as something else.
    expect(await accepts(await signed(ann, { type: "custom_token_transfer", from: POOL, to: ann.userId, amount: 1, meta: vaultMeta({ currency: "CREDITS" }) }))).toBe(false);
  });

  it("of Credits and tokens past what the SWARM paid is worth", async () => {
    const paid = await signed(ann, { to: POOL, amount: 3, meta: vaultMeta({ direction: "vault-sell", tradeLeg: "payment" }) });
    const out = (amount: number, currency: string) => signed(ann, { type: "custom_token_transfer", from: POOL, to: ann.userId, amount, meta: vaultMeta({ currency }) });
    expect(await accepts(await out(100, "CREDITS"))).toBe(false);
    expect(await accepts(paid, await out(1000, "CREDITS"))).toBe(false);
    expect(await accepts(paid, await out(1, DREAMS))).toBe(false);
    expect(await accepts(paid, await out(1, "CREATOR:nobody"))).toBe(false);
    expect(await accepts(paid, await out(283, "CREDITS"))).toBe(true);
  });

  it("for Credits, past the price or a tenth of the liquid SWARM a day", async () => {
    const buy = (by: Member, amount: number, paidCredits = Math.ceil(amount * 180)) =>
      release(by, amount, { marketVault: true, direction: "vault-buy", paidAsset: "Credits", paidAmount: paidCredits, creditsLocked: paidCredits });
    expect(await accepts(await buy(ann, 100, 9_000))).toBe(false);
    expect(await accepts(await buy(ann, 100, 9_000_000))).toBe(false);
    expect(await accepts(await buy(ann, 700))).toBe(false);
    expect(await accepts(await buy(ann, 400))).toBe(true);
    // Everyone shares the day.
    expect(await accepts(await buy(ben, 300))).toBe(false);
    await credits(ben, 1_000_000); as(ben);
    await expect(market.buySwarmFromVault(ben.userId, 300)).rejects.toThrow(/more SWARM for Credits today/);
    expect(await getCreditBalance(ben.userId)).toBe(1_000_000);
    // A purchase that has to wait stays queued and goes through the next day.
    chain.addTransaction(await buy(ben, 300));
    f.now += 30_000;
    await chain.minePendingTransactions(miner.userId, undefined, { signer: miner.signer, allowEmpty: true });
    expect(chain.getPendingTransactions()).toHaveLength(1);
    f.now += DAY;
    await settles();
    expect(creditReleaseRoom([{ at: 0, amount: 60 }], 940, DAY - 1)).toBe(0);
    expect(creditReleaseRoom([{ at: 0, amount: 60 }], 940, DAY)).toBeCloseTo(56.4, 9);
  });

  it("that would misstate what the pool holds", async () => {
    expect(await accepts(await signed(ann, { type: "creator_token_buy", to: ann.userId, meta: { split: { community: -9000 } } }))).toBe(false);
    expect(await accepts(await release(ann, 1, { creditsLocked: 100, swarmMinted: 9000 }))).toBe(false);
    expect(await accepts(await release(ann, 1, { creditsLocked: 100 }))).toBe(true);
  });

  it("from a creator vault to anyone but its holders and creator", async () => {
    const { token } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    const from = `vault:creator:${token.tokenId}`;
    const pay = (by: Member, amount: number, meta: object, to = by.userId) => signed(by, { from, to, amount, meta: { vaultCustody: true, direction: "release", ...meta } as never });
    expect(await accepts(await pay(ben, 5, {}))).toBe(false);
    expect(await accepts(await pay(ben, 5, { tokens: 50, layer: "floor" }))).toBe(false);
    expect(await accepts(await pay(ben, 5, { layer: "creator-earnings" }))).toBe(false);
    expect(await accepts(await pay(ben, 5, {}, POOL))).toBe(false);
    expect(await accepts(await pay(ann, 15.5, { layer: "creator-earnings" }))).toBe(false);
    // Selling fifty of her hundred tokens takes 60 of the 80 SWARM backing them, and no more.
    expect(await accepts(await pay(ann, 60.1, { tokens: 50, layer: "floor" }))).toBe(false);
    // A purchase stamped before the vault-backed price began would be counted on the old curve.
    expect(await accepts(await signed(ben, { type: "creator_token_buy", to: ann.userId, amount: 5, timestamp: "2027-01-04T23:00:00.000Z", meta: { tokenId: token.tokenId, tokens: 50 } }))).toBe(false);
    // Tokens nobody paid for don't count, whoever says they hold them.
    expect(await accepts(await signed(ben, { type: "creator_token_buy", to: ann.userId, amount: 5, meta: { tokenId: token.tokenId, tokens: 50 } }))).toBe(true);
    expect(await accepts(await pay(ben, 5, { tokens: 50, layer: "floor" }))).toBe(false);
    // The opening price bought the opening tokens and nothing more.
    expect(await accepts(await signed(ann, { type: "creator_token_buy", to: ann.userId, amount: 100, meta: { tokenId: token.tokenId, tokens: 300 } }))).toBe(true);
    expect(creatorMarketOf(ledger(), token.tokenId)).toMatchObject({ circulating: 100 });
    expect(creatorMarketOf(ledger(), token.tokenId).held(ann.userId)).toBe(100);
    expect(await accepts(await pay(ann, 15, { layer: "creator-earnings" }), await pay(ann, 5, { tokens: 50, layer: "floor" }))).toBe(true);
    expect(await accepts(await pay(ann, 1, { layer: "creator-earnings" }))).toBe(false);
  });

  it("from a creator vault to the community pool past the community share, or past the Buyback Reserve on closing", async () => {
    const { token: { tokenId } } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    const from = `vault:creator:${tokenId}`;
    const give = (amount: number, layer: string, by = ann) => signed(by, { from, to: POOL, amount, meta: { vaultCustody: true, direction: "release", tokenId, layer } as never });
    // 100 SWARM went in: 40 in the reserve, 40 in the floor, 15 for the creator, and 5 went on to the community at once.
    expect(chain.getConfirmedBalance(from)).toBeCloseTo(95, 6);
    expect(await accepts(await give(1, "community"))).toBe(false);
    // An older version leaves its share in the vault: 100 more SWARM, whose 5 whoever is here may pass on, and only that.
    as(ann);
    const { transferSwarm } = await import("../token");
    await transferSwarm({ from: ann.userId, to: from, amount: 100 });
    await settles();
    expect(await accepts(await give(40, "community"))).toBe(false);
    expect(await accepts(await give(5.001, "community"))).toBe(false);
    expect(await accepts(await give(5, "anything"))).toBe(false);
    expect(await accepts(await give(3, "community", ben))).toBe(true);
    // What was passed on before counts, also inside one block.
    expect(await accepts(await give(3, "community"))).toBe(false);
    expect(await accepts(await give(1.5, "community"), await give(1.5, "community"))).toBe(false);
    expect(await accepts(await give(2, "community"))).toBe(true);
    // A top-up brings its own share.
    await addVaultLiquidity({ creatorId: ann.userId, tokenId, amount: 20 });
    await settles();
    expect(await accepts(await give(1, "community"))).toBe(false);
    expect(await accepts(await give(60, "market-close-dissolve"))).toBe(false);
    expect(await accepts(await give(48, "market-close-dissolve"), await give(1, "market-close-dissolve"))).toBe(false);
    await vaults.closeCreatorMarket({ creatorId: ann.userId, tokenId });
    await settles();
    // The Stability Floor (48) and the creator's share (18) are still there, and what is left of the bare payment, which bought nothing.
    expect(chain.getConfirmedBalance(from)).toBeCloseTo(66 + 95, 6);
    expect(await accepts(await give(1, "market-close-dissolve"))).toBe(false);
  });

  it("a closing payout that a sell-back came before is called off instead of waiting for ever", async () => {
    const { token: { tokenId } } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    as(ben);
    await vaults.buyCreatorTokens({ buyerId: ben.userId, tokenId, tokens: 20 });
    await settles();
    const { backedSellProceeds } = await import("../creatorPricing");
    const his = backedSellProceeds(creatorMarketOf(ledger(), tokenId), 20);
    as(ann);
    await vaults.closeCreatorMarket({ creatorId: ann.userId, tokenId });
    expect(await accepts(await signed(ben, { from: `vault:creator:${tokenId}`, to: ben.userId, amount: his, meta: { vaultCustody: true, direction: "release", tokenId, layer: "backing", tokens: 20 } as never }))).toBe(true);
    // The market closes again by itself, with the reserve that is left, and nothing of the first closing stays.
    await vi.waitFor(() => expect(chain.getPendingTransactions().map((t) => t.type)).toEqual(["token_transfer", "creator_token_earnings_withdraw"]));
    const { vaultFromLedger } = await import("../creatorVaultLedger");
    const left = vaultFromLedger(ledger(), tokenId).vault;
    expect(left.closed).toBeFalsy();
    await settles();
    const closed = vaultFromLedger(ledger(), tokenId);
    expect(closed).toMatchObject({ explained: true, vault: { closed: true } });
    expect(closed.vault.buybackReserve).toBeCloseTo(0, 5);
    expect(ledger().filter((t) => t.meta?.layer === "market-close-dissolve").map((t) => t.amount)).toEqual([expect.closeTo(left.buybackReserve, 5)]);
    expect(ledger().filter((t) => t.meta?.closed === true)).toHaveLength(1);
    expect((await vaults.getCreatorVault(tokenId))?.closed).toBe(true);
  });

  it("a creator token past its 10,000: the payment is refused, the buyer keeps the SWARM and the tokens on screen go", async () => {
    const { token: { tokenId } } = await deployProfileToken({ userId: ann.userId, name: "Ann", ticker: "ANN", paymentAsset: "swarm" });
    await settles();
    const { CREATOR_BACKED_PRICE_CUTOFF_MS, backedBuyCost } = await import("../creatorPricing");
    expect(f.now).toBeGreaterThan(CREATOR_BACKED_PRICE_CUTOFF_MS);
    // Someone with SWARM from the old days buys all but 5 tokens.
    const rich = await newMember();
    const fund = entry({ from: "old-escrow", to: rich.userId, amount: 3_000_000 });
    const before = chain.getChain().slice(1);
    (chain as unknown as { chain: Block[] }).chain = chain.getChain().slice(0, 1);
    (chain as unknown as { ledgerCache: unknown }).ledgerCache = null;
    expect(await chain.appendPeerBlock(await forge([...before[0].transactions.filter((t) => t.type !== "mining_reward"), fund], SPEND_CHECK_CUTOFF_MS - 60_000))).toBe(true);
    const rest = before.slice(1).flatMap((b) => b.transactions).filter((t) => t.type !== "mining_reward");
    expect(await accepts(...rest)).toBe(true);
    const vault = `vault:creator:${tokenId}`;
    const buy = async (by: Member, tokens: number, op: string) => {
      const amount = backedBuyCost(creatorMarketOf(ledger(), tokenId), tokens);
      return [
        await signed(by, { to: vault, amount, meta: { vaultCustody: true, direction: "lock", tokenId, tokens, operationId: op } as never }),
        await signed(by, { type: "creator_token_buy", to: ann.userId, amount, meta: { tokenId, tokens, operationId: op } as never }),
      ];
    };
    expect(await accepts(...await buy(rich, 9_895, "creator-buy:big"))).toBe(true);
    expect(creatorMarketOf(ledger(), tokenId).circulating).toBeCloseTo(9_995, 3);
    expect(await accepts(...await buy(rich, 100, "creator-buy:over"))).toBe(false);
    // Two buyers of the last tokens at once: one of them gets them.
    const [first, second] = [await buy(rich, 4, "creator-buy:a"), await buy(rich, 4, "creator-buy:b")];
    expect(await accepts(first[0], second[0], first[1], second[1])).toBe(false);
    // The app's own buyer, whom a peer's block beat to it.
    as(rich);
    const { getAll } = await import("../../store");
    const record = (await getAll<{ tokenId: string; supply: number }>("profileTokens")).find((t) => t.tokenId === tokenId)!;
    await put("profileTokens", { ...record, supply: 10_000 });
    const swarm = chain.getBalance(rich.userId);
    await vaults.buyCreatorTokens({ buyerId: rich.userId, tokenId, tokens: 4 });
    expect((await getProfileTokenHolding(rich.userId, tokenId))?.amount).toBeCloseTo(4, 6);
    expect(await accepts(...first)).toBe(true);
    await vi.waitFor(async () => expect((await getProfileTokenHolding(rich.userId, tokenId))?.amount).toBeCloseTo(0, 6));
    expect(chain.getPendingTransactions()).toEqual([]);
    expect(chain.getBalance(rich.userId)).toBeCloseTo(swarm - Number(first[0].amount), 3);
    expect(creatorMarketOf(ledger(), tokenId).circulating).toBeLessThanOrEqual(10_000);
  });

  it("from a sale escrow except by its seller, and to the seller when called off", async () => {
    const from = "market_escrow:L1";
    expect(await accepts(await signed(ann, { type: "coin_market_list", to: from, amount: 10, meta: { listingId: "L1" } }))).toBe(true);
    expect(await accepts(await signed(ben, { type: "coin_market_settle", from, to: ben.userId, amount: 10 }))).toBe(false);
    expect(await accepts(await signed(ben, { type: "coin_market_cancel", from, to: ann.userId, amount: 10 }))).toBe(false);
    expect(await accepts(await signed(ann, { type: "token_transfer", from, to: ann.userId, amount: 10 }))).toBe(false);
    expect(await accepts(await signed(ben, { type: "coin_market_reserve", to: ann.userId, meta: { listingId: "L1" } }))).toBe(true);
    expect(await accepts(await signed(ben, { type: "coin_market_cancel", from, to: ann.userId, amount: 10 }))).toBe(true);
    expect(await accepts(await signed(ann, { type: "coin_market_settle", from, to: ben.userId, amount: 10 }))).toBe(false);
  });

  it("a sealed coin before its price is locked, or its price before the coin is the buyer's", async () => {
    const hash = "ab".repeat(32);
    const coin = "market_escrow:C1", price = "market_escrow:P1", late = "market_escrow:P2";
    const sale = { listingId: "C1", kind: "sealed-coin" }, order = { listingId: "P1", kind: "sealed-coin-order", saleId: "C1" };
    const offer = await signed(ann, { type: "coin_market_list", to: coin, amount: 1, meta: { ...sale, coinId: "x", bytes: 5_000_000, entries: 1, merkleRoot: hash, recordHash: hash } });
    expect(await accepts(offer)).toBe(true);
    const release = (by: Member, to: Member, orderId = "P1") => signed(by, { type: "coin_market_settle", from: coin, to: to.userId, amount: 1, meta: { ...sale, orderId } });
    const pay = (by: Member, amount = 1.1) => signed(by, { type: "coin_market_settle", from: price, to: ann.userId, amount, meta: order });
    const back = (by: Member, from = price) => signed(by, { type: "coin_market_cancel", from, to: ben.userId, amount: 1.1, meta: { ...order, listingId: from.slice(14) } });
    expect(await accepts(await release(ann, ben))).toBe(false);
    expect(await accepts(await signed(ben, { type: "coin_market_list", to: price, amount: 1.1, meta: order }), await signed(miner, { type: "coin_market_reserve", to: ben.userId, meta: { listingId: "P1" } }))).toBe(true);
    // Not paid before the coin is released, not taken back by a stranger, not released to someone else or by the buyer.
    expect(await accepts(await pay(ben))).toBe(false);
    expect(await accepts(await back(miner))).toBe(false);
    expect(await accepts(await release(ann, miner))).toBe(false);
    expect(await accepts(await release(ben, ben))).toBe(false);
    // Nor under another sale's rules.
    expect(await accepts(await signed(ben, { type: "coin_market_settle", from: price, to: miner.userId, amount: 1.1 }))).toBe(false);
    expect(await accepts(await release(ann, ben))).toBe(true);
    // The buyer has the coin, so the price is no longer theirs to take back, nor the seller's to take.
    expect(await accepts(await back(ben))).toBe(false);
    expect(await accepts(await pay(ann))).toBe(false);
    expect(await accepts(await pay(ben, 0.5))).toBe(false);
    expect(await accepts(await signed(ann, { type: "coin_market_cancel", from: coin, to: ann.userId, amount: 1, meta: sale }))).toBe(false);
    // An order that came late is still the buyer's.
    expect(await accepts(await signed(ben, { type: "coin_market_list", to: late, amount: 1.1, meta: { ...order, listingId: "P2" } }), await back(ben, late))).toBe(true);
    expect(await accepts(await pay(ben))).toBe(true);
    expect(await accepts(await back(ann))).toBe(false);
  });

  it("from a pub table to its own signer or to someone who never bought in", async () => {
    const from = "pub-escrow:t9", meta = { kind: "pub_buyin", tableId: "t9" };
    const pay = (by: Member, to: Member) => signed(by, { from, to: to.userId, amount: 5, meta: { kind: "pub_settle" } });
    expect(await accepts(await signed(ann, { to: from, amount: 5, meta }), await signed(ben, { to: from, amount: 5, meta }))).toBe(true);
    expect(await accepts(await pay(ann, ann))).toBe(false);
    expect(await accepts(await pay(miner, ann))).toBe(false);
    expect(await accepts(await pay(ann, miner))).toBe(false);
    expect(await accepts(await pay(ben, ann))).toBe(true);
  });

  it("from a Trading Stand without goods or payment, past the price, or to someone else as the owner", async () => {
    const from = "trading-stand:stand:s1";
    const leg = (tradeLeg: string, operationId = op, extra: object = {}) => ({ tradingStand: true, operationId, tradeLeg, ...extra }) as never;
    const goods = (by: Member, qty: number, operationId?: string) => signed(by, { type: "custom_token_transfer", to: from, amount: qty, meta: leg("goods", operationId, { currency: "GOOD:wood" }) });
    const give = (by: Member, qty: number, operationId?: string) => signed(by, { type: "custom_token_transfer", from, to: by.userId, amount: qty, meta: leg("goods", operationId, { currency: "GOOD:wood" }) });
    expect(await accepts(
      await signed(ann, { type: "custom_token_transfer", to: from, amount: 100, meta: { currency: "GOOD:wood", direction: "donation" } }),
      await signed(ann, { to: from, amount: 200, meta: { direction: "donation" } }),
    )).toBe(true);
    const pay = (by: Member, amount: number, operationId?: string) => signed(by, { from, to: by.userId, amount, meta: leg("payout", operationId) });
    expect(await accepts(await pay(ben, 1))).toBe(false);
    expect(await accepts(await goods(ben, 10), await pay(ben, 1))).toBe(false);
    expect(await accepts(await goods(ben, 10), await pay(ben, 0.13), await pay(ben, 0.13))).toBe(false);
    expect(await accepts(await goods(ben, 10), await pay(ben, 0.13))).toBe(true);
    const buy = (by: Member, amount: number, operationId: string) => signed(by, { to: from, amount, meta: leg("payment", operationId) });
    expect(await accepts(await give(ben, 5, "op-2"))).toBe(false);
    expect(await accepts(await buy(ben, 0.01, "op-2"), await give(ben, 5, "op-2"))).toBe(false);
    // Only a SWARM transfer pays in SWARM, whatever another entry calls itself.
    const named = await signed(ben, { type: "custom_token_transfer", to: from, amount: 0.07, meta: leg("payment", "op-2", { currency: "SWARM" }) });
    expect(await accepts(named, await give(ben, 5, "op-2"))).toBe(false);
    const share = (by: Member) => signed(by, { from, to: by.userId, amount: 0.01, meta: leg("owner-cut", "op-2") });
    expect(await accepts(await buy(ben, 0.07, "op-2"), await give(ben, 5, "op-2"), await share(ben))).toBe(false);
    expect(await accepts(await buy(ann, 0.07, "op-2"), await give(ann, 5, "op-2"), await share(ann))).toBe(true);
  });

  it("from the village chest to a member, twice in one stretch, at another time, or past half of it", async () => {
    const chest = VILLAGE_CHEST_ADDRESS;
    expect(await accepts(await signed(ann, { to: chest, amount: 10 }))).toBe(true);
    const slot = () => chestSlot(f.now + 30_000);
    const spend = (amount: number, meta: object = {}, to = POOL) =>
      signed(ann, { from: chest, to, amount, meta: { ...chestSpendMeta("drinks", slot()), ...meta } as never });
    expect(await accepts(await spend(1, {}, ann.userId))).toBe(false);
    expect(await accepts(await spend(1, { villageSpend: "me" }))).toBe(false);
    expect(await accepts(await spend(1, { marketVault: false }))).toBe(false);
    expect(await accepts(await spend(1, { slot: slot() + 1 }))).toBe(false);
    expect(await accepts(await spend(1, { slot: slot() - 2 }))).toBe(false);
    expect(await accepts(await spend(6))).toBe(false);
    expect(await accepts(await spend(3), await spend(1))).toBe(false);
    // It holds no Credits to pay in.
    expect(await accepts(await signed(ann, { type: "custom_token_transfer", from: chest, to: POOL, amount: 1, meta: { ...chestSpendMeta("drinks", slot()), currency: "CREDITS" } as never }))).toBe(false);
    expect(await accepts(await spend(3))).toBe(true);
  });

  it("from an account no rule knows", async () => {
    expect(await accepts(await signed(ann, { from: "old-donor", to: ann.userId, amount: 1 }))).toBe(false);
    expect(await accepts(await signed(ann, { type: "coin_transfer", from: POOL, to: ann.userId, amount: 1 }))).toBe(false);
    expect(await accepts(await signed(ann, { type: "coin_transfer", from: POOL, to: "infinity" }))).toBe(true);
  });
});

it("keeps a payment waiting when its payout can't be made yet", async () => {
  const meta = { marketVault: true, operationId: "late", currency: DREAMS };
  chain.addTransaction(await signed(ann, { type: "custom_token_transfer", to: POOL, amount: 500, meta: { ...meta, tradeLeg: "payment" } }));
  chain.addTransaction(await signed(ann, { type: "credit_lock", from: POOL, to: ann.userId, amount: 50, meta: { ...meta, tradeLeg: "payout" } }));
  f.now += 30_000;
  const block = await chain.minePendingTransactions(miner.userId, undefined, { signer: miner.signer, allowEmpty: true });
  expect(block!.transactions.every((t) => t.type === "mining_reward")).toBe(true);
  expect(chain.getPendingTransactions()).toHaveLength(2);
});
