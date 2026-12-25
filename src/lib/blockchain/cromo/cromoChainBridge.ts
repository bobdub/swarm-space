/**
 * Hooks the Cromo braider to real chains, read-only.
 *
 * Two chains are compared from the last block they agree on. What each added
 * after it becomes a strand: its anchors are the producers of the first
 * STRAND_WINDOW of those blocks, and an anchor counts as a locked wallet only when one of its
 * blocks carries a producer signature that verifies against a key naming that
 * producer. When a peer sends its chain, it is braided with ours and the result
 * is kept on this device for diagnostics. Nothing here changes blocks, balances,
 * custody or fork choice.
 */
import { computeUserId } from "@/lib/crypto";
import { verifyProducerSignature } from "../blockHeader";
import type { SwarmBlock } from "../types";
import { deriveStrandId, weaveStrandBraid, type BraidedCromo, type CromoAnchor, type CromoStrand } from "./cromoBraider.standalone";
import { readStoredPeerBraids, writeStoredPeerBraids } from "./cromoBraidStore";

/** Most blocks read per strand, because a peer's chain is not validated yet. */
export const STRAND_WINDOW = 32;
export const MAX_KEPT_BRAIDS = 32;
export const CROMO_EVENT = "cromo-braided";
export type PeerBraid = import("./cromoBraidStore").PeerBraid;

/** Position of the last block both chains hold, or -1 when they share none. */
export function lastAgreedIndex(a: SwarmBlock[], b: SwarmBlock[]): number {
  let i = Math.min(a.length, b.length) - 1;
  while (i >= 0 && a[i].hash !== b[i].hash) i -= 1;
  return i;
}

/** The strand a chain forms from position `start` on. It has no anchors when nothing was added there. */
export async function strandFromChain(chain: SwarmBlock[], start = 0): Promise<CromoStrand | null> {
  if (!chain.length) return null;
  const head = chain[chain.length - 1];
  const anchors = new Map<string, CromoAnchor>();
  for (const block of chain.slice(start, start + STRAND_WINDOW)) {
    const p = block.producer;
    if (!p || typeof p.publicKey !== "string" || typeof p.userId !== "string") continue;
    const prior = anchors.get(p.publicKey);
    let locked = prior?.isLockedAuthority ?? false;
    if (!locked && typeof block.producerSignature === "string") {
      const named = await computeUserId(p.publicKey).catch(() => null);
      locked = named === p.userId
        && await verifyProducerSignature(p.publicKey, block.producerSignature, block.hash).catch(() => false);
    }
    anchors.set(p.publicKey, {
      publicKey: p.publicKey,
      isLockedAuthority: locked,
      lastActiveBlockHeight: Math.max(prior?.lastActiveBlockHeight ?? 0, block.index),
    });
  }
  const list = [...anchors.values()];
  const strandId = await deriveStrandId(list.map((a) => a.publicKey).concat(head.hash), chain[0].hash);
  return { strandId, headHash: head.hash, blockCount: Math.max(0, chain.length - start), anchors: list };
}

const kept = new Map<string, PeerBraid>(
  // Map eviction removes its first entry, so restore oldest → newest.
  readStoredPeerBraids(MAX_KEPT_BRAIDS).reverse().map((entry) => [entry.peerId, entry]),
);

function persist(): void {
  writeStoredPeerBraids(getPeerBraids(), MAX_KEPT_BRAIDS);
}

export function getPeerBraids(): PeerBraid[] {
  return [...kept.values()].sort((a, b) => b.braid.createdAt - a.braid.createdAt);
}

export function clearPeerBraids(): void {
  kept.clear();
  persist();
}

function forgetPeerBraid(peerId: string): void {
  if (!kept.delete(peerId)) return;
  persist();
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CROMO_EVENT, { detail: { peerId, braid: null } }));
}

/**
 * Braids what a peer's chain and ours each added after the last block they
 * agree on. Returns null when they are the same chain or share no block.
 */
export async function braidWithPeer(local: SwarmBlock[], peer: SwarmBlock[], peerId: string): Promise<BraidedCromo | null> {
  const agreed = lastAgreedIndex(local, peer);
  if (agreed < 0) {
    forgetPeerBraid(peerId);
    return null;
  }
  const [a, b] = await Promise.all([strandFromChain(local, agreed + 1), strandFromChain(peer, agreed + 1)]);
  if (!a || !b || a.strandId === b.strandId) {
    forgetPeerBraid(peerId);
    return null;
  }
  const braid = await weaveStrandBraid(a, b);
  const existing = kept.get(peerId);
  if (existing?.braid.cromoId === braid.cromoId) return existing.braid;
  kept.delete(peerId);
  kept.set(peerId, { peerId, braid });
  while (kept.size > MAX_KEPT_BRAIDS) kept.delete(kept.keys().next().value as string);
  persist();
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CROMO_EVENT, { detail: { peerId, braid } }));
  return braid;
}
