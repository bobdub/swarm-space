import "fake-indexeddb/auto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as null | { id: string; publicKey: string }, key: null as string | null }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<object>()),
  getCurrentUser: () => session.user,
  getCachedPrivateKey: async () => session.key,
}));

import { computeUserId, genIdentityKeyPair } from "@/lib/crypto";
import { ENTRY_PROOF_CUTOFF_MS } from "@/lib/blockchain/issuance";
import { ENTITY_USER_ID } from "@/lib/entityIdentity";
import { get, put } from "@/lib/store";
import type { Comment, CreditTransaction, Post, Project } from "@/types";
import { authorStanding, proveOwnContent, settleAuthored, isLaterCopy, signAuthored, storeFromPeer } from "../authorProof";
import { creditTransferStanding, signCreditTransfer } from "../creditProof";
import { _resetSynapseSignerForTests } from "../synapseSigner";
import { StandaloneSwarmMesh } from "../swarmMesh.standalone";

interface Member { id: string; publicKey: string; privateKey: string }
let alice: Member; let bob: Member;
const BEFORE = ENTRY_PROOF_CUTOFF_MS - 1000;
const AFTER = ENTRY_PROOF_CUTOFF_MS + 1000;

async function member(): Promise<Member> {
  const keys = await genIdentityKeyPair();
  return { ...keys, id: await computeUserId(keys.publicKey) };
}
function signIn(who: Member | null, unlocked = true): void {
  _resetSynapseSignerForTests();
  session.user = who && { id: who.id, publicKey: who.publicKey };
  session.key = who && unlocked ? who.privateKey : null;
}
async function as<T>(who: Member, work: () => Promise<T>): Promise<T> {
  signIn(who);
  try { return await work(); } finally { signIn(null); }
}

const post = (over: Partial<Post> = {}): Post => ({
  id: crypto.randomUUID(), author: alice.id, type: "text", content: "hello", createdAt: "2026-12-20T00:00:00.000Z", tags: ["a"], ...over,
});
const wire = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const stand = (item: object) => authorStanding("post", item as never);

beforeAll(async () => { [alice, bob] = await Promise.all([member(), member()]); });
beforeEach(() => signIn(null));

describe("an author's signature", () => {
  it("still holds after travelling, and after others react", async () => {
    const signed = await as(alice, () => signAuthored("post", post({ projectId: null, nsfw: undefined })));
    expect(await stand(wire(signed))).toBe("proven");
    expect(await stand({ ...signed, reactions: [{ userId: "x", emoji: "🔥", createdAt: "" }], editedAt: "2026-12-21T00:00:00Z", _syncedToMesh: true })).toBe("proven");
  });

  it.each([["content", "changed"], ["author", "someone"], ["createdAt", "2020-01-01"], ["unlockCostAmount", 1], ["manifestIds", ["x"]]])(
    "doesn't cover a different %s", async (field, value) => {
      const signed = await as(alice, () => signAuthored("post", post()));
      expect(await stand({ ...signed, [field]: value })).toBe("refused");
    });

  it("can't be made for someone else, or with a locked wallet", async () => {
    expect((await as(bob, () => signAuthored("post", post()))).authorProof).toBeUndefined();
    signIn(alice, false);
    expect((await signAuthored("post", post())).authorProof).toBeUndefined();
  });

  it("is left alone while it still covers the item", async () => {
    await as(alice, async () => {
      const signed = await signAuthored("post", post());
      expect(await signAuthored("post", signed)).toBe(signed);
      const edited = await signAuthored("post", { ...signed, content: "again" });
      expect(Date.parse(edited.authorProof!.signedAt)).toBeGreaterThan(Date.parse(signed.authorProof!.signedAt));
      expect(await stand(edited)).toBe("proven");
    });
  });
});

