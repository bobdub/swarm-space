import { beforeEach, describe, expect, it } from "vitest";
import { computeUserId } from "@/lib/crypto";
import {
  decideIncomingPrivateProject,
  privateProjectProofPayload,
  toBase64,
  verifyPrivateProjectProof,
} from "../privateProjectSync";
import {
  clearGuestRevoked,
  noteGuestRevoked,
  noteProjectDeleted,
  noteProjectLeft,
  noteProjectJoined,
  projectJoinedAt,
  projectLeftAt,
  revokedFrom,
  projectsDeleted,
  projectsLeft,
  projectsRevokedFor,
  PRIVATE_PROJECT_NOTE_TTL_MS,
} from "../privateProjectLedger";

const project = (members: string[], updatedAt = "2026-12-06T00:00:00.000Z") => ({
  id: "p1",
  owner: "owner",
  members: ["owner", ...members],
  settings: { visibility: "private" },
  meta: { createdAt: "2026-12-01T00:00:00.000Z", updatedAt },
});

describe("private project proof", () => {
  async function identity() {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const publicKey = toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)));
    return { pair, publicKey, userId: await computeUserId(publicKey) };
  }
  const sign = async (key: CryptoKey, payload: Uint8Array) =>
    toBase64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, payload as BufferSource)));

  it("accepts a signature from the key behind the claimed user id", async () => {
    const me = await identity();
    const payload = privateProjectProofPayload("challenger", "prover", "ab".repeat(16));
    const signature = await sign(me.pair.privateKey, payload);
    expect(await verifyPrivateProjectProof({ claimedUserId: me.userId, publicKey: me.publicKey, signature, payload })).toBe(true);
  });

  it("refuses a peer claiming someone else's user id", async () => {
    const me = await identity();
    const payload = privateProjectProofPayload("challenger", "prover", "ab".repeat(16));
    const signature = await sign(me.pair.privateKey, payload);
    expect(await verifyPrivateProjectProof({ claimedUserId: "owner", publicKey: me.publicKey, signature, payload })).toBe(false);
  });

  it("refuses a proof replayed for another nonce or connection", async () => {
    const me = await identity();
    const signature = await sign(me.pair.privateKey, privateProjectProofPayload("challenger", "prover", "ab".repeat(16)));
    const other = privateProjectProofPayload("someone-else", "prover", "ab".repeat(16));
    expect(await verifyPrivateProjectProof({ claimedUserId: me.userId, publicKey: me.publicKey, signature, payload: other })).toBe(false);
  });
});

