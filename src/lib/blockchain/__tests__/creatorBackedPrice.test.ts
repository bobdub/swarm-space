/**
 * The vault-backed price of a creator token, as the ledger alone counts it:
 * backing over tokens out, steady under trades, moved only by added liquidity.
 */
import { describe, expect, it } from "vitest";
import type { SwarmTransaction } from "../types";
import { backedBuyCost, backedSellProceeds, CREATOR_BACKED_PRICE_CUTOFF_MS } from "../creatorPricing";
import { creatorMarketOf, isStaleCreatorTrade } from "../creatorMarketLedger";
import { vaultFromLedger } from "../creatorVaultLedger";
import { quoteBuy, quoteSell } from "../creatorVault";

const TOKEN = "tok-1";
const VAULT = `vault:creator:${TOKEN}`;
const OWNER = "aaaaaaaaaaaaaaaa";
const ANN = "bbbbbbbbbbbbbbbb";
const BEN = "cccccccccccccccc";
const AFTER = CREATOR_BACKED_PRICE_CUTOFF_MS + 60_000;
const BEFORE = CREATOR_BACKED_PRICE_CUTOFF_MS - 30 * 24 * 60 * 60 * 1000;

let n = 0;
const entry = (at: number, type: string, from: string, to: string, amount: number, meta: Record<string, unknown> = {}, extra: Partial<SwarmTransaction> = {}): SwarmTransaction => ({
  id: `tx-${++n}`, type, from, to, amount, timestamp: new Date(at + n * 1000).toISOString(),
  signature: "", publicKey: from, nonce: n, fee: 0, meta, ...extra,
} as SwarmTransaction);
const lock = (at: number, from: string, amount: number) => entry(at, "token_transfer", from, VAULT, amount, { vaultCustody: true, direction: "lock", tokenId: TOKEN });
const opening = (at: number) => [lock(at, OWNER, 100), entry(at, "profile_token_deploy", OWNER, OWNER, 100, { ticker: "AAA" }, { tokenId: TOKEN })];
const buy = (at: number, who: string, amount: number, tokens: number) =>
  [lock(at, who, amount), entry(at, "creator_token_buy", who, OWNER, amount, { tokenId: TOKEN, tokens })];
const payout = (at: number, who: string, amount: number, tokens: number, layer = "backing") =>
  entry(at, "token_transfer", VAULT, who, amount, { vaultCustody: true, direction: "release", tokenId: TOKEN, layer, tokens });
const record = (ledger: SwarmTransaction[]) => ({ tokenId: TOKEN, creatorUserId: OWNER, updatedAt: "", ...vaultFromLedger(ledger, TOKEN).vault });

