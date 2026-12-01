/**
 * Cromo strand braider — standalone, read-only.
 *
 * Models strand-braiding chromosomal consensus beside the linear chain.
 * It never writes blocks, balances or custody: it only reads chain heads and
 * anchors and returns immutable braid artifacts for diagnostics and exchange.
 *
 * Health by locked wallets (anchors with a verified signing authority):
 *   0 → unhealthy, 1 → mutated, 2+ → healthy.
 */

export type CromoHealth = 'unhealthy' | 'mutated' | 'healthy';

export interface CromoAnchor {
  publicKey: string;
  /** True only when this wallet's signing key is verified and unlocked. */
  isLockedAuthority: boolean;
  lastActiveBlockHeight: number;
}

export interface StrandSpend {
  coinId: string;
  timestamp: number;
  signature: string;
}

export interface CromoStrand {
  strandId: string;
  headHash: string;
  blockCount: number;
  anchors: CromoAnchor[];
  /** Coin spends carried by this strand since the last braid (optional). */
  spends?: StrandSpend[];
}

export interface QuarantinedSpend extends StrandSpend {
  strandId: string;
}

export interface BraidedCromo {
  cromoId: string;
  createdAt: number;
  strands: [CromoStrand, CromoStrand];
  braidMerkleRoot: string;
  lockedWalletCount: number;
  health: CromoHealth;
  phaseDelta: number;
  quarantined: QuarantinedSpend[];
  isFinalized: boolean;
}

export const PHASE_DELTA_LIMIT = 0.3;

export function healthForLockedCount(count: number): CromoHealth {
  if (count >= 2) return 'healthy';
  if (count === 1) return 'mutated';
  return 'unhealthy';
}

/** Counts distinct locked wallets; the same key on both strands counts once. */
export function evaluateCromoHealth(anchors: CromoAnchor[]): { count: number; status: CromoHealth } {
  const locked = new Set(anchors.filter((a) => a.isLockedAuthority && a.publicKey).map((a) => a.publicKey));
  return { count: locked.size, status: healthForLockedCount(locked.size) };
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Strand id = hash of sorted anchor keys plus genesis hash. */
export async function deriveStrandId(anchorKeys: string[], genesisHash: string): Promise<string> {
  return sha256Hex([...new Set(anchorKeys)].sort().join('|') + '#' + genesisHash);
}

/** Relative imbalance of the two strands' progress, 0 (in phase) to 1. */
export function computePhaseDelta(a: CromoStrand, b: CromoStrand): number {
  const total = Math.max(0, a.blockCount) + Math.max(0, b.blockCount);
  if (total === 0) return 0;
  return Math.abs(a.blockCount - b.blockCount) / total;
}

/** Earliest spend per coin wins (then signature); later duplicates are quarantined. */
export function resolveSpends(a: CromoStrand, b: CromoStrand): QuarantinedSpend[] {
  const all: QuarantinedSpend[] = [
    ...(a.spends ?? []).map((s) => ({ ...s, strandId: a.strandId })),
    ...(b.spends ?? []).map((s) => ({ ...s, strandId: b.strandId })),
  ].sort((x, y) => x.timestamp - y.timestamp || (x.signature < y.signature ? -1 : x.signature > y.signature ? 1 : 0));
  const winners = new Set<string>();
  const quarantined: QuarantinedSpend[] = [];
  for (const s of all) {
    if (winners.has(s.coinId)) quarantined.push(s);
    else winners.add(s.coinId);
  }
  return quarantined;
}

/** Weaves two strands into a braid. Order of inputs does not change the result. */
export async function weaveStrandBraid(
  strandA: CromoStrand,
  strandB: CromoStrand,
  now: number = Date.now(),
): Promise<BraidedCromo> {
  if (strandA.strandId === strandB.strandId) throw new Error('A strand cannot braid with itself');
  const [a, b] = strandA.strandId < strandB.strandId ? [strandA, strandB] : [strandB, strandA];
  const phaseDelta = computePhaseDelta(a, b);
  const { count, status } = evaluateCromoHealth([...a.anchors, ...b.anchors]);
  const quarantined = resolveSpends(a, b);
  const leafA = await sha256Hex(a.headHash);
  const leafB = await sha256Hex(b.headHash);
  const leafC = await sha256Hex(`phase:${phaseDelta.toFixed(6)}`);
  const braidMerkleRoot = await sha256Hex((await sha256Hex(leafA + leafB)) + leafC);
  const cromoId = await sha256Hex(`${a.strandId}|${b.strandId}|${braidMerkleRoot}`);
  return {
    cromoId,
    createdAt: now,
    strands: [a, b],
    braidMerkleRoot,
    lockedWalletCount: count,
    health: status,
    phaseDelta,
    quarantined,
    isFinalized: status === 'healthy' && phaseDelta <= PHASE_DELTA_LIMIT,
  };
}

export type CrossoverResult =
  | { valid: true; mode: 'final' }
  | { valid: true; mode: 'speculative'; reason: string }
  | { valid: false; reason: string };

export function validateCrossover(cromo: BraidedCromo): CrossoverResult {
  if (cromo.health === 'unhealthy') return { valid: false, reason: 'No locked wallet anchors this braid' };
  if (cromo.health === 'mutated') return { valid: true, mode: 'speculative', reason: 'Only one locked wallet; held locally until paired' };
  if (cromo.phaseDelta > PHASE_DELTA_LIMIT) return { valid: true, mode: 'speculative', reason: 'Strands are out of phase' };
  return { valid: true, mode: 'final' };
}
