import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { mintMediaCoinContent } from "../mediaCoin.standalone";
import {
  _resetMediaCoinContentStoreForTest, getMediaCoinContent, listMediaCoinContents,
  mediaCoinContentStore, mediaCoinStage, recordMediaCoinDelivery,
  recordMediaCoinSighting, refreshMediaCoinContents, readMediaCoinContentBlob,
} from "../mediaCoinContentStore";

beforeEach(async () => { await _resetMediaCoinContentStoreForTest(); });

describe("local Media Coin lifecycle", () => {
  it("keeps verified content awaiting relay until an acknowledged handoff, independently per coin", async () => {
    const m = await mintMediaCoinContent({ name: "hello.txt", type: "text/plain", size: 5, async *pieces() { yield new TextEncoder().encode("hello"); } }, "creator", mediaCoinContentStore, { coinId: "original", encrypt: true });
    await recordMediaCoinSighting(m, { hops: 1, fromPeerId: "peer-a" });
    const support = { ...m, coinId: "support", originalCoinId: "original", parentCoinId: "original" };
    await recordMediaCoinSighting(support, { hops: 0 });
    let rec = (await getMediaCoinContent(m.merkleRoot))!;
    expect(mediaCoinStage(false, rec.carriers?.[0])).toBe("Incoming");
    expect(mediaCoinStage(rec.complete, rec.carriers?.[0])).toBe("Awaiting relay");
    await recordMediaCoinDelivery(m, { peerId: "peer-b", returned: false });
    await recordMediaCoinSighting(m, { hops: 2 }); // Later observations cannot erase delivery.
    await refreshMediaCoinContents();
    const row = listMediaCoinContents()[0];
    expect(mediaCoinStage(row.complete, row.carriers?.find((c) => c.coinId === "original"))).toBe("Completed");
    expect(mediaCoinStage(row.complete, row.carriers?.find((c) => c.coinId === "support"))).toBe("Awaiting relay");
    await recordMediaCoinDelivery(support, { returned: true });
    rec = (await getMediaCoinContent(m.merkleRoot))!;
    expect(rec.carriers?.find((c) => c.coinId === "support")).toMatchObject({ originalCoinId: "original", parentCoinId: "original", returned: true });
    expect(rec.carriers?.find((c) => c.coinId === "original")).toMatchObject({ fromPeerId: "peer-a", relayedTo: "peer-b" });
    // The local download is plaintext, not the encrypted chunk or carrier metadata.
    const blob = (await readMediaCoinContentBlob(m.merkleRoot))!;
    expect(blob.type).toBe("text/plain");
    expect(blob.size).toBe(5);
  });
  it("does not invent completion for legacy records or recreate retired records from a late receipt", async () => {
    expect(mediaCoinStage(true)).toBe("Awaiting relay");
    const m = await mintMediaCoinContent({ name: "x", type: "text/plain", size: 1, async *pieces() { yield new Uint8Array([1]); } }, "creator", mediaCoinContentStore, { coinId: "original" });
    await mediaCoinContentStore.deleteContent(m.merkleRoot);
    await recordMediaCoinDelivery(m, { peerId: "peer-b", returned: false });
    expect(await getMediaCoinContent(m.merkleRoot)).toBeNull();
  });
});