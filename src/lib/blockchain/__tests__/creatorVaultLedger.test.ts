import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CreatorVault, SwarmTransaction } from "../types";

const stores = new Map<string, Map<string, unknown>>();
const s = (n: string) => stores.get(n) ?? stores.set(n, new Map()).get(n)!;
vi.mock("../../store", () => ({
  put: async (n: string, v: { tokenId: string }) => { s(n).set(v.tokenId, v); },
  get: async (n: string, k: string) => s(n).get(k),
  getAll: async (n: string) => Array.from(s(n).values()),
}));

let mined: SwarmTransaction[] = [];
let pending: SwarmTransaction[] = [];
/** When set, the chain as blocks; otherwise `mined` is its one block. */
let blocks: Array<{ hash: string; transactions: SwarmTransaction[] }> | null = null;
let blocksRead = 0;
vi.mock("../chain", () => ({
  getSwarmChain: () => ({
    whenReady: async () => {},
    getChain: () => (blocks ?? [{ hash: `one:${mined.map((tx) => tx.id).join()}`, transactions: mined }]).map((b) => ({
      hash: b.hash,
      get transactions() { blocksRead++; return b.transactions; },
    })),
    getPendingTransactions: () => pending,
  }),
}));

import { integratedBuyCost } from "../creatorPricing";
import { quoteSell } from "../creatorVault";
import { creatorVaultBacking } from "../creatorVaultBacking";
import { forgetLedgerReads, reconcileCreatorVaultUnlocked, vaultFromLedger } from "../creatorVaultLedger";

/** These entries are stamped before the vault-backed price began, so the curve and the ladder still read them. */
const BEFORE_BACKED_PRICE = Date.parse("2026-11-01T00:00:00Z");

const TOKEN = "tok-1";
const VAULT = `vault:creator:${TOKEN}`;
const OWNER = "aaaaaaaaaaaaaaaa";
const BUYER = "bbbbbbbbbbbbbbbb";

let n = 0;
const entry = (type: string, from: string, to: string, amount: number, meta: Record<string, unknown> = {}, extra: Partial<SwarmTransaction> = {}): SwarmTransaction => ({
  id: `tx-${++n}`, type, from, to, amount, timestamp: new Date(BEFORE_BACKED_PRICE + n * 1000).toISOString(),
  signature: "", publicKey: from, nonce: n, fee: 0, meta, ...extra,
} as SwarmTransaction);

const lock = (from: string, amount: number) => entry("token_transfer", from, VAULT, amount, { vaultCustody: true, direction: "lock", tokenId: TOKEN });
const opening = () => [
  lock(OWNER, 100),
  entry("profile_token_deploy", OWNER, OWNER, 100, { ticker: "AAA" }, { tokenId: TOKEN }),
];
const buy = (who: string, circulating: number, tokens: number) => {
  const cost = integratedBuyCost(circulating, tokens);
  return [lock(who, cost), entry("creator_token_buy", who, OWNER, cost, { tokenId: TOKEN, tokens })];
};
/** A sell-back as the seller's device writes it, priced from the vault the ledger shows so far. */
const sell = (ledger: SwarmTransaction[], who: string, tokens: number) => {
  const q = quoteSell({ tokenId: TOKEN, creatorUserId: OWNER, updatedAt: "", ...vaultFromLedger(ledger, TOKEN).vault }, tokens, BEFORE_BACKED_PRICE);
  return [
    entry("token_transfer", VAULT, who, q.proceeds, { vaultCustody: true, direction: "release", tokenId: TOKEN, layer: q.source, tokens }),
    entry("creator_token_sell", OWNER, who, q.proceeds, { tokenId: TOKEN, tokens, fromReserve: q.fromReserve, fromFloor: q.fromFloor, source: q.source }),
  ];
};
const heldBy = (ledger: SwarmTransaction[]) =>
  ledger.reduce((sum, tx) => sum + (tx.to === VAULT && tx.type === "token_transfer" ? tx.amount : 0) - (tx.from === VAULT ? tx.amount : 0), 0);

beforeEach(() => { stores.clear(); mined = []; pending = []; blocks = null; blocksRead = 0; n = 0; forgetLedgerReads(); });

