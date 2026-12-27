import "fake-indexeddb/auto";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Post } from "@/types";
import { put } from "@/lib/store";

const mesh = vi.hoisted(() => ({ peers: 1, ensureManifest: vi.fn() }));
vi.mock("@/contexts/P2PContext", () => ({
  useP2PContext: () => ({ broadcastPost: vi.fn(), ensureManifest: mesh.ensureManifest, stats: { connectedPeers: mesh.peers } }),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/components/streaming/StreamPostCardContent", () => ({ StreamPostCardContent: () => null }));

import { PostCard } from "../PostCard";

/** Tells the card it scrolled into view. */
let comeIntoView: () => void = () => {};

beforeEach(() => {
  mesh.peers = 1;
  mesh.ensureManifest.mockReset().mockResolvedValue(null);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
      comeIntoView = () => callback([{ isIntersecting: true }]);
    }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => vi.unstubAllGlobals());

const show = (fileId: string) => render(
  <MemoryRouter>
    <PostCard post={{
      id: `post-${fileId}`, author: "u1", authorName: "Bob the Cat", content: "hello", type: "image",
      manifestIds: [fileId], createdAt: new Date().toISOString(),
    } as Post} />
  </MemoryRouter>,
);

describe("PostCard pictures still on their way", () => {
  it("asks the mesh for its picture only once the post is on screen", async () => {
    show("picture-a");
    await screen.findByText("Syncing across the mesh…");
    expect(mesh.ensureManifest).not.toHaveBeenCalled();

    act(() => comeIntoView());
    await vi.waitFor(() => expect(mesh.ensureManifest).toHaveBeenCalledWith("picture-a", { includeChunks: true }));
  });

  it("says a picture is syncing while its pieces are missing, not that it is broken", async () => {
    await put("manifests", { fileId: "picture-b", chunks: ["missing-piece"], mime: "image/png", size: 1, originalName: "b.png" });
    show("picture-b");
    act(() => comeIntoView());
    await screen.findByText("Syncing across the mesh…");
    expect(screen.queryByText(/unable to decrypt/i)).toBeNull();
    await vi.waitFor(() => expect(mesh.ensureManifest).toHaveBeenCalledWith("picture-b", { includeChunks: true }));
  });
});
