import { describe, it, expect, vi, beforeEach } from "vitest";

const manifests = new Map<string, unknown>();

vi.mock("@/lib/store", () => ({
  get: vi.fn(async (_store: string, id: string) => manifests.get(id) ?? null),
}));

vi.mock("@/lib/fileEncryption", () => ({
  importFileKey: vi.fn(async () => ({}) as CryptoKey),
  decryptAndReassembleFile: vi.fn(async (m: { mime: string }) => new Blob(["x"], { type: m.mime })),
}));

vi.mock("@/lib/pipeline/deliveryTelemetry", () => ({
  reportDeliveryEvent: vi.fn(),
}));

import { loadBlogHeroImage, loadBlogMedia } from "../heroMedia";

function makeManifest(fileId: string, mime: string) {
  return { fileId, mime, size: 10, originalName: fileId, fileKey: "k", chunks: [{ id: "c1" }] };
}

describe("loadBlogHeroImage", () => {
  beforeEach(() => {
    manifests.clear();
    globalThis.URL.createObjectURL = vi.fn(() => "blob:hero") as unknown as typeof URL.createObjectURL;
  });

  it("resolves a video manifest as a video hero", async () => {
    manifests.set("v1", makeManifest("v1", "video/mp4"));
    const res = await loadBlogHeroImage(["v1"], async () => null);
    expect(res.hero).toEqual({ url: "blob:hero", kind: "video", mime: "video/mp4", manifestId: "v1" });
    expect(res.heroUrl).toBe("blob:hero");
  });

  it("resolves an image manifest as an image hero", async () => {
    manifests.set("i1", makeManifest("i1", "image/png"));
    const res = await loadBlogHeroImage(["i1"], async () => null);
    expect(res.hero?.kind).toBe("image");
  });

  it("skips unsupported types", async () => {
    manifests.set("p1", makeManifest("p1", "application/pdf"));
    const res = await loadBlogHeroImage(["p1"], async () => null);
    expect(res.hero).toBeNull();
  });
});

describe("loadBlogMedia", () => {
  beforeEach(() => {
    manifests.clear();
    let n = 0;
    globalThis.URL.createObjectURL = vi.fn(() => `blob:m${++n}`) as unknown as typeof URL.createObjectURL;
  });

  it("returns every picture and clip in attachment order", async () => {
    manifests.set("i1", makeManifest("i1", "image/png"));
    manifests.set("p1", makeManifest("p1", "application/pdf"));
    manifests.set("i2", makeManifest("i2", "image/jpeg"));
    const res = await loadBlogMedia(["i1", "p1", "i2"], async () => null);
    expect(res.media.map((m) => m.manifestId)).toEqual(["i1", "i2"]);
    expect(res.pendingManifestIds).toEqual([]);
  });

  it("keeps the ones it has and reports the rest as pending", async () => {
    manifests.set("i1", makeManifest("i1", "image/png"));
    const res = await loadBlogMedia(["i1", "i2"], async () => null);
    expect(res.media).toHaveLength(1);
    expect(res.pendingManifestIds).toEqual(["i2"]);
  });

  it("reuses media decrypted on an earlier pass", async () => {
    manifests.set("i2", makeManifest("i2", "image/png"));
    const earlier = { url: "blob:old", kind: "image" as const, mime: "image/png", manifestId: "i1" };
    const res = await loadBlogMedia(["i1", "i2"], async () => null, {
      reuse: new Map([["i1", earlier]]),
    });
    expect(res.media[0]).toBe(earlier);
    expect(res.media[1].manifestId).toBe("i2");
  });
});

describe("loadBlogMedia progress", () => {
  it("reports each item as it resolves", async () => {
    manifests.clear();
    manifests.set("i1", makeManifest("i1", "image/png"));
    manifests.set("i2", makeManifest("i2", "image/png"));
    const seen: number[] = [];
    await loadBlogMedia(["i1", "i2"], async () => null, { onProgress: (m) => seen.push(m.length) });
    expect(seen).toEqual([1, 2]);
  });
});
