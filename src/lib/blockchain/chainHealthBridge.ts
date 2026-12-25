/**
 * Chain Health Bridge
 * ───────────────────
 * The single seam between the SWARM blockchain and the UQRC field.
 *
 * Responsibilities:
 *   1. Pin a *smoothed* representation of the local chain tip on the reward
 *      axis (μ=2). The pin is moved as a low-pass filter over recent block
 *      hashes so transient reorgs do not whip the lattice. Stiffness 0.85
 *      matches existing pin contracts.
 *   2. Resolve forks: most proof of work after the split, then the lowest tip
 *      hash. The field used to decide this, but every device has its own field,
 *      so two devices could each prefer a different chain. The field now only
 *      feels the outcome.
 *   3. Emit derived scalars (tipPinAge, lastReorg, smoothedTipBias) for the
 *      observable surfaces. Raw u(t) never leaves the engine.
 *
 * Per docs/PROJECT_SOURCE_OF_TRUTH.md §3, the chain rides axis 2 (reward) —
 * the long-memory of rewarded events.
 */

import type { SwarmBlock } from './types';
import { getSharedFieldEngine } from '../uqrc/fieldEngine';
import { forkPoint } from './chainCatchup';

const TIP_PIN_TARGET = 1.0;
const TIP_PIN_SMOOTHING = 0.25;       // EWMA factor for the smoothed tip site
const REWARD_AXIS = 2;
const TIP_PIN_TEXT_PREFIX = 'chain.tip:';

export interface ChainBridgeStatus {
  smoothedTipSite: number | null;
  pinnedHash: string | null;
  pinnedAt: number | null;
  pinAgeMs: number;
  lastReorg: {
    at: number;
    fromHash: string;
    toHash: string;
    depth: number;
    deltaQ: number;
  } | null;
  acceptedBlocks: number;
  rejectedForks: number;
  acceptedForks: number;
}

let smoothedTipSite: number | null = null;
let pinnedHash: string | null = null;
let pinnedAt: number | null = null;
let acceptedBlocks = 0;
let rejectedForks = 0;
let acceptedForks = 0;
let lastReorg: ChainBridgeStatus['lastReorg'] = null;

const listeners = new Set<(s: ChainBridgeStatus) => void>();

function notify(): void {
  if (listeners.size === 0) return;
  const status = getChainBridgeStatus();
  for (const fn of listeners) {
    try { fn(status); } catch { /* ignore */ }
  }
}

export function subscribeChainBridge(fn: (s: ChainBridgeStatus) => void): () => void {
  listeners.add(fn);
  try { fn(getChainBridgeStatus()); } catch { /* ignore */ }
  return () => { listeners.delete(fn); };
}

export function getChainBridgeStatus(): ChainBridgeStatus {
  return {
    smoothedTipSite,
    pinnedHash,
    pinnedAt,
    pinAgeMs: pinnedAt === null ? 0 : Date.now() - pinnedAt,
    lastReorg,
    acceptedBlocks,
    rejectedForks,
    acceptedForks,
  };
}

/**
 * Hash → lattice-site projection. Stable, deterministic, no crypto needed —
 * the field engine's textSites() already covers identity hashing; here we
 * want a single integer in [0, L) per block hash for the smoothed-tip pin.
 */
function hashToSite(hash: string, L: number): number {
  let h = 2166136261;
  for (let i = 0; i < hash.length; i++) {
    h ^= hash.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % L);
}

