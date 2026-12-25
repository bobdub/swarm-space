/**
 * Cromo block anchors and hollow-coin lineage.
 *
 * When this device holds a braid that is at least "mutated", the next block it
 * mines carries a `cromoAnchor` naming that braid. The anchor sits beside the
 * header, like the producer signature: it is not part of the block hash, so
 * peers without braids see an ordinary block and fork choice is unchanged.
 * Every device trusts an anchor only when it matches a braid it built itself.
 *
 * An accepted anchored block opens a Cromo epoch on this device; hollow coins
 * created afterwards carry that epoch as `lineage`. Lineage labels a coin; it
 * never moves custody, balances or supply.
 */
import { networkScoped } from "@/lib/blockchain/network";
import type { CromoHealth, BraidedCromo } from "./cromoBraider.standalone";
import { PHASE_DELTA_LIMIT } from "./cromoBraider.standalone";

export interface CromoBlockAnchor {
  cromoId: string;
  braidMerkleRoot: string;
  health: Exclude<CromoHealth, "unhealthy">;
  parentStrandIds: [string, string];
}

export interface CromoLineage {
  cromoId: string;
  epoch: number;
  health: Exclude<CromoHealth, "unhealthy">;
  generation: number;
  blockIndex: number;
}

export const CROMO_LINEAGE_KEY = networkScoped("swarm-cromo-lineage-v1");
export const CROMO_LINEAGE_EVENT = "cromo-lineage-updated";

/** Newest anchorable braid: healthy before mutated, unhealthy never, out-of-phase never. */
export function selectAnchorBraid(braids: BraidedCromo[]): BraidedCromo | null {
  const usable = braids.filter((b) => b.health !== "unhealthy" && b.phaseDelta <= PHASE_DELTA_LIMIT);
  usable.sort((a, b) => (a.health === b.health ? b.createdAt - a.createdAt : a.health === "healthy" ? -1 : 1));
  return usable[0] ?? null;
}

export function anchorFromBraid(braid: BraidedCromo | null): CromoBlockAnchor | null {
  if (!braid || braid.health === "unhealthy" || braid.phaseDelta > PHASE_DELTA_LIMIT) return null;
  return {
    cromoId: braid.cromoId,
    braidMerkleRoot: braid.braidMerkleRoot,
    health: braid.health,
    parentStrandIds: [braid.strands[0].strandId, braid.strands[1].strandId],
  };
}

/** The local braid an anchor names, or null when this device cannot confirm it. */
export function verifyCromoAnchor(anchor: unknown, braids: BraidedCromo[]): BraidedCromo | null {
  if (!anchor || typeof anchor !== "object") return null;
  const a = anchor as Partial<CromoBlockAnchor>;
  const braid = braids.find((b) => b.cromoId === a.cromoId);
  if (!braid || braid.health === "unhealthy" || braid.phaseDelta > PHASE_DELTA_LIMIT) return null;
  if (braid.braidMerkleRoot !== a.braidMerkleRoot || braid.health !== a.health) return null;
  const ids = braid.strands.map((s) => s.strandId).sort().join("|");
  if (!Array.isArray(a.parentStrandIds) || [...a.parentStrandIds].sort().join("|") !== ids) return null;
  return braid;
}

/** Pure epoch step: same braid keeps its generation; a new braid advances it. */
export function advanceLineage(prev: CromoLineage | null, braid: BraidedCromo, blockIndex: number): CromoLineage {
  const health = braid.health === "healthy" ? "healthy" : "mutated";
  if (prev && blockIndex <= prev.blockIndex) return prev;
  return {
    cromoId: braid.cromoId,
    epoch: (prev?.epoch ?? 0) + 1,
    health,
    generation: prev && prev.cromoId === braid.cromoId ? prev.generation : (prev?.generation ?? 0) + 1,
    blockIndex,
  };
}

export function readCromoLineage(): CromoLineage | null {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CROMO_LINEAGE_KEY) : null;
    if (!raw) return null;
    const v = JSON.parse(raw) as CromoLineage;
    return /^[a-f0-9]{64}$/.test(v.cromoId) && Number.isSafeInteger(v.epoch) && Number.isSafeInteger(v.generation)
      && (v.health === "healthy" || v.health === "mutated") ? v : null;
  } catch {
    return null;
  }
}

function writeCromoLineage(lineage: CromoLineage): void {
  try { localStorage.setItem(CROMO_LINEAGE_KEY, JSON.stringify(lineage)); } catch { /* optional */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CROMO_LINEAGE_EVENT));
}

/** Called for each accepted block; opens a Cromo epoch only for anchors this device confirms. */
export function recordCromoBlock(block: { index: number; cromoAnchor?: unknown }, braids: BraidedCromo[]): CromoLineage | null {
  if (!block.cromoAnchor) return null;
  const braid = verifyCromoAnchor(block.cromoAnchor, braids);
  if (!braid) return null;
  const next = advanceLineage(readCromoLineage(), braid, block.index);
  writeCromoLineage(next);
  return next;
}
