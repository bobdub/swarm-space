import { describe, expect, it } from "vitest";
import type { BraidedCromo } from "./cromoBraider.standalone";
import { advanceLineage, anchorFromBraid, selectAnchorBraid, verifyCromoAnchor } from "./cromoLineage";

const braid = (id: string, health: BraidedCromo["health"], createdAt = 1): BraidedCromo => ({
  cromoId: id.repeat(64).slice(0, 64), braidMerkleRoot: "f".repeat(64), createdAt, health,
  lockedWalletCount: health === "healthy" ? 2 : health === "mutated" ? 1 : 0, phaseDelta: 0, quarantined: [],
  isFinalized: health === "healthy",
  strands: [{ strandId: "a", headHash: "h1", blockCount: 1, anchors: [] }, { strandId: "b", headHash: "h2", blockCount: 1, anchors: [] }],
});

describe("cromo lineage", () => {
  it("never anchors an unhealthy braid and prefers healthy", () => {
    expect(selectAnchorBraid([braid("a", "unhealthy")])).toBeNull();
    expect(selectAnchorBraid([braid("b", "mutated", 9), braid("c", "healthy", 1)])?.health).toBe("healthy");
  });
  it("trusts only anchors matching a local braid", () => {
    const b = braid("d", "healthy");
    const anchor = anchorFromBraid(b)!;
    expect(verifyCromoAnchor(anchor, [b])).toBe(b);
    expect(verifyCromoAnchor({ ...anchor, health: "mutated" }, [b])).toBeNull();
    expect(verifyCromoAnchor(anchor, [])).toBeNull();
  });
  it("advances epoch per block and generation per new braid", () => {
    const one = advanceLineage(null, braid("e", "healthy"), 10);
    const same = advanceLineage(one, braid("e", "healthy"), 11);
    const next = advanceLineage(same, braid("1", "mutated"), 12);
    expect([one.epoch, same.epoch, next.epoch]).toEqual([1, 2, 3]);
    expect([one.generation, same.generation, next.generation]).toEqual([1, 1, 2]);
    expect(advanceLineage(next, braid("e", "healthy"), 5)).toBe(next);
  });
});