/** Move the pinned site toward the new block's site via EWMA smoothing. */
function updateSmoothedTip(block: SwarmBlock): void {
  const engine = getSharedFieldEngine();
  const L = engine.getLatticeLength();
  const targetSite = hashToSite(block.hash, L);

  if (smoothedTipSite === null) {
    smoothedTipSite = targetSite;
  } else {
    // EWMA on the ring — take the shortest arc, then step.
    let delta = targetSite - smoothedTipSite;
    if (delta > L / 2) delta -= L;
    if (delta < -L / 2) delta += L;
    const next = smoothedTipSite + TIP_PIN_SMOOTHING * delta;
    smoothedTipSite = ((Math.round(next) % L) + L) % L;
  }

  // Unpin the previous symbolic tip text, pin the new one at the smoothed site.
  if (pinnedHash) {
    engine.unpin(`${TIP_PIN_TEXT_PREFIX}${pinnedHash}`, REWARD_AXIS);
  }
  // Pin directly at the smoothed site (bypasses re-hashing the new hash).
  engine.pinSite(smoothedTipSite, TIP_PIN_TARGET, REWARD_AXIS);
  pinnedHash = block.hash;
  pinnedAt = Date.now();
}

/**
 * Inject a positive reward bump for an accepted block. Amplitude scales with
 * transaction count so empty blocks don't dominate the lattice.
 */
function injectAcceptedBlock(block: SwarmBlock): void {
  const engine = getSharedFieldEngine();
  const txWeight = Math.min(1, block.transactions.length / 16);
  engine.inject(`block:${block.index}`, {
    reward: 0.4 + 0.6 * txWeight,
    trust: 0.6,
    amplitude: 0.2 + 0.2 * txWeight,
    axis: REWARD_AXIS,
  });
}

/** Inject a negative bump when a fork is rejected — raises curvature briefly. */
function injectRejectedFork(): void {
  const engine = getSharedFieldEngine();
  engine.inject('chain:fork-reject', {
    reward: -0.3,
    trust: 0.2,
    amplitude: 0.15,
    axis: REWARD_AXIS,
  });
}

/**
 * Public — call after a block is appended locally (mined OR adopted).
 */
export function recordBlockAccepted(block: SwarmBlock): void {
  acceptedBlocks += 1;
  injectAcceptedBlock(block);
  updateSmoothedTip(block);
  notify();
}

/** Proof of work in a run of blocks: expected hashes tried, sixteen times more per difficulty step. */
function workOf(blocks: SwarmBlock[]): bigint {
  let work = 0n;
  for (const { difficulty } of blocks) {
    if (Number.isInteger(difficulty) && difficulty >= 0 && difficulty <= 64) work += 16n ** BigInt(difficulty);
  }
  return work;
}

/**
 * Public — choose between two chains that share a common ancestor. The caller
 * has already validated both. Returns 'keep' or 'replace' (the caller then
 * persists the new chain and moves the pin).
 *
 * The chain with more proof of work after the split wins; with equal work, the
 * one with the lower tip hash. Only the blocks decide, so every device holding
 * the same two chains makes the same choice. How deep a reorg may go is bounded
 * by the checkpoints, not here.
 */
export function resolveFork(
  localChain: SwarmBlock[],
  candidate: SwarmBlock[],
): 'keep' | 'replace' {
  if (candidate.length === 0 || localChain.length === 0) return 'keep';
  const localTip = localChain[localChain.length - 1];
  const candTip = candidate[candidate.length - 1];
  if (localTip.hash === candTip.hash) return 'keep';

  const point = forkPoint(localChain, candidate);
  const localWork = workOf(localChain.slice(point));
  const candWork = workOf(candidate.slice(point));
  if (candWork < localWork || (candWork === localWork && candTip.hash > localTip.hash)) {
    rejectedForks += 1;
    injectRejectedFork();
    notify();
    return 'keep';
  }

  acceptedForks += 1;
  lastReorg = {
    at: Date.now(),
    fromHash: localTip.hash,
    toHash: candTip.hash,
    depth: localChain.length - point,
    deltaQ: 0,
  };
  notify();
  return 'replace';
}

/** Public — call once at boot to pin the current tip. */
export function bootstrapChainBridge(tip: SwarmBlock | null): void {
  if (!tip) return;
  updateSmoothedTip(tip);
  notify();
}

/** Test helper. */
export function __resetChainBridgeForTests(): void {
  smoothedTipSite = null;
  pinnedHash = null;
  pinnedAt = null;
  acceptedBlocks = 0;
  rejectedForks = 0;
  acceptedForks = 0;
  lastReorg = null;
}