describe("what a peer's copy may change", () => {
  it("refuses a copy whose signature doesn't match", async () => {
    const forged = { ...(await as(alice, () => signAuthored("post", post()))), content: "forged" };
    expect(await storeFromPeer("post", forged)).toEqual({ stored: null, held: null });
  });

  it("keeps the author's words but takes newer reactions", async () => {
    const mine = await as(alice, () => signAuthored("post", post()));
    await put("posts", { ...mine, _origin: "local" });
    const { authorProof: _p, ...bare } = mine;
    const reactions = [{ userId: bob.id, emoji: "🔥", createdAt: "2026-12-21T00:00:00Z" }];
    const { stored } = await storeFromPeer("post", { ...bare, content: "changed", editedAt: "2026-12-21T00:00:00Z", reactions, _origin: "synced", _localOnly: true });
    expect(stored).toMatchObject({ content: "hello", reactions, authorProof: mine.authorProof, _origin: "local" });
    expect(stored).not.toHaveProperty("_localOnly");
    expect(await stand(await get("posts", mine.id) as object)).toBe("proven");
  });

  it("takes the author's own later edit, whatever date the held copy claims", async () => {
    const first = await as(alice, () => signAuthored("post", post()));
    await put("posts", { ...first, editedAt: "2030-01-01T00:00:00Z" });
    const edit = await as(alice, () => signAuthored("post", { ...first, content: "edited", editedAt: "2026-12-22T00:00:00Z" }));
    expect((await storeFromPeer("post", edit)).stored).toMatchObject({ content: "edited" });
    expect((await storeFromPeer("post", first)).held).toMatchObject({ content: "edited" });
  });

  it("never changes the signed-in member's own unsigned post", async () => {
    const mine = post();
    await put("posts", mine);
    signIn(alice);
    expect((await storeFromPeer("post", { ...mine, content: "not mine", editedAt: "2026-12-22T00:00:00Z" })).held).toMatchObject({ content: "hello" });
  });

  it("never moves an item to another author", async () => {
    const mine = post();
    await put("posts", mine);
    const taken = await as(bob, () => signAuthored("post", { ...mine, author: bob.id }));
    expect((await storeFromPeer("post", taken)).stored).toBeNull();
  });

  it("lets only the author change a comment", async () => {
    const comment: Comment = { id: crypto.randomUUID(), postId: "p", author: alice.id, text: "nice", createdAt: "2026-12-20T00:00:00Z" };
    const signed = await as(alice, () => signAuthored("comment", comment));
    await storeFromPeer("comment", signed);
    await storeFromPeer("comment", { ...comment, text: "nasty", createdAt: "2026-12-24T00:00:00Z" });
    expect(await get("comments", comment.id)).toMatchObject({ text: "nice" });
    const gone = await as(alice, () => signAuthored("comment", { ...signed, text: "[deleted]" }));
    expect((await storeFromPeer("comment", gone)).stored).toMatchObject({ text: "[deleted]" });
  });

  it("lets members add to a project but only the owner change its details", async () => {
    const project: Project = {
      id: crypto.randomUUID(), name: "Garden", description: "", owner: alice.id, members: [alice.id], feedIndex: [],
      settings: { visibility: "public", allowJoinRequests: true }, meta: { createdAt: "2026-12-20T00:00:00Z", updatedAt: "2026-12-20T00:00:00Z" },
    };
    const signed = await as(alice, () => signAuthored("project", project));
    await put("projects", signed);
    const later = { createdAt: project.meta.createdAt, updatedAt: "2026-12-21T00:00:00Z" };
    const { authorProof: _p, ...bare } = signed;
    const { stored } = await storeFromPeer("project", { ...bare, name: "Mine now", members: [alice.id, bob.id], meta: later });
    expect(stored).toMatchObject({ name: "Garden", members: [alice.id, bob.id], authorProof: signed.authorProof });
    expect((await storeFromPeer("project", await as(bob, () => signAuthored("project", { ...bare, owner: bob.id, meta: later })))).stored).toBeNull();
  });

  it("doesn't rewrite a copy that says the same thing", async () => {
    const signed = await as(alice, () => signAuthored("post", post()));
    await put("posts", signed);
    expect((await storeFromPeer("post", wire(signed))).stored).toBeNull();
  });

  it("takes both when two copies arrive at once", async () => {
    const first = await as(alice, () => signAuthored("post", post()));
    const edit = await as(alice, () => signAuthored("post", { ...first, content: "edited" }));
    await Promise.all([storeFromPeer("post", edit), storeFromPeer("post", first)]);
    expect(await get("posts", first.id)).toMatchObject({ content: "edited" });
  });
});