describe("the vault-backed price", () => {
  it("opens at the deployment's backing over its opening tokens", () => {
    const market = creatorMarketOf(opening(AFTER), TOKEN);
    expect(market).toMatchObject({ circulating: 100, backing: 80, orphaned: 0 });
    expect(market.price).toBeCloseTo(0.8, 9);
  });

  it("is left where it was by a buy and by a sell, as bobdub's worked example has it", () => {
    const ledger = opening(AFTER);
    // Ann pays 10 SWARM: 8 backs her tokens at 0.8 each, so she gets 10.
    expect(quoteBuy(record(ledger), 10, AFTER).cost).toBeCloseTo(10, 6);
    ledger.push(...buy(AFTER, ANN, 10, 10));
    let market = creatorMarketOf(ledger, TOKEN);
    expect(market.held(ANN)).toBeCloseTo(10, 6);
    expect(market).toMatchObject({ circulating: 110, backing: 88 });
    expect(market.price).toBeCloseTo(0.8, 9);

    // Selling them pays her their backing, 8 SWARM, from both layers alike.
    const quote = quoteSell(record(ledger), 10, AFTER);
    expect(quote).toMatchObject({ proceeds: 8, source: "backing", capped: false, fromReserve: 4, fromFloor: 4 });
    ledger.push(payout(AFTER, ANN, quote.proceeds, 10));
    market = creatorMarketOf(ledger, TOKEN);
    expect(market).toMatchObject({ circulating: 100, backing: 80 });
    expect(market.price).toBeCloseTo(0.8, 9);
    const { vault, explained } = vaultFromLedger(ledger, TOKEN);
    expect(explained).toBe(true);
    expect(vault).toMatchObject({ buybackReserve: 40, stabilityFloor: 40, circulatingSupply: 100 });
  });

  it("rises when liquidity is added, and mints nothing for it", () => {
    const ledger = [...opening(AFTER), ...buy(AFTER, ANN, 10, 10)];
    // The creator adds 20 SWARM: 16 of it backs the 110 tokens already out.
    ledger.push(lock(AFTER, OWNER, 20), entry(AFTER, "creator_token_buy", OWNER, OWNER, 20, { tokenId: TOKEN, liquidityTopUp: true }));
    const market = creatorMarketOf(ledger, TOKEN);
    expect(market).toMatchObject({ circulating: 110, backing: 104 });
    expect(market.price).toBeCloseTo(104 / 110, 9);
    expect(quoteSell(record(ledger), 10, AFTER).proceeds).toBeCloseTo(backedSellProceeds(104 / 110, 10), 6);
  });

  it("gives two buyers what they were quoted when their payments land before either purchase", () => {
    // Two devices each pay 10 SWARM for 10 tokens at 0.8; the block carries both payments first.
    const [annPays, annBuys] = buy(AFTER, ANN, 10, 10);
    const [benPays, benBuys] = buy(AFTER, BEN, 10, 10);
    const ledger = [...opening(AFTER), annPays, benPays];
    // A payment backs nothing until its purchase arrives, so it is not liquidity for the other buyer.
    expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ circulating: 100, backing: 80 });
    ledger.push(annBuys, benBuys);
    const market = creatorMarketOf(ledger, TOKEN);
    expect(market.held(ANN)).toBeCloseTo(10, 6);
    expect(market.held(BEN)).toBeCloseTo(10, 6);
    expect(market).toMatchObject({ circulating: 120, backing: 96 });
    expect(market.price).toBeCloseTo(0.8, 9);
    const { vault, explained } = vaultFromLedger(ledger, TOKEN);
    expect(explained).toBe(true);
    expect(vault).toMatchObject({ buybackReserve: 48, stabilityFloor: 48, circulatingSupply: 120 });
  });

  it("counts only the tokens a payment backs, whatever the purchase says", () => {
    // Ben pays for one token and writes down fifty.
    const ledger = [...opening(AFTER), ...buy(AFTER, BEN, backedBuyCost(0.8, 1), 50)];
    const market = creatorMarketOf(ledger, TOKEN);
    expect(market.held(BEN)).toBeCloseTo(1, 6);
    expect(market.price).toBeCloseTo(0.8, 6);
  });

  it("prices a token that already existed by its backing from the fork on, and reads its history as it was", () => {
    // Bought on the curve before the fork: 100 tokens for 25 SWARM at a supply of 100.
    const ledger = [...opening(BEFORE), ...buy(BEFORE, ANN, 25, 100)];
    expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ circulating: 200, backing: 100 });
    expect(creatorMarketOf(ledger, TOKEN).held(ANN)).toBe(100);
    // After it, the same 200 tokens share the 100 SWARM behind them.
    expect(quoteBuy(record(ledger), 10, AFTER).cost).toBeCloseTo(10 * 0.5 / 0.8, 6);
    ledger.push(...buy(AFTER, BEN, 6.25, 10));
    const market = creatorMarketOf(ledger, TOKEN);
    expect(market.held(BEN)).toBeCloseTo(10, 6);
    expect(market.price).toBeCloseTo(0.5, 9);
  });

  it("gives backing nobody's tokens stand for to the creator, not to the next buyer", () => {
    const ledger = opening(AFTER);
    // The creator sells every opening token for half its worth, as an old capped sell could, and leaves 40 behind.
    ledger.push(payout(AFTER, OWNER, 40, 100));
    expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ circulating: 0, backing: 40 });
    // Ben buys one token at the opening price. He does not get the 40.
    ledger.push(...buy(AFTER, BEN, 1, 1));
    const market = creatorMarketOf(ledger, TOKEN);
    expect(market.held(BEN)).toBeCloseTo(1, 6);
    expect(market.backing).toBeCloseTo(0.8, 6);
    expect(market.orphaned).toBeCloseTo(40, 6);
    expect(market.price).toBeCloseTo(0.8, 6);
    const { vault } = vaultFromLedger(ledger, TOKEN);
    expect(vault.buybackReserve + vault.stabilityFloor).toBeCloseTo(0.8, 5);
    expect(vault.creatorEarnings).toBeCloseTo(15 + 0.15 + 40, 5);

    // The creator may withdraw it, and the vault is still fully accounted for afterwards.
    ledger.push(entry(AFTER, "token_transfer", VAULT, OWNER, 55, { vaultCustody: true, direction: "release", tokenId: TOKEN, layer: "creator-earnings" }));
    const after = vaultFromLedger(ledger, TOKEN);
    expect(after.explained).toBe(true);
    expect(after.vault.creatorEarnings).toBeCloseTo(0.15, 5);
    expect(after.vault.buybackReserve + after.vault.stabilityFloor).toBeCloseTo(0.8, 5);
  });

  it("names a purchase or vault payout stamped before the fork, which a block after it may not carry", () => {
    const [, staleBuy] = buy(BEFORE, BEN, 1, 5);
    const [payment, freshBuy] = buy(AFTER, BEN, 1, 1);
    expect(isStaleCreatorTrade(staleBuy)).toBe(true);
    expect(isStaleCreatorTrade(payout(BEFORE, BEN, 1, 1, "floor"))).toBe(true);
    expect(isStaleCreatorTrade(freshBuy)).toBe(false);
    expect(isStaleCreatorTrade(payment)).toBe(false);
    expect(isStaleCreatorTrade(payout(AFTER, BEN, 1, 1))).toBe(false);
  });
});