describe("a creator vault worked out from the ledger", () => {
  it("splits the opening price 40/40/15/5 and counts the opening tokens", () => {
    const { vault, explained, creator } = vaultFromLedger(opening(), TOKEN);
    expect(explained).toBe(true);
    expect(creator).toBe(OWNER);
    expect(vault).toMatchObject({ buybackReserve: 40, stabilityFloor: 40, creatorEarnings: 15, communityContributed: 5, totalDeposited: 100, circulatingSupply: 100, currentTier: 4 });
  });

  it("follows a top-up, purchases by two members and a sell-back, and stays backed", () => {
    let ledger = opening();
    ledger.push(lock(OWNER, 20), entry("token_transfer", VAULT, "community-pool", 1, { direction: "release", tokenId: TOKEN, layer: "community" }),
      entry("creator_token_buy", OWNER, OWNER, 20, { tokenId: TOKEN, liquidityTopUp: true }));
    ledger.push(...buy(OWNER, 100, 10));
    ledger.push(...sell(ledger, OWNER, 5));
    ledger.push(...buy(BUYER, 105, 5));
    ledger = [...ledger, ...sell(ledger, BUYER, 2)];

    const { vault, explained } = vaultFromLedger(ledger, TOKEN);
    expect(explained).toBe(true);
    expect(vault.circulatingSupply).toBe(108);
    expect(vault.communityForwarded).toBe(1);
    expect(vault.lifetimeBuybacks).toBeGreaterThan(0);
    const backing = creatorVaultBacking({ tokenId: TOKEN, creatorUserId: OWNER, updatedAt: "", ...vault }, heldBy(ledger));
    expect(backing.backed).toBe(true);
    expect(backing.shortfall).toBe(0);
    expect(backing.required).toBeCloseTo(heldBy(ledger), 5);
  });

  it("takes an earnings claim and a closure off the right layers", () => {
    const ledger = [
      ...opening(),
      entry("token_transfer", VAULT, OWNER, 10, { direction: "release", tokenId: TOKEN, layer: "creator-earnings" }),
      entry("token_transfer", VAULT, "community-pool", 40, { direction: "release", tokenId: TOKEN, layer: "market-close-dissolve" }),
    ];
    const { vault, explained } = vaultFromLedger(ledger, TOKEN);
    expect(explained).toBe(true);
    expect(vault).toMatchObject({ creatorEarnings: 5, buybackReserve: 0, closed: true, currentTier: 0 });
  });

  it("takes a sell-back off the layer its payout names, whatever the seller wrote beside it", () => {
    const base = [...opening(), ...buy(BUYER, 100, 10)];
    const honest = sell(base, BUYER, 4);
    expect(honest[0].meta?.layer).toBe("reserve");
    const lying = [honest[0], { ...honest[1], meta: { ...honest[1].meta, fromReserve: 0, fromFloor: honest[1].amount } }];
    const a = vaultFromLedger([...base, ...honest], TOKEN);
    const b = vaultFromLedger([...base, ...lying], TOKEN);
    expect(b.vault).toEqual(a.vault);
    expect(b.vault.stabilityFloor).toBe(vaultFromLedger(base, TOKEN).vault.stabilityFloor);
    expect(b.explained).toBe(true);
  });

  it("splits a mixed sell-back as the trade does: all the reserve it may take, then the floor", () => {
    const base = [...opening(), ...buy(BUYER, 100, 3900)];
    const before = vaultFromLedger(base, TOKEN).vault;
    const out = sell(base, BUYER, 1500);
    expect(out[0].meta?.layer).toBe("mixed");
    const after = vaultFromLedger([...base, out[0]], TOKEN);
    expect(after.explained).toBe(true);
    expect(before.buybackReserve - after.vault.buybackReserve).toBeCloseTo(Number(out[1].meta?.fromReserve), 5);
    expect(before.stabilityFloor - after.vault.stabilityFloor).toBeCloseTo(Number(out[1].meta?.fromFloor), 5);
  });

  it("ignores what a deposit says of its own split", () => {
    const ledger = opening();
    ledger[0].meta = { ...ledger[0].meta, split: { buyback: 100, stability: 0, creator: 0, community: 0 } };
    expect(vaultFromLedger(ledger, TOKEN).vault.buybackReserve).toBe(40);
  });

  it("counts only what the vault holds when the opening price never reached it, until the creator pays it in", () => {
    const legacy = [entry("profile_token_deploy", OWNER, OWNER, 100, {}, { tokenId: TOKEN }), ...buy(BUYER, 100, 5)];
    const short = vaultFromLedger(legacy, TOKEN);
    expect(short).toMatchObject({ explained: true, openingDue: 100 });
    expect(short.vault).toMatchObject({ circulatingSupply: 5 });
    expect(short.vault.totalDeposited).toBeCloseTo(integratedBuyCost(100, 5), 6);
    const paid = vaultFromLedger([...legacy, lock(OWNER, 100)], TOKEN);
    expect(paid).toMatchObject({ explained: true, openingDue: 0 });
    expect(paid.vault).toMatchObject({ circulatingSupply: 105 });
  });

  it("does not claim to explain a payout it doesn't know, or a purchase nobody paid for", () => {
    const odd = [...opening(), entry("token_transfer", VAULT, BUYER, 1, { layer: "something-new" })];
    expect(vaultFromLedger(odd, TOKEN).explained).toBe(false);
    expect(vaultFromLedger([], TOKEN).explained).toBe(false);

    // A purchase the ledger holds no payment for was settled on some device alone.
    const unpaid = [...opening(), entry("creator_token_buy", BUYER, OWNER, 1, { tokenId: TOKEN, tokens: 5 })];
    expect(vaultFromLedger(unpaid, TOKEN).explained).toBe(false);
  });
});

