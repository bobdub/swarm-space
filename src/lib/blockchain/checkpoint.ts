/**
 * A block of the shared SWARM chain written into the app. A chain that shows a
 * different block at this height is not the shared history, however long it is,
 * and nothing at or below the height can be replaced.
 *
 * Read on 2026-12-25 from a synced device, 100 blocks below its tip. To move it
 * forward, use a block at least that deep, and never one a rival chain could
 * still replace. Other chains (previews, local servers) have no checkpoint.
 */
import { IS_SWARM } from "@/lib/blockchain/network";
import type { SwarmBlock } from "./types";

export interface ChainCheckpoint {
  height: number;
  hash: string;
}

export const SWARM_CHECKPOINT: ChainCheckpoint = {
  height: 8758,
  hash: "0000ae6adfbbf3438f9aa490199803095ad298158a114ca260b38ca68dad3710",
};

/** The checkpoint of the chain this app runs on, or null when it has none. */
export const NETWORK_CHECKPOINT: ChainCheckpoint | null = IS_SWARM ? SWARM_CHECKPOINT : null;

export function holdsCheckpoint(chain: readonly Pick<SwarmBlock, "hash">[], checkpoint: ChainCheckpoint | null): boolean {
  return !checkpoint || chain[checkpoint.height]?.hash === checkpoint.hash;
}

/** Long enough to reach the checkpoint, but with another block in its place. */
export function contradictsCheckpoint(chain: readonly Pick<SwarmBlock, "hash">[], checkpoint: ChainCheckpoint | null): boolean {
  return !!checkpoint && chain.length > checkpoint.height && !holdsCheckpoint(chain, checkpoint);
}
