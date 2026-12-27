import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { hasEveryPiece } from "@/lib/fileEncryption";
import { put } from "@/lib/store";

describe("hasEveryPiece", () => {
  it("is true only once the last piece is here", async () => {
    const chunks = ["piece-1", "piece-2"];
    await put("chunks", { ref: "piece-1", cipher: "x" });
    expect(await hasEveryPiece({ chunks })).toBe(false);
    await put("chunks", { ref: "piece-2", cipher: "x" });
    expect(await hasEveryPiece({ chunks })).toBe(true);
  });
});
