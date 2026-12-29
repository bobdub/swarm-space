/**
 * The vault-backed price of a creator token, as the ledger alone counts it:
 * raised by every buy, lowered by every sell, and lifted by added liquidity.
 */
import { describe, expect, it } from "vitest";
import type { SwarmTransaction } from "../types";
import { backedBuyCost, backedSellProceeds, backedTokensWorth, CREATOR_BACKED_PRICE_CUTOFF_MS } from "../creatorPricing";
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

const deployedWithCredits = (at: number, paidAmount = 10_000) =>
  entry(at, "profile_token_deploy", OWNER, OWNER, 100, { ticker: "AAA", paymentAsset: "credits", paidAmount }, { tokenId: TOKEN });
const settled = (at: number, amount = 100) => entry(at, "credit_lock", "community-pool", VAULT, amount, { creditsLocked: amount * 100, opening: true });
const sale = (ledger: SwarmTransaction[], who: string, tokens: number) => payout(AFTER, who, quoteSell(record(ledger), tokens, AFTER).proceeds, tokens);
/** Sum of what the vault really holds for its tokens. */
const real = (ledger: SwarmTransaction[]) => creatorMarketOf(ledger, TOKEN).backing;

describe("the vault-backed price", () => {
  it("opens where the deployment's backing puts its opening tokens", () => {
    const market = creatorMarketOf(opening(AFTER), TOKEN);
    expect(market).toMatchObject({ circulating: 100, backing: 80, orphaned: 0, trimmed: 0 });
    expect(market.price).toBeCloseTo(1.6, 9);
  });

  it("rises with a buy, falls with a sell, and comes back to where it was", () => {
    const ledger = opening(AFTER);
    // Ten more tokens take the backing from 80 to 80 · 1.1² = 96.8; the buyer pays 16.8 / 0.8.
    expect(quoteBuy(record(ledger), 10, AFTER).cost).toBeCloseTo(21, 6);
    ledger.push(...buy(AFTER, ANN, 21, 10));
    let market = creatorMarketOf(ledger, TOKEN);
    expect(market.held(ANN)).toBeCloseTo(10, 6);
    expect(market.backing).toBeCloseTo(96.8, 6);
    expect(market.price).toBeCloseTo(1.76, 6);

    const quote = quoteSell(record(ledger), 10, AFTER);
    expect(quote).toMatchObject({ proceeds: 16.8, source: "backing", capped: false, fromReserve: 8.4, fromFloor: 8.4 });
    ledger.push(payout(AFTER, ANN, quote.proceeds, 10));
    market = creatorMarketOf(ledger, TOKEN);
    expect(market.circulating).toBeCloseTo(100, 6);
    expect(market.price).toBeCloseTo(1.6, 6);
    // And below the opening price when opening tokens are sold.
    ledger.push(sale(ledger, OWNER, 10));
    expect(creatorMarketOf(ledger, TOKEN).price).toBeCloseTo(1.44, 6);
    const { vault, explained } = vaultFromLedger(ledger, TOKEN);
    expect(explained).toBe(true);
    expect(vault.buybackReserve + vault.stabilityFloor).toBeCloseTo(64.8, 5);
  });

  it("costs the same in one trade as in many, and always leaves enough for every token out", () => {
    const whole = quoteBuy(record(opening(AFTER)), 60, AFTER).cost;
    const ledger = opening(AFTER);
    let paid = 0;
    for (let k = 0; k < 6; k++) {
      const { cost } = quoteBuy(record(ledger), 10, AFTER);
      paid += cost;
      ledger.push(...buy(AFTER, k % 2 ? ANN : BEN, cost, 10));
    }
    expect(paid).toBeCloseTo(whole, 4);
    for (const who of [ANN, BEN, OWNER]) {
      ledger.push(sale(ledger, who, Math.floor(creatorMarketOf(ledger, TOKEN).held(who) * 1e6) / 1e6));
      expect(real(ledger)).toBeGreaterThanOrEqual(0);
    }
    expect(real(ledger)).toBeLessThan(1e-4);
  });

  it("says how many tokens fetch an amount, up to all of them for the whole backing", () => {
    const market = { backing: 80, circulating: 100 };
    expect(backedTokensWorth(market, backedSellProceeds(market, 10))).toBeCloseTo(10, 5);
    expect(backedTokensWorth(market, 80)).toBe(100);
    expect(backedTokensWorth(market, 80.000001)).toBeNull();
    // Tokens the SWARM Market bought count as sold first.
    const after = { ...market, atMarket: 40 };
    expect(backedSellProceeds(market, 40) + backedSellProceeds(after, 10)).toBeCloseTo(backedSellProceeds(market, 50), 5);
    expect(backedTokensWorth(after, backedSellProceeds(after, 10))).toBeCloseTo(10, 4);
    expect(backedTokensWorth(after, backedSellProceeds(after, 60) + 0.001)).toBeNull();
  });

  it("rises when liquidity is added, and mints nothing for it", () => {
    const ledger = [...opening(AFTER), ...buy(AFTER, ANN, 21, 10)];
    ledger.push(lock(AFTER, OWNER, 20), entry(AFTER, "creator_token_buy", OWNER, OWNER, 20, { tokenId: TOKEN, liquidityTopUp: true }));
    const market = creatorMarketOf(ledger, TOKEN);
    expect(market.circulating).toBeCloseTo(110, 6);
    expect(market.backing).toBeCloseTo(112.8, 6);
    expect(market.price).toBeCloseTo((2 * 112.8) / 110, 6);
    expect(quoteSell(record(ledger), 10, AFTER).proceeds).toBeCloseTo(backedSellProceeds({ backing: 112.8, circulating: 110 }, 10), 5);
  });

  it("gives the second of two buyers what their payment buys at the price the first one left", () => {
    // Two devices each quote 21 SWARM for 10 tokens; the block carries both payments first.
    const [annPays, annBuys] = buy(AFTER, ANN, 21, 10);
    const [benPays, benBuys] = buy(AFTER, BEN, 21, 10);
    const ledger = [...opening(AFTER), annPays, benPays];
    // A payment backs nothing until its purchase arrives, so it is not liquidity for the other buyer.
    expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ circulating: 100, backing: 80 });
    ledger.push(annBuys, benBuys);
    const market = creatorMarketOf(ledger, TOKEN);
    expect(market.held(ANN)).toBeCloseTo(10, 6);
    expect(market.held(BEN)).toBeCloseTo(110 * (Math.sqrt(1 + 16.8 / 96.8) - 1), 6);
    expect(market.trimmed).toBeCloseTo(10 - market.held(BEN), 6);
    // The ledger still accounts for the whole vault, so no device is left with its own idea of it.
    const { vault, explained } = vaultFromLedger(ledger, TOKEN);
    expect(explained).toBe(true);
    expect(vault.circulatingSupply).toBeCloseTo(market.circulating, 5);
    expect(vault.buybackReserve + vault.stabilityFloor).toBeCloseTo(113.6, 5);
  });

  it("counts only the tokens a payment backs, whatever the purchase says", () => {
    // Ben pays for one token and writes down fifty.
    const ledger = [...opening(AFTER), ...buy(AFTER, BEN, backedBuyCost({ backing: 80, circulating: 100 }, 1), 50)];
    expect(creatorMarketOf(ledger, TOKEN).held(BEN)).toBeCloseTo(1, 5);
  });

  it("prices a token that already existed by its backing from the fork on, and reads its history as it was", () => {
    // Bought on the curve before the fork: 100 tokens for 25 SWARM at a supply of 100.
    const ledger = [...opening(BEFORE), ...buy(BEFORE, ANN, 25, 100)];
    expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ circulating: 200, backing: 100 });
    expect(creatorMarketOf(ledger, TOKEN).held(ANN)).toBe(100);
    // After it, the 100 SWARM behind the same 200 tokens set the price.
    expect(creatorMarketOf(ledger, TOKEN).price).toBeCloseTo(1, 9);
    const { cost } = quoteBuy(record(ledger), 10, AFTER);
    expect(cost).toBeCloseTo((100 * (1.05 ** 2 - 1)) / 0.8, 5);
    ledger.push(...buy(AFTER, BEN, cost, 10));
    const market = creatorMarketOf(ledger, TOKEN);
    expect(market.held(BEN)).toBeCloseTo(10, 6);
    expect(market.price).toBeCloseTo(1.05, 5);
  });

  it("gives backing nobody's tokens stand for to the creator, not to the next buyer", () => {
    const ledger = opening(AFTER);
    // The creator sells every opening token for half its worth, as an old capped sell could, and leaves 40 behind.
    ledger.push(payout(AFTER, OWNER, 40, 100));
    expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ circulating: 0, backing: 40 });
    // Ben starts the market over: 100 tokens cost what a deployment does. He does not get the 40.
    expect(backedBuyCost({ backing: 0, circulating: 0 }, 100)).toBeCloseTo(100, 6);
    ledger.push(...buy(AFTER, BEN, 100, 100));
    const market = creatorMarketOf(ledger, TOKEN);
    expect(market.held(BEN)).toBeCloseTo(100, 6);
    expect(market.backing).toBeCloseTo(80, 6);
    expect(market.orphaned).toBeCloseTo(40, 6);
    expect(market.price).toBeCloseTo(1.6, 6);
    const { vault } = vaultFromLedger(ledger, TOKEN);
    expect(vault.buybackReserve + vault.stabilityFloor).toBeCloseTo(80, 5);
    expect(vault.creatorEarnings).toBeCloseTo(15 + 15 + 40, 5);

    // The creator may withdraw it, and the vault is still fully accounted for afterwards.
    ledger.push(entry(AFTER, "token_transfer", VAULT, OWNER, 55, { vaultCustody: true, direction: "release", tokenId: TOKEN, layer: "creator-earnings" }));
    const after = vaultFromLedger(ledger, TOKEN);
    expect(after.explained).toBe(true);
    expect(after.vault.creatorEarnings).toBeCloseTo(15, 5);
    expect(after.vault.buybackReserve + after.vault.stabilityFloor).toBeCloseTo(80, 5);
  });

  describe("for a token deployed with Credits", () => {
    it("opens at once on the liquidity held in Credits, and asks its creator for nothing", () => {
      const ledger = [deployedWithCredits(AFTER)];
      const market = creatorMarketOf(ledger, TOKEN);
      expect(market).toMatchObject({ circulating: 100, backing: 0, creditBacking: 80, openingDue: 0, openingUnpaid: 0, creditsDue: 100 });
      expect(market.price).toBeCloseTo(1.6, 9);
      const view = vaultFromLedger(ledger, TOKEN);
      expect(view).toMatchObject({ explained: true, openingDue: 0, creditsDue: 100 });
      expect(view.vault).toMatchObject({ creditBacking: 80, buybackReserve: 0, circulatingSupply: 100 });
      // The same price as one deployed with SWARM.
      expect(quoteBuy(record(ledger), 10, AFTER).cost).toBeCloseTo(quoteBuy(record(opening(AFTER)), 10, AFTER).cost, 9);
    });

    it("lets every buyer sell again before the SWARM arrives, and nobody the opening tokens", () => {
      const ledger = [deployedWithCredits(AFTER)];
      for (const [who, tokens] of [[ANN, 10], [BEN, 30]] as const) ledger.push(...buy(AFTER, who, quoteBuy(record(ledger), tokens, AFTER).cost, tokens));
      expect(creatorMarketOf(ledger, TOKEN).held(OWNER)).toBe(0);
      expect(creatorMarketOf(ledger, TOKEN).waiting(OWNER)).toBe(100);
      // Whoever sells first, the other is paid too: what buyers put in covers them all.
      for (const [who, tokens] of [[ANN, 10], [BEN, 30]] as const) {
        const before = quoteSell(record(ledger), tokens, AFTER).proceeds;
        expect(before).toBeGreaterThan(tokens * 1.6 * 0.99);
        ledger.push(payout(AFTER, who, before, tokens));
      }
      expect(real(ledger)).toBeGreaterThanOrEqual(0);
      expect(creatorMarketOf(ledger, TOKEN).price).toBeCloseTo(1.6, 5);
    });

    it("keeps its price when the SWARM arrives, and the opening tokens can then be sold", () => {
      const ledger = [deployedWithCredits(AFTER), ...buy(AFTER, ANN, 21, 10)];
      const price = creatorMarketOf(ledger, TOKEN).price;
      ledger.push(settled(AFTER));
      const market = creatorMarketOf(ledger, TOKEN);
      expect(market).toMatchObject({ creditBacking: 0, creditsDue: 0 });
      expect(market.circulating).toBeCloseTo(110, 6);
      expect(market.price).toBeCloseTo(price, 9);
      expect(market.held(OWNER)).toBe(100);
      expect(vaultFromLedger(ledger, TOKEN)).toMatchObject({ explained: true, creditsDue: 0 });
    });

    it("does not take a creator's own purchase, or Credits added as liquidity, for its opening price", () => {
      const ledger = [deployedWithCredits(AFTER), ...buy(AFTER, OWNER, 100, 41)];
      expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ creditsDue: 100 });
      expect(creatorMarketOf(ledger, TOKEN).held(OWNER)).toBeCloseTo(41, 6);
      ledger.push(entry(AFTER, "credit_lock", "community-pool", VAULT, 100, { creditsLocked: 10_000 }));
      expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ creditsDue: 100, creditBacking: 80 });
    });

    it("counts one from before the fork once its SWARM arrives, and still asks for none", () => {
      const ledger = [deployedWithCredits(BEFORE)];
      expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ circulating: 0, openingUnpaid: 100, openingDue: 0, creditsDue: 100, creditBacking: 0 });
      ledger.push(settled(BEFORE));
      expect(creatorMarketOf(ledger, TOKEN)).toMatchObject({ circulating: 100, backing: 80, creditsDue: 0 });
    });

    it("takes one that names too few Credits for an unpaid deployment", () => {
      expect(creatorMarketOf([deployedWithCredits(AFTER, 500)], TOKEN)).toMatchObject({ circulating: 0, creditBacking: 0, creditsDue: 0, openingDue: 100 });
    });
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
