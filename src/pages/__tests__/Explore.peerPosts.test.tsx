import "fake-indexeddb/auto";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Post } from "@/types";
import { put } from "@/lib/store";

const mesh = vi.hoisted(() => ({ peers: 1 }));
vi.mock("@/contexts/P2PContext", () => ({ useP2PContext: () => ({ isEnabled: true, stats: { connectedPeers: mesh.peers } }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/components/TopNavigationBar", () => ({ TopNavigationBar: () => null }));
vi.mock("@/components/explore/PublicCellsDirectory", () => ({ PublicCellsDirectory: () => null }));
vi.mock("@/components/preview/GuestSignupPostCard", () => ({ GuestSignupPostCard: () => null }));
vi.mock("@/components/PostCard", () => ({ PostCard: ({ post }: { post: Post }) => <p data-testid="post">{post.id}</p> }));

import Explore from "../Explore";

const savePost = (id: string, day: number) => put("posts", {
  id, author: "u1", authorName: "Bob the Cat", content: id, type: "text",
  createdAt: `2026-11-${String(day).padStart(2, "0")}T00:00:00.000Z`,
} as Post);
const page = () => <MemoryRouter initialEntries={["/explore?tab=posts"]}><Explore /></MemoryRouter>;
const shown = () => screen.queryAllByTestId("post").map((el) => el.textContent);

// The page reads once more when the browser is idle. Do that at once, so what
// shows up later can only have come through the peer's events.
beforeEach(() => vi.stubGlobal("requestIdleCallback", (run: () => void) => { run(); return 0; }));
afterEach(() => vi.unstubAllGlobals());

describe("Explore while a peer's posts arrive", () => {
  it("shows them while events keep coming, each in its place by date", async () => {
    await savePost("middle", 10);
    render(page());
    await vi.waitFor(() => expect(shown()).toEqual(["middle"]));

    await savePost("older", 5);
    await savePost("newer", 15);
    // Every file that lands sends another event: they never pause.
    const files = setInterval(() => act(() => { window.dispatchEvent(new Event("p2p-posts-updated")); }), 200);
    try {
      await vi.waitFor(() => expect(shown()).toEqual(["newer", "middle", "older"]));
    } finally {
      clearInterval(files);
    }
  });

  it("shows posts that landed just before the page heard of the peer", async () => {
    mesh.peers = 0;
    const { rerender } = render(page());
    await vi.waitFor(() => expect(shown()).toContain("middle"));
    await savePost("early", 20);
    mesh.peers = 1;
    rerender(page());
    await vi.waitFor(() => expect(shown()).toContain("early"));
  });
});
