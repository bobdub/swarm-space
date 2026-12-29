import { describe, expect, it } from "vitest";
import { evaluateVaultInflow, type VaultInflowState } from "./creatorVaultInflow";

const base = (o: Partial<VaultInflowState> = {}): VaultInflowState => ({
  stagedCredits: 0, ...o,
});

describe("creator vault inflow gate", () => {
  it("holds fewer than 100 credits without liquid value", () => {
    const d = evaluateVaultInflow(base(), { kind: "credits" }, 45);
    expect(d.action).toBe("hold");
    expect(d.action !== "refund" && [d.liquidSwarm, d.next.stagedCredits]).toEqual([0, 45]);
  });
  it("wraps every 100 credits into 1 SWARM and keeps the remainder", () => {
    const d = evaluateVaultInflow(base({ stagedCredits: 45 }), { kind: "credits" }, 160);
    expect(d.action !== "refund" && [d.liquidSwarm, d.next.stagedCredits]).toEqual([2, 5]);
  });
  it("refunds non-finite amounts", () => {
    expect(evaluateVaultInflow(base(), { kind: "swarm" }, NaN).action).toBe("refund");
  });
});
