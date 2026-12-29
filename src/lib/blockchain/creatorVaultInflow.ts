// Creator Vault inflow gate — decides, once connected, whether an incoming
// buy/tip asset can be accepted, must be held unapplied, or must be refunded.
// Pure decisions only: settlement still goes through creatorVaultCustody.ts.
import { CREDIT_TO_SWARM_RATIO } from "./types";

export type VaultInflowAsset =
  | { kind: "swarm" }
  | { kind: "credits" };

export interface VaultInflowState {
  /** Game credits held but not yet wrapped (below 100). */
  stagedCredits: number;
}

export type VaultInflowDecision =
  | { action: "accept"; liquidSwarm: number; next: VaultInflowState }
  | { action: "hold"; liquidSwarm: number; next: VaultInflowState; reason: string }
  | { action: "refund"; reason: string };

export function evaluateVaultInflow(
  state: VaultInflowState,
  asset: VaultInflowAsset,
  amount: number,
): VaultInflowDecision {
  if (!Number.isFinite(amount) || amount <= 0) return { action: "refund", reason: "Amount must be above zero" };

  if (asset.kind === "swarm") return { action: "accept", liquidSwarm: amount, next: state };

  // Game credits: every full 100 wraps into 1 SWARM of liquid value; remainder is held.
  const total = state.stagedCredits + amount;
  const wraps = Math.floor(total / CREDIT_TO_SWARM_RATIO);
  const remainder = total - wraps * CREDIT_TO_SWARM_RATIO;
  const next = { stagedCredits: remainder };
  if (wraps === 0) {
    return { action: "hold", liquidSwarm: 0, next, reason: `${remainder} / ${CREDIT_TO_SWARM_RATIO} credits held until they can wrap` };
  }
  return { action: "accept", liquidSwarm: wraps, next };
}
