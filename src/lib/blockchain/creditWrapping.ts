// Credit wrapping system - lock credits into SWARM tokens via community pool
// Rate: 100 credits = 1 SWARM (pool-dependent)
// All wraps must pass mineHealth validation.
import { networkIso } from "@/lib/time/networkStamp";
import { get, put, getAll } from "../store";
import { CREDIT_TO_SWARM_RATIO } from "./types";
import { validateMineHealth } from "./mineHealthValidator";
import type { CreditTransaction } from "@/types";

interface WrapRequest {
  id: string;
  userId: string;
  creditAmount: number;
  swarmAmount: number;
  status: "pending" | "completed" | "failed";
  createdAt: string;
  completedAt?: string;
}

export interface WrapStats {
  poolBalance: number;
  pendingWraps: number;
  queuePosition?: number;
  ratio: number;
}

/**
 * Request to lock credits into SWARM tokens.
 * 100 credits = 1 SWARM. Depends on pool availability.
 */
export async function requestCreditWrap(userId: string, creditAmount: number): Promise<string> {
  if (creditAmount <= 0) {
    throw new Error("Amount must be greater than 0");
  }

  if (creditAmount < CREDIT_TO_SWARM_RATIO) {
    throw new Error(`Minimum ${CREDIT_TO_SWARM_RATIO} credits required (= 1 SWARM)`);
  }

  // ── MineHealth Gate ──────────────────────────────────────────────────
  const health = await validateMineHealth(userId);
  if (!health.healthy) {
    throw new Error(`MineHealth check failed: ${health.reason}`);
  }

  const swarmAmount = Math.floor(creditAmount / CREDIT_TO_SWARM_RATIO);
  const actualCreditsUsed = swarmAmount * CREDIT_TO_SWARM_RATIO;

  // Check user has enough credits
  const { getCreditBalance } = await import("../credits");
  const balance = await getCreditBalance(userId);
  
  if (balance < actualCreditsUsed) {
    throw new Error("Insufficient credits");
  }

  // Create wrap request
  const request: WrapRequest = {
    id: `wrap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    userId,
    creditAmount: actualCreditsUsed,
    swarmAmount,
    status: "pending",
    createdAt: networkIso(),
  };

  await put("wrapRequests", request);

  // Attempt to process immediately
  await processWrapQueue();

  return request.id;
}

/**
 * Process pending wrap requests from the queue
 */
export async function processWrapQueue(): Promise<void> {
  const poolBalance = await getMinedPoolBalance();
  const pendingRequests = await getAll<WrapRequest>("wrapRequests");
  const pending = pendingRequests
    .filter(r => r.status === "pending")
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  let remainingPool = poolBalance;

  for (const request of pending) {
    if (remainingPool >= request.swarmAmount) {
      try {
        await executeWrap(request);
        remainingPool -= request.swarmAmount;
      } catch (error) {
        console.error(`[CreditWrap] Failed to process wrap ${request.id}:`, error);
        request.status = "failed";
        await put("wrapRequests", request);
      }
    } else {
      break;
    }
  }
}

/**
 * Execute a wrap request
 */
async function executeWrap(request: WrapRequest): Promise<void> {
  const { payCreditsForSwarm } = await import("./creditTrades");
  await assertRoomForCredits(request.swarmAmount);

  // Pool must already hold mined SWARM — nothing is ever minted for a wrap.
  const available = await getMinedPoolBalance();
  if (available < request.swarmAmount) {
    throw new Error("Community pool has not mined enough SWARM yet");
  }

  await payCreditsForSwarm({
    id: `wrap:${request.id}`, userId: request.userId, credits: request.creditAmount,
    label: `Locked ${request.creditAmount} credits → ${request.swarmAmount} SWARM`,
    release: { to: request.userId, amount: request.swarmAmount, reason: `Wrapped ${request.creditAmount} credits → ${request.swarmAmount} SWARM` },
  });

  request.status = "completed";
  request.completedAt = new Date().toISOString();
  await put("wrapRequests", request);


  // Create transaction record
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    fromUserId: request.userId,
    toUserId: "community-pool",
    amount: request.creditAmount,
    type: "transfer",
    createdAt: networkIso(),
    meta: {
      description: `Locked ${request.creditAmount} credits → ${request.swarmAmount} SWARM`,
      wrapRequestId: request.id,
    },
  };

  await put("creditTransactions", transaction);

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
  }

  console.log(`[CreditWrap] Locked ${request.creditAmount} credits → ${request.swarmAmount} SWARM for user ${request.userId}`);
}

/**
 * Mined SWARM the community pool can actually pay out: the smaller of the
 * pool record and the on-chain "community-pool" ledger balance.
 */
/**
 * Pool SWARM this device may release: the mined-block balance every peer
 * shares, lowered by this device's own unmined releases. Read from the ledger,
 * never from the locally cached pool record, which peers fill differently.
 */
export async function getMinedPoolBalance(): Promise<number> {
  const [{ getSwarmChain }, { spendablePoolBalance }] = await Promise.all([import("./chain"), import("./poolLedger")]);
  const chain = getSwarmChain();
  await chain.whenReady();
  return spendablePoolBalance(chain);
}

/** Refuse, before any Credits are taken, a release past the day's limit (`payoutRules.ts`). */
export async function assertRoomForCredits(swarm: number): Promise<void> {
  const [{ getSwarmChain }, { assertCreditReleaseRoom }, { networkNow }] = await Promise.all([
    import("./chain"), import("./payoutRules"), import("@/lib/time/networkClock"),
  ]);
  const chain = getSwarmChain();
  await chain.whenReady();
  assertCreditReleaseRoom(chain, swarm, networkNow());
}

export const COMMUNITY_POOL_ADDRESS = "community-pool";

/**
 * Move already-mined SWARM out of the community pool to a recipient.
 * Records a credit_lock from community-pool → recipient and lowers the pool
 * record. Never mints.
 */
export async function releaseMinedPoolSwarm(params: {
  to: string;
  amount: number;
  creditsLocked: number;
  reason: string;
  transactionId?: string;
  meta?: Record<string, unknown>;
}): Promise<void> {
  if (!Number.isFinite(params.amount) || params.amount <= 0) throw new Error("Invalid pool release amount");
  const available = await getMinedPoolBalance();
  if (available < params.amount) throw new Error("Community pool has not mined enough SWARM yet");
  const { getSwarmChain } = await import("./chain");
  const { generateTransactionId } = await import("./crypto");
  const { recordEntry } = await import("./memberSignature");
  await recordEntry(getSwarmChain(), {
    id: params.transactionId ?? generateTransactionId(),
    type: "credit_lock",
    from: COMMUNITY_POOL_ADDRESS,
    to: params.to,
    amount: params.amount,
    timestamp: networkIso(),
    signature: "",
    publicKey: COMMUNITY_POOL_ADDRESS,
    nonce: Date.now(),
    fee: 0,
    meta: {
      reason: params.reason,
      creditsLocked: params.creditsLocked,
      swarmReleased: params.amount,
      ratio: CREDIT_TO_SWARM_RATIO,
      minted: false,
      ...params.meta,
    },
  });
  // Re-derive the cached pool record from the ledger instead of editing it by hand.
  const { derivePoolFromChain } = await import("./storage");
  await derivePoolFromChain().catch(() => {});
}

/**
 * Get wrap statistics
 */
export async function getWrapStats(userId?: string): Promise<WrapStats> {
  const poolBalance = await getMinedPoolBalance();
  const allRequests = await getAll<WrapRequest>("wrapRequests");
  const pending = allRequests.filter(r => r.status === "pending");
  
  const stats: WrapStats = {
    poolBalance,
    pendingWraps: pending.length,
    ratio: CREDIT_TO_SWARM_RATIO,
  };

  if (userId) {
    const userRequest = pending.find(r => r.userId === userId);
    if (userRequest) {
      const sortedPending = pending.sort((a, b) => 
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      stats.queuePosition = sortedPending.findIndex(r => r.id === userRequest.id) + 1;
    }
  }

  return stats;
}

/**
 * Get user's wrap requests
 */
export async function getUserWrapRequests(userId: string): Promise<WrapRequest[]> {
  const allRequests = await getAll<WrapRequest>("wrapRequests");
  return allRequests
    .filter(r => r.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/**
 * Donate SWARM tokens to the reward pool
 */
export async function donateToRewardPool(
  userId: string,
  amount: number,
  /**
   * Extra signed metadata naming what the gift paid for, e.g. a drink at the
   * bar (`barTabMeta` in `infinity/barTab.ts`). It rides inside the signature,
   * so no relay can add or strip it.
   */
  extraMeta?: Record<string, unknown>,
): Promise<void> {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Donation amount must be greater than 0");
  }

  // Peers take a donation only when the donor's spendable SWARM on their own
  // ledger covers it, so check the same figure here: SWARM issued on this
  // device alone never reaches a block, and a gift funded by it would show on
  // this board and nowhere else.
  const { swarmSpendProblem } = await import("./token");
  const problem = await swarmSpendProblem(userId, amount, "donated");
  if (problem) throw new Error(problem);

  // Add to reward pool
  const { getRewardPool, saveRewardPool } = await import("./storage");
  
  let pool = await getRewardPool();
  if (!pool) {
    pool = {
      id: "global",
      balance: 0,
      totalContributed: 0,
      lastUpdated: new Date().toISOString(),
      contributors: {},
    };
  }
  
  if (!pool.contributors) pool.contributors = {};
  
  pool.balance += amount;
  pool.totalContributed += amount;
  pool.lastUpdated = new Date().toISOString();
  pool.contributors[userId] = (pool.contributors[userId] || 0) + amount;
  
  // Record donation transaction on chain, signed by the donor's identity key so
  // peers can check it before accepting it (same rule as a native SWARM tip).
  const { getCurrentUser, getCachedPrivateKey } = await import("../auth");
  const user = getCurrentUser();
  if (!user || user.id !== userId) throw new Error("Sign in to donate from your wallet.");
  const privateKey = await getCachedPrivateKey();
  if (!privateKey) throw new Error("Your wallet is locked. Sign in again to unlock it; nothing was donated.");
  const { getSwarmChain } = await import("./chain");
  const { generateTransactionId } = await import("./crypto");
  const { signWalletTip } = await import("./wallets/tipSignature");
  const chain = getSwarmChain();
  chain.addTransaction(await signWalletTip({
    id: generateTransactionId(),
    type: "pool_donate",
    from: userId,
    to: "community-pool",
    amount,
    timestamp: networkIso(),
    signature: "",
    publicKey: user.publicKey,
    nonce: Date.now(),
    fee: 0,
    meta: {
      ...extraMeta,
      poolBalanceAfter: pool.balance,
      marketVaultFunding: "donation",
    },
  }, privateKey));
  const { derivePoolFromChain } = await import("./storage");
  await derivePoolFromChain();

  console.log(`[RewardPool] User ${userId} donated ${amount} SWARM (total: ${pool.balance})`);
  
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("reward-pool-update", { detail: pool }));
    window.dispatchEvent(new CustomEvent("blockchain-transaction", {
      detail: { type: "pool_donate", from: userId, amount },
    }));
  }

  // Process any pending wraps now that pool has more balance
  await processWrapQueue();
}
