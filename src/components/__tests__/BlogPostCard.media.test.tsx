import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Post } from "@/types";

const mediaState = { media: [] as Array<{ url: string; kind: "image" | "video"; mime: string }> };

vi.mock("@/hooks/useBlogMedia", () => ({
  useBlogMedia: () => ({ media: mediaState.media, loading: false, pendingManifestIds: [] }),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/components/ShareButton", () => ({
  ShareButton: ({ postId }: { postId: string }) => <button aria-label="Share">{postId}</button>,
}));
vi.mock("@/components/Avatar", () => ({ Avatar: () => null }));
vi.mock("@/lib/posts", () => ({ deletePost: vi.fn() }));

import { BlogPostCard } from "../BlogPostCard";

const body = "The Raven\n\n" + "A long blog body about a game. ".repeat(40);

function makePost(extra: Partial<Post> = {}): Post {
  return {
    id: "post-1",
    author: "u1",
    authorName: "bobdub",
    content: body,
    type: "image",
    manifestIds: ["m1", "m2"],
    createdAt: new Date().toISOString(),
    ...extra,
  } as Post;
}

function renderCard(post: Post) {
  return render(
    <MemoryRouter>
      <BlogPostCard post={post} />
    </MemoryRouter>,
  );
}

describe("BlogPostCard media and sharing", () => {
  it("shows every picture of a blog with two pictures", () => {
    mediaState.media = [
      { url: "blob:a", kind: "image", mime: "image/png" },
      { url: "blob:b", kind: "image", mime: "image/png" },
    ];
    const { container } = renderCard(makePost());
    const srcs = Array.from(container.querySelectorAll("img")).map((img) => img.getAttribute("src"));
    expect(srcs).toContain("blob:a");
    expect(srcs).toContain("blob:b");
  });

  it("shows a share button", () => {
    mediaState.media = [];
    renderCard(makePost());
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
  });

  it("hides the share button for private project posts", () => {
    mediaState.media = [];
    renderCard(makePost({ _privateProject: "proj-1" } as Partial<Post>));
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
  });
});
