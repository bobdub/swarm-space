import "fake-indexeddb/auto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as null | { id: string; publicKey: string }, key: null as string | null }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<object>()),
  getCurrentUser: () => session.user,
  getCachedPrivateKey: async () => session.key,
}));

import { computeUserId, genIdentityKeyPair } from "@/lib/crypto";
import { get, put } from "@/lib/store";
import type { Post } from "@/types";
import { signAuthored } from "../authorProof";
import { _resetSynapseSignerForTests } from "../synapseSigner";
import { getTestMode, type ContentItem } from "../testMode.standalone";

let alice: { id: string; publicKey: string; privateKey: string };
beforeAll(async () => {
  const keys = await genIdentityKeyPair();
  alice = { ...keys, id: await computeUserId(keys.publicKey) };
});

async function signedPost(over: Partial<Post> = {}): Promise<Post> {
  _resetSynapseSignerForTests();
  session.user = { id: alice.id, publicKey: alice.publicKey };
  session.key = alice.privateKey;
  try {
    return await signAuthored<Post>("post", {
      id: crypto.randomUUID(), author: alice.id, type: "text", content: "hello", createdAt: "2026-12-20T00:00:00.000Z", ...over,
    });
  } finally { session.user = null; session.key = null; }
}

const tm = getTestMode() as unknown as { handleContentPush(msg: object): Promise<void>; getContent(): ContentItem[] };
const push = (post: Post, id = post.id) => tm.handleContentPush({
  type: "content-push", items: [{ id, type: "post", data: JSON.parse(JSON.stringify(post)), author: post.author, timestamp: 1, hash: "h" }],
});
const passedOn = (id: string) => tm.getContent().find((item) => item.id === id)?.data as Post | undefined;

describe("a post that reaches Test Mode", () => {
  it("is saved and passed on as its author signed it", async () => {
    const post = await signedPost();
    await push(post);
    expect((await get<Post>("posts", post.id))?.content).toBe("hello");
    expect(passedOn(post.id)?.content).toBe("hello");
  });

  it("is dropped when it isn't what the author signed", async () => {
    const post = await signedPost();
    await push({ ...post, content: "changed" });
    expect(await get("posts", post.id)).toBeUndefined();
    expect(passedOn(post.id)).toBeUndefined();
  });

  it("never replaces the signed copy with a changed one, however new", async () => {
    const post = await signedPost();
    await put("posts", post);
    const { authorProof: _proof, ...bare } = post;
    void _proof;
    await push({ ...bare, content: "changed", editedAt: "2026-12-26T00:00:00.000Z" });
    expect((await get<Post>("posts", post.id))?.content).toBe("hello");
    expect(passedOn(post.id)?.content).toBe("hello");
  });

  it("must be the post its envelope names", async () => {
    const post = await signedPost();
    await push(post, "another-id");
    expect(await get("posts", post.id)).toBeUndefined();
    expect(passedOn("another-id")).toBeUndefined();
  });

  it("is still accepted unsigned if it is from before signatures", async () => {
    const post: Post = { id: crypto.randomUUID(), author: "someone", type: "text", content: "old", createdAt: "2026-01-01T00:00:00.000Z" };
    await push(post);
    expect((await get<Post>("posts", post.id))?.content).toBe("old");
  });

  it("is not passed on when the copy here belongs to a private project", async () => {
    const post = await signedPost();
    await put("posts", { ...post, _privateProject: "p1" });
    await push(post);
    expect(passedOn(post.id)).toBeUndefined();
  });
});