describe("items with no signature", () => {
  const settle = (incoming: Post, held: Post | null, now: number) =>
    settleAuthored("post", incoming as never, held as never, { incoming: "unproven", heldProven: false, selfId: null, now });

  it("are taken as before until the change, and older ones after it", () => {
    const old = post(); const fresh = post({ createdAt: new Date(AFTER).toISOString() });
    expect(settle(fresh, null, BEFORE)).toBe(fresh);
    expect(settle(old, null, AFTER)).toBe(old);
    expect(settle(fresh, null, AFTER)).toBeNull();
  });

  it("can't be rewritten without a signature after the change", () => {
    const old = post(); const edit = { ...old, content: "edited", editedAt: "2026-12-22T00:00:00Z" };
    expect(settle(edit, old, BEFORE)).toMatchObject({ content: "edited" });
    expect(settle(edit, old, AFTER)).toMatchObject({ content: "hello" });
  });

  it("are how Infinity speaks from every device", () => {
    const line = post({ author: ENTITY_USER_ID, createdAt: new Date(AFTER).toISOString() });
    expect(settle(line, null, AFTER)).toBe(line);
  });

  it("are signed once the author's wallet is unlocked", async () => {
    signIn(alice, false);
    const written = await signAuthored("post", post());
    await put("posts", written);
    expect(await proveOwnContent()).toEqual([]);
    signIn(alice);
    expect((await proveOwnContent()).map((s) => s.item.id)).toEqual([written.id]);
    expect(await stand(await get("posts", written.id) as object)).toBe("proven");
    expect(await proveOwnContent()).toEqual([]);
  });

  it("are signed from the notes an earlier release left", async () => {
    const comment: Comment = { id: crypto.randomUUID(), postId: "p", author: alice.id, text: "hi", createdAt: "2026-12-25T20:00:00Z" };
    await put("comments", comment);
    await put("meta", { k: "author-proof:unsigned", v: [{ kind: "comment", id: comment.id }] });
    await as(alice, proveOwnContent);
    expect((await get<Comment>("comments", comment.id))?.authorProof).toBeDefined();
    expect(await get("meta", "author-proof:unsigned")).toBeUndefined();
  });

  it("are all signed, as they stand, when one changes meanwhile", async () => {
    signIn(alice, false);
    const written: Post[] = [];
    for (const p of [post(), post(), post()]) { written.push(await signAuthored("post", p)); await put("posts", p); }
    // Notes are read back in key order, so the last of them is signed last.
    written.sort((a, b) => (a.id < b.id ? -1 : 1));
    signIn(alice);
    const last = written[2];
    const liked = { ...last, reactions: [{ userId: bob.id, emoji: "🔥", createdAt: "2026-12-21T00:00:00Z" }] };
    // Lands as the first is being signed: the sweep has read its list and not yet reached this post.
    const sign = crypto.subtle.sign.bind(crypto.subtle);
    let landed = false;
    const spy = vi.spyOn(crypto.subtle, "sign").mockImplementation(async (algorithm, key, data) => {
      if (!landed && new TextDecoder().decode(data).includes(written[0].id)) { landed = true; await put("posts", liked); }
      return sign(algorithm, key, data);
    });
    try { expect(await proveOwnContent()).toHaveLength(3); } finally { spy.mockRestore(); }
    expect(landed).toBe(true);
    for (const p of written) expect(await stand(await get("posts", p.id) as object)).toBe("proven");
    expect(await get("posts", last.id)).toMatchObject({ reactions: liked.reactions });
  });
});

describe("the mesh", () => {
  it("neither stores nor passes on a forged post, and keeps the real one", async () => {
    const mesh = new StandaloneSwarmMesh();
    const push = (data: object, id = (data as Post).id) => (mesh as unknown as { handlePush(from: string, msg: object): void })
      .handlePush("peer-x", { items: [{ id, type: "post", data, author: alice.id, timestamp: Date.now(), hash: crypto.randomUUID() }] });
    const real = await as(alice, () => signAuthored("post", post()));
    push(real);
    await vi.waitFor(async () => expect(await get("posts", real.id)).toMatchObject({ content: "hello" }));
    push({ ...real, content: "forged" });
    const other = { ...(await as(alice, () => signAuthored("post", post()))), content: "forged" };
    push(other);
    await vi.waitFor(() => {
      const held = mesh.getContent();
      expect(held.map((i) => i.id)).toEqual([real.id]);
      expect(held[0].data).toMatchObject({ content: "hello" });
    });
    expect(await get("posts", other.id)).toBeUndefined();
    push(other, "another-id");
    expect(mesh.getContent().map((i) => i.id)).toEqual([real.id]);
  });
});

describe("Credits transfers", () => {
  const transfer = (): CreditTransaction => ({
    id: crypto.randomUUID(), fromUserId: alice.id, toUserId: bob.id, amount: 5, type: "tip", createdAt: "2026-12-20T00:00:00Z", meta: { description: "thanks" },
  });

  it("stand on their sender's signature", async () => {
    const signed = wire(await as(alice, () => signCreditTransfer(transfer())));
    expect(await creditTransferStanding(signed, AFTER)).toBe("signed");
    for (const change of [{ amount: 500 }, { toUserId: "x" }, { fromUserId: bob.id }, { id: "again" }, { meta: {} }]) {
      expect(await creditTransferStanding({ ...signed, ...change }, BEFORE)).toBe("refused");
    }
  });

  it("are taken unsigned only until the change", async () => {
    const unsigned = await as(bob, () => signCreditTransfer(transfer()));
    expect(unsigned.proof).toBeUndefined();
    expect(await creditTransferStanding(unsigned, BEFORE)).toBe("unsigned");
    expect(await creditTransferStanding(unsigned, AFTER)).toBe("refused");
  });

  it('calls a copy later only when it brings something, never both ways', () => {
    const at = (updatedAt: string, signedAt = '2026-01-01T00:00:00Z') => ({ id: 'p', owner: 'o', meta: { updatedAt }, authorProof: { signedAt } });
    const [older, newer] = [at('2026-01-02T00:00:00Z'), at('2026-01-03T00:00:00Z')];
    expect(isLaterCopy('project', older, null)).toBe(true);
    expect(isLaterCopy('project', newer, older)).toBe(true);
    expect(isLaterCopy('project', older, newer)).toBe(false);
    expect(isLaterCopy('project', older, older)).toBe(false);
    expect(isLaterCopy('project', at('2026-01-02T00:00:00Z', '2026-01-05T00:00:00Z'), older)).toBe(true);
  });
});
