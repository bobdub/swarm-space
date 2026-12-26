/**
 * Mining summary: how the mesh's cumulative MiningStats count as units of
 * work. Units are activity, not SWARM. The only SWARM mining pays is the block
 * reward on the shared chain (see useMinedSwarm and chain.getMinedRewards), so
 * never turn these counters into a SWARM amount.
 */
import type { MiningStats } from "@/lib/p2p/swarmMesh.standalone";

/** Hollow (no content proof) confirmed blocks count as half a work unit. */
export const HOLLOW_BLOCK_WEIGHT = 0.5;
/** Heartbeats + acks are counted in units of this many messages. */
export const SERVICE_MESSAGES_PER_UNIT = 10;

type StatsLike = Partial<Pick<MiningStats,
  | "confirmedBlocks" | "hollowBlocks" | "confirmedHollowBlocks" | "blocksMinedTotal"
  | "blocksRelayed" | "peersDiscovered" | "heartbeatsSent" | "acksReceived"
>> | null | undefined;

function n(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Hollow blocks that were confirmed. Newer stats track this exactly; older
 * persisted stats only know how many *mined* blocks were hollow, so we take
 * the same share of the confirmed blocks.
 */
export function confirmedHollowBlocks(stats: StatsLike): number {
  const confirmed = n(stats?.confirmedBlocks);
  if (typeof stats?.confirmedHollowBlocks === "number") {
    return Math.min(confirmed, n(stats.confirmedHollowBlocks));
  }
  const mined = n(stats?.blocksMinedTotal);
  const hollow = n(stats?.hollowBlocks);
  if (mined <= 0) return Math.min(confirmed, hollow);
  return Math.min(confirmed, Math.round(confirmed * Math.min(1, hollow / mined)));
}

export function meshWorkUnits(stats: StatsLike): number {
  const hollow = confirmedHollowBlocks(stats);
  const full = n(stats?.confirmedBlocks) - hollow;
  return full + Math.floor(hollow * HOLLOW_BLOCK_WEIGHT) + n(stats?.blocksRelayed) + n(stats?.peersDiscovered);
}

export function serviceUnits(stats: StatsLike): number {
  return Math.floor((n(stats?.heartbeatsSent) + n(stats?.acksReceived)) / SERVICE_MESSAGES_PER_UNIT);
}