describe("bringing a device's vault record in line", () => {
  const record = (over: Partial<CreatorVault>): CreatorVault => ({
    tokenId: TOKEN, creatorUserId: OWNER, buybackReserve: 0, stabilityFloor: 0, creatorEarnings: 0, communityContributed: 0,
    totalDeposited: 0, lifetimeBuybacks: 0, circulatingSupply: 0, currentTier: 0, updatedAt: "2026-01-01T00:00:00.000Z", ...over,
  });

  it("gives the owner and a visitor the same vault after each traded on their own device", async () => {
    // The owner sold 5 back; the visitor, who had not heard, then bought 5.
    const base = [...opening(), ...buy(OWNER, 100, 10)];
    const ownersSale = sell(base, OWNER, 5);
    const visitorsBuy = buy(BUYER, 110, 5);
    const before = vaultFromLedger(base, TOKEN).vault;
    const cost = visitorsBuy[0].amount;

    // What the visitor's device was left holding: the purchase, but not the sale.
    const visitor = record({ ...before, buybackReserve: before.buybackReserve + cost * 0.4, stabilityFloor: before.stabilityFloor + cost * 0.4,
      creatorEarnings: before.creatorEarnings + cost * 0.15, communityContributed: before.communityContributed + cost * 0.05,
      totalDeposited: before.totalDeposited + cost, circulatingSupply: 115, stagedCredits: 30 } as Partial<CreatorVault>);
    mined = [...base, ...ownersSale];
    pending = visitorsBuy;
    const held = heldBy([...mined, ...pending]);
    expect(creatorVaultBacking(visitor, held).backed).toBe(false);

    s("creatorVaults").set(TOKEN, visitor);
    const onVisitor = await reconcileCreatorVaultUnlocked(TOKEN);
    // The owner's device knew of the sale but not of the purchase.
    s("creatorVaults").set(TOKEN, record({ ...vaultFromLedger(mined, TOKEN).vault, updatedAt: "2026-02-01T00:00:00.000Z" }));
    const onOwner = await reconcileCreatorVaultUnlocked(TOKEN);

    expect(onVisitor && creatorVaultBacking(onVisitor, held).backed).toBe(true);
    expect(onVisitor?.lifetimeBuybacks).toBeGreaterThan(0);
    expect((onVisitor as { stagedCredits?: number }).stagedCredits).toBe(30);
    for (const f of ["buybackReserve", "stabilityFloor", "creatorEarnings", "totalDeposited", "lifetimeBuybacks", "circulatingSupply", "currentTier"] as const) {
      expect(onOwner?.[f]).toBe(onVisitor?.[f]);
    }
    expect(onOwner?.circulatingSupply).toBeCloseTo(110, 1);
  });

  it("leaves alone a record the ledger agrees with, one it can't explain, and a device with no record", async () => {
    mined = opening();
    const same = record({ ...vaultFromLedger(mined, TOKEN).vault });
    s("creatorVaults").set(TOKEN, same);
    expect(await reconcileCreatorVaultUnlocked(TOKEN)).toBe(same);

    const legacy = record({ circulatingSupply: 100, buybackReserve: 7 });
    // A purchase the ledger holds no payment for: settled on some device alone.
    mined = [...opening(), entry("creator_token_buy", BUYER, OWNER, 1, { tokenId: TOKEN, tokens: 5 })];
    s("creatorVaults").set(TOKEN, legacy);
    expect(await reconcileCreatorVaultUnlocked(TOKEN)).toBe(legacy);

    stores.clear();
    mined = opening();
    expect(await reconcileCreatorVaultUnlocked(TOKEN)).toBeNull();
    expect(s("creatorVaults").size).toBe(0);
  });

  it("walks a long chain once, then only the blocks added since, and again after the chain is replaced", async () => {
    const other = () => entry("token_transfer", BUYER, "cccccccccccccccc", 1);
    const start = opening();
    blocks = [{ hash: "h0", transactions: [other(), start[0]] }, { hash: "h1", transactions: [start[1], other()] }];
    s("creatorVaults").set(TOKEN, record({}));
    expect((await reconcileCreatorVaultUnlocked(TOKEN))?.circulatingSupply).toBe(100);
    expect(blocksRead).toBe(2);

    // Nothing new: no block is read again, whatever else is pending.
    pending = [other()];
    await reconcileCreatorVaultUnlocked(TOKEN);
    expect(blocksRead).toBe(2);

    blocks = [...blocks, { hash: "h2", transactions: buy(BUYER, 100, 5) }];
    expect((await reconcileCreatorVaultUnlocked(TOKEN))?.circulatingSupply).toBe(105);
    expect(blocksRead).toBe(3);

    // Another chain won from the second block on: the purchase is gone.
    blocks = [blocks[0], { hash: "h1b", transactions: [start[1]] }, { hash: "h2b", transactions: [other()] }];
    expect((await reconcileCreatorVaultUnlocked(TOKEN))?.circulatingSupply).toBe(100);
    expect(blocksRead).toBe(6);
  });
});
