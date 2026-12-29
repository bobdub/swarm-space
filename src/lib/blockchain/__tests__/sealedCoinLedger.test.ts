import { describe, expect, it } from "vitest";
import { sealedCoinPrice, SEALABLE_MB } from "../sealedCoinLedger";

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
