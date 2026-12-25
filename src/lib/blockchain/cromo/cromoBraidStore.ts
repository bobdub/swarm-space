/**
 * Bounded, local-only persistence for Cromo diagnostic braids.
 *
 * Only braids formed locally from exchanged chain blocks are written here.
 * Peer-supplied health flags are never accepted as proof of a locked wallet.
 */
import { networkScoped } from "@/lib/blockchain/network";
import {
  PHASE_DELTA_LIMIT,
  computePhaseDelta,
  healthForLockedCount,
  resolveSpends,
  type BraidedCromo,
  type CromoAnchor,
  type CromoStrand,
  type QuarantinedSpend,
  type StrandSpend,
} from './cromoBraider.standalone';

export const CROMO_BRAID_STORE_KEY = networkScoped('swarm-cromo-braids-v1');
export const MAX_STORED_BRAIDS = 32;
const MAX_ANCHORS = 64;
const MAX_SPENDS = 128;

export interface PeerBraid {
  peerId: string;
  braid: BraidedCromo;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown, max = 512): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function isHeight(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isAnchor(value: unknown): value is CromoAnchor {
  if (!isRecord(value)) return false;
  return isText(value.publicKey, 512)
    && typeof value.isLockedAuthority === 'boolean'
    && isHeight(value.lastActiveBlockHeight);
}

function isSpend(value: unknown): value is StrandSpend {
  if (!isRecord(value)) return false;
  return isText(value.coinId, 256)
    && Number.isFinite(value.timestamp)
    && isText(value.signature, 1024);
}

function isStrand(value: unknown): value is CromoStrand {
  if (!isRecord(value)) return false;
  return isText(value.strandId, 128)
    && isText(value.headHash, 256)
    && isHeight(value.blockCount)
    && Array.isArray(value.anchors)
    && value.anchors.length <= MAX_ANCHORS
    && value.anchors.every(isAnchor)
    && (value.spends === undefined || (Array.isArray(value.spends)
      && value.spends.length <= MAX_SPENDS
      && value.spends.every(isSpend)));
}

function isQuarantined(value: unknown, strands: [CromoStrand, CromoStrand]): value is QuarantinedSpend {
  return isSpend(value)
    && isRecord(value)
    && typeof value.strandId === 'string'
    && strands.some((strand) => strand.strandId === value.strandId);
}

/** Structural and deterministic checks for data restored from this device. */
export function isStoredBraid(value: unknown, now = Date.now()): value is BraidedCromo {
  if (!isRecord(value) || !Array.isArray(value.strands) || value.strands.length !== 2) return false;
  const strands = value.strands as unknown[];
  if (!isStrand(strands[0]) || !isStrand(strands[1])) return false;
  const pair: [CromoStrand, CromoStrand] = [strands[0], strands[1]];
  if (pair[0].strandId === pair[1].strandId) return false;
  if (!/^[a-f0-9]{64}$/.test(String(value.cromoId ?? ''))
    || !/^[a-f0-9]{64}$/.test(String(value.braidMerkleRoot ?? ''))) return false;
  if (!Number.isFinite(value.createdAt) || (value.createdAt as number) <= 0
    || (value.createdAt as number) > now + 5 * 60_000) return false;

  const lockedKeys = new Set(pair.flatMap((strand) => strand.anchors
    .filter((anchor) => anchor.isLockedAuthority)
    .map((anchor) => anchor.publicKey)));
  if (value.lockedWalletCount !== lockedKeys.size || value.health !== healthForLockedCount(lockedKeys.size)) return false;
  if (typeof value.phaseDelta !== 'number'
    || Math.abs(value.phaseDelta - computePhaseDelta(pair[0], pair[1])) > 1e-12) return false;
  if (value.isFinalized !== (value.health === 'healthy' && value.phaseDelta <= PHASE_DELTA_LIMIT)) return false;
  if (!Array.isArray(value.quarantined) || value.quarantined.length > MAX_SPENDS * 2
    || !value.quarantined.every((spend) => isQuarantined(spend, pair))) return false;
  return JSON.stringify(value.quarantined) === JSON.stringify(resolveSpends(pair[0], pair[1]));
}

function sanitize(value: unknown, limit: number, now: number): PeerBraid[] {
  if (!Array.isArray(value) || limit <= 0) return [];
  const sorted = value.filter((entry): entry is PeerBraid => {
    if (!isRecord(entry) || !isText(entry.peerId, 256) || !isStoredBraid(entry.braid, now)) return false;
    return true;
  }).sort((a, b) => b.braid.createdAt - a.braid.createdAt);
  const seen = new Set<string>();
  const result: PeerBraid[] = [];
  for (const entry of sorted) {
    if (seen.has(entry.peerId)) continue;
    seen.add(entry.peerId);
    result.push(entry);
    if (result.length >= Math.max(0, limit)) break;
  }
  return result;
}

export function readStoredPeerBraids(limit = MAX_STORED_BRAIDS, now = Date.now()): PeerBraid[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CROMO_BRAID_STORE_KEY);
    return raw ? sanitize(JSON.parse(raw), limit, now) : [];
  } catch {
    return [];
  }
}

export function writeStoredPeerBraids(entries: PeerBraid[], limit = MAX_STORED_BRAIDS): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CROMO_BRAID_STORE_KEY, JSON.stringify(sanitize(entries, limit, Date.now())));
  } catch {
    // Storage is optional; an in-memory diagnostic braid still works.
  }
}
