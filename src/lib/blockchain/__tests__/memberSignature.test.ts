import { describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ user: null as null | { id: string; publicKey: string }, privateKey: null as null | string }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: () => auth.user, getCachedPrivateKey: async () => auth.privateKey }));
import { signAsMember } from "../memberSignature";
import { verifyLedgerSignature } from "../wallets/tipSignature";
import { arrayBufferToBase64, computeUserId } from "@/lib/crypto";
import type { SwarmTransaction } from "../types";

const entry = (from: string): SwarmTransaction => ({
  id: "t", type: "nft_mint", from, to: from, amount: 0, timestamp: new Date().toISOString(),
  signature: "placeholder", publicKey: from, nonce: 1, fee: 0, chainId: "SWARM", meta: { postId: "p" },
});

describe("signAsMember", () => {
  it("signs a member's own entry, and leaves anything else plainly unsigned", async () => {
    const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey("spki", keys.publicKey));
    auth.user = { id: await computeUserId(publicKey), publicKey };

    auth.privateKey = null;
    expect((await signAsMember(entry(auth.user.id))).signature).toBe("");

    auth.privateKey = arrayBufferToBase64(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
    const signed = await signAsMember(entry(auth.user.id));
    expect(await verifyLedgerSignature(signed)).toBe(true);
    expect(await verifyLedgerSignature({ ...signed, meta: { postId: "other" } })).toBe(false);
    expect((await signAsMember(entry("someone-else"))).signature).toBe("");
  });
});
