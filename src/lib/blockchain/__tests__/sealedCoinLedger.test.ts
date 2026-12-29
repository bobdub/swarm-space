import { describe, expect, it } from "vitest";
import { newSealedCoinFold, sealedCoinMarketOf, sealedCoinPrice, SEALABLE_MB, stepSealedCoins } from "../sealedCoinLedger";
import { vaultPool, vaultTotalsOf } from "../poolLedger";
import type { SwarmTransaction } from "../types";

const MB = 1_000_000;

describe("the price of a sealed coin", () => {
  it("is the SWARM in the coin plus its data by weight", () => {
    expect(sealedCoinPrice(10_000, 500 * MB, 0)).toBeCloseTo(1 + 500 / SEALABLE_MB, 3);
    expect(sealedCoinPrice(10_000, SEALABLE_MB * MB, 0)).toBeCloseTo(2, 3);
  });

  it("grows with the weight, and falls as more weight waits to be sold", () => {
    const at = (mb: number, held = mb) => sealedCoinPrice(100, mb * MB, held * MB);
    expect(at(500)).toBeGreaterThan(at(200));
    expect(at(200, 100_000)).toBeLessThan(at(200));
    expect(at(200, 100_000)).toBeGreaterThan(1);
  });

  it("is the coin's own SWARM alone while the vault has nothing liquid", () => {
    expect(sealedCoinPrice(0, 500 * MB, 0)).toBe(1);
  });
});

it("carried on block by block, the market reads as it does from the start", () => {
  const [ann, ben] = ["a".repeat(16), "b".repeat(16)];
  const hash = "ab".repeat(32);
  let n = 0;
  const tx = (fields: Partial<SwarmTransaction>) => ({ id: `t${++n}`, timestamp: "2027-02-01T00:00:00Z", fee: 0, amount: 0, ...fields }) as SwarmTransaction;
  const ledger = [
    tx({ type: "pool_donate", from: ann, to: "community-pool", amount: 100 }),
    tx({ type: "coin_market_list", from: ann, to: "market_escrow:C", amount: 1, meta: { kind: "sealed-coin", coinId: "x", bytes: 500 * MB, entries: 1, merkleRoot: hash, recordHash: hash } }),
    tx({ type: "mining_reward", from: "system", to: "community-pool", amount: 2.5 }),
    tx({ type: "coin_market_list", from: ben, to: "market_escrow:O", amount: 1.45, meta: { kind: "sealed-coin-order", saleId: "C" } }),
    tx({ type: "coin_market_settle", from: "market_escrow:C", to: ben, amount: 1, meta: { orderId: "O" } }),
  ];
  const fold = newSealedCoinFold();
  for (const entry of ledger) stepSealedCoins(fold, entry);
  expect(fold.market).toEqual(sealedCoinMarketOf(ledger));
  expect(fold.pool).toBe(vaultPool(vaultTotalsOf(ledger)));
  expect(fold.market.orders.get("O")).toMatchObject({ fair: true, state: "open" });
  expect(fold.market.sales.get("C")).toMatchObject({ state: "sold", buyer: ben });
});
