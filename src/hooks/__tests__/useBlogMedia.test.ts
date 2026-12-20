import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

type Media = { url: string; kind: "image"; mime: string; manifestId: string };
type Opts = { reuse?: Map<string, Media>; onProgress?: (m: Media[]) => void };

const calls: Array<{ opts: Opts; resolve: (r: { media: Media[]; pendingManifestIds: string[] }) => void }> = [];
let active = 0;
let maxActive = 0;

vi.mock("@/contexts/P2PContext", () => {
  const ctx = { ensureManifest: async () => null };
  return { useP2PContext: () => ctx };
});

vi.mock("@/lib/blogging/heroMedia", async (orig) => {
  const real = await orig<typeof import("@/lib/blogging/heroMedia")>();
  return {
    ...real,
    loadBlogMedia: vi.fn((_ids: string[], _ensure: unknown, opts: Opts) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      return new Promise((resolve) => {
        calls.push({
          opts,
          resolve: (r) => {
            active -= 1;
            resolve(r);
          },
        });
      });
    }),
  };
});

import { useBlogMedia } from "../useBlogMedia";

const img = (id: string): Media => ({ url: `blob:${id}`, kind: "image", mime: "image/png", manifestId: id });
const ids = ["a", "b"];

describe("useBlogMedia", () => {
  beforeEach(() => {
    calls.length = 0;
    active = 0;
    maxActive = 0;
    URL.revokeObjectURL = vi.fn();
  });

  it("shows the first picture before slower attachments finish", async () => {
    const { result } = renderHook(() => useBlogMedia(ids));
    await waitFor(() => expect(calls).toHaveLength(1));
    act(() => calls[0].opts.onProgress?.([img("a")]));
    expect(result.current.media.map((m) => m.url)).toEqual(["blob:a"]);
    await act(async () => calls[0].resolve({ media: [img("a"), img("b")], pendingManifestIds: [] }));
    expect(result.current.media).toHaveLength(2);
  });

  it("never runs two loads at once and reuses what is already decrypted", async () => {
    const { result } = renderHook(() => useBlogMedia(ids));
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => calls[0].resolve({ media: [img("a")], pendingManifestIds: ["b"] }));

    // Two refresh signals while a retry is running fold into one follow-up run.
    await act(async () => {
      window.dispatchEvent(new Event("p2p-posts-updated"));
      window.dispatchEvent(new Event("p2p-posts-updated"));
    });
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].opts.reuse?.get("a")?.url).toBe("blob:a");
    await act(async () => calls[1].resolve({ media: [img("a"), img("b")], pendingManifestIds: [] }));
    await waitFor(() => expect(calls).toHaveLength(3));
    await act(async () => calls[2].resolve({ media: [img("a"), img("b")], pendingManifestIds: [] }));

    expect(maxActive).toBe(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith("blob:a");
    expect(result.current.media.map((m) => m.url)).toEqual(["blob:a", "blob:b"]);
  });
});