describe("decideIncomingPrivateProject", () => {
  it("lets the owner invite and remove guests", () => {
    expect(decideIncomingPrivateProject({ incoming: project(["guest"]), existing: null, senderId: "owner", selfId: "guest", leftAt: null }))
      .toEqual({ action: "write", redistribute: false, clearLeft: false });
    expect(decideIncomingPrivateProject({ incoming: project([]), existing: project(["guest"]), senderId: "owner", selfId: "guest", leftAt: null }))
      .toEqual({ action: "delete" });
  });

  it("lets a guest take only themselves out, and the owner passes it on", () => {
    expect(decideIncomingPrivateProject({ incoming: project(["b"]), existing: project(["a", "b"]), senderId: "a", selfId: "owner", leftAt: null }))
      .toEqual({ action: "write", redistribute: true, clearLeft: false });
    expect(decideIncomingPrivateProject({ incoming: project(["a"]), existing: project(["a", "b"]), senderId: "a", selfId: "owner", leftAt: null }).action)
      .toBe("ignore");
    expect(decideIncomingPrivateProject({ incoming: project(["a", "b", "c"]), existing: project(["a", "b"]), senderId: "a", selfId: "owner", leftAt: null }).action)
      .toBe("ignore");
  });

  it("refuses a different owner and non-members", () => {
    expect(decideIncomingPrivateProject({ incoming: { ...project(["guest"]), owner: "guest" }, existing: project(["guest"]), senderId: "guest", selfId: "x", leftAt: null }).action)
      .toBe("ignore");
    expect(decideIncomingPrivateProject({ incoming: project(["guest"]), existing: null, senderId: "stranger", selfId: "guest", leftAt: null }).action)
      .toBe("ignore");
  });

  it("follows this member's own other devices, but never brings back what they deleted", () => {
    const own = { existing: project(["a"]), senderId: "owner", selfId: "owner", leftAt: null };
    expect(decideIncomingPrivateProject({ ...own, incoming: project([]) }).action).toBe("write");
    expect(decideIncomingPrivateProject({ ...own, incoming: project(["a"]), existing: null }).action).toBe("write");
    expect(decideIncomingPrivateProject({ ...own, incoming: project(["a"]), existing: null, deleted: true }).action).toBe("ignore");
    // A guest's other device: the newer leave is followed, an older copy is not a way back in.
    const guest = { senderId: "a", selfId: "a", leftAt: null };
    expect(decideIncomingPrivateProject({ ...guest, incoming: project(["b"], "2026-12-07T00:00:00.000Z"), existing: project(["a", "b"]) }).action).toBe("write");
    expect(decideIncomingPrivateProject({ ...guest, incoming: project(["b"]), existing: project(["a", "b"], "2026-12-07T00:00:00.000Z") }).action).toBe("ignore");
    expect(decideIncomingPrivateProject({ ...guest, incoming: project(["a"]), existing: project([]), leftAt: 5 }).action).toBe("ignore");
    // A new device keeps the copy without them once it knows they left.
    expect(decideIncomingPrivateProject({ ...guest, incoming: project(["b"]), existing: null, leftAt: 5 }).action).toBe("write");
    expect(decideIncomingPrivateProject({ ...guest, incoming: project(["b"]), existing: null }).action).toBe("ignore");
    // Unless the owner let them back in there since.
    expect(decideIncomingPrivateProject({ ...guest, incoming: project(["a"]), existing: project([]), leftAt: 5, joinedAt: 4 }).action).toBe("ignore");
    expect(decideIncomingPrivateProject({ ...guest, incoming: project(["a"]), existing: project([]), leftAt: 5, joinedAt: 6 }))
      .toEqual({ action: "write", redistribute: false, clearLeft: true });
  });

  it("does not let a stale owner copy re-add a guest who left, but a fresh invite does", () => {
    const leftAt = Date.parse("2026-12-06T01:00:00.000Z");
    expect(decideIncomingPrivateProject({ incoming: project(["guest"]), existing: project([]), senderId: "owner", selfId: "guest", leftAt }).action)
      .toBe("ignore");
    expect(decideIncomingPrivateProject({ incoming: project(["guest"], "2026-12-06T02:00:00.000Z"), existing: project([]), senderId: "owner", selfId: "guest", leftAt }))
      .toEqual({ action: "write", redistribute: false, clearLeft: true });
  });
});

describe("privateProjectLedger", () => {
  beforeEach(() => localStorage.clear());

  it("remembers removals and leaves until cleared or 30 days pass", () => {
    const now = Date.now();
    noteGuestRevoked("owner", "p1", "guest", now);
    expect(projectsRevokedFor("owner", "guest", now)).toEqual(["p1"]);
    clearGuestRevoked("owner", "p1", "guest", now);
    expect(projectsRevokedFor("owner", "guest", now)).toEqual([]);

    noteGuestRevoked("owner", "p1", "guest", now);
    noteGuestRevoked("owner", "p1", "guest", now - 5);
    expect(revokedFrom("owner", "p1")).toEqual({ guest: now });

    noteProjectJoined("guest", "p2", now);
    noteProjectJoined("guest", "p2", now - 5);
    expect(projectJoinedAt("guest", "p2")).toBe(now);

    noteProjectDeleted("owner", "p1", now);
    expect(projectsDeleted("owner", now + PRIVATE_PROJECT_NOTE_TTL_MS * 2)).toEqual(["p1"]);

    noteProjectLeft("guest", "p1", now);
    expect(projectLeftAt("guest", "p1", now)).toBe(now);
    expect(projectsLeft("guest", now + PRIVATE_PROJECT_NOTE_TTL_MS + 1)).toEqual([]);
  });
});
