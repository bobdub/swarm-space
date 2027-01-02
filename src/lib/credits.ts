// Credits system implementation
import { assertMayAct } from "@/lib/agents/citizenship/mayAct";
import { networkScoped } from "@/lib/blockchain/network";
import { networkNow } from "@/lib/time/networkClock";
import { epochDay, networkIso } from "@/lib/time/networkStamp";
import { get, openDB, put, getAll } from "./store";
import { CreditTransaction, CreditBalance, User, Post } from "@/types";
import { recordPostCredit } from "./postMetrics";
import { getCurrentUser } from "./auth";
import { z } from "zod";
import { ENTRY_PROOF_CUTOFF_MS } from "./blockchain/issuance";
import { INFINITY_GIFT_VAULT, INFINITY_RECIPIENT } from "./blockchain/infinity/vaults";
import type { AchievementEvent } from "./achievements";

/**
 * Phase C — mesh-confirmed credit gating. We treat the mesh as the
 * source-of-truth observability surface; balance changes only commit
 * when the mesh phase is `online`. Otherwise deltas accumulate in
 * `pendingDelta` and are drained on the next online transition.
 *
 * State source: `window.__p2pStatus` is mirrored from `useP2P` via the
 * existing `p2p:stats-update` event. We avoid importing the React hook
 * into a non-React module.
 */
declare global {
  interface Window {
    __p2pStatus?: 'offline' | 'connecting' | 'waiting' | 'online';
  }
}

function isMeshOnline(): boolean {
  if (typeof window === "undefined") return true; // tests / SSR: bypass gating
  return window.__p2pStatus === 'online';
}

// Wire the global mirror once. Idempotent: useP2P also dispatches
// `p2p:stats-update` with `{ stats: { status } }`. We listen here so
// non-React callers can synchronously check status.
if (typeof window !== "undefined" && !(window as unknown as { __p2pStatusWired?: boolean }).__p2pStatusWired) {
  (window as unknown as { __p2pStatusWired?: boolean }).__p2pStatusWired = true;
  window.addEventListener('p2p:stats-update', (e: Event) => {
    const detail = (e as CustomEvent<{ stats?: { status?: Window['__p2pStatus'] } }>).detail;
    const next = detail?.stats?.status;
    const prev = window.__p2pStatus;
    if (next && next !== prev) {
      window.__p2pStatus = next;
      // Online transition → drain pending for the current user.
      if (next === 'online' && prev !== 'online') {
        void drainAllPendingCreditsBestEffort();
      }
      // Notify UI to refresh balances + pending chips.
      window.dispatchEvent(new CustomEvent('credits:mesh-status', { detail: { status: next } }));
    }
  });
}

async function drainAllPendingCreditsBestEffort(): Promise<void> {
  try {
    const balances = await getAll<CreditBalance>("creditBalances");
    for (const bal of balances) {
      if (bal.pendingDelta && bal.pendingDelta !== 0) {
        await drainPendingCredits(bal.userId);
      }
    }
  } catch (err) {
    console.warn("[credits] Pending drain failed:", err);
  }
}

/**
 * Move any accumulated pending delta into the confirmed balance. Called
 * automatically on mesh-online transition; safe to call manually.
 */
export async function drainPendingCredits(userId: string): Promise<void> {
  let pending = 0;
  await changeCreditBalance(userId, (balance) => {
    pending = balance.pendingDelta ?? 0;
    balance.pendingDelta = 0;
    addToBalance(balance, pending);
  });
  if (pending === 0) return;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent('credits:transaction', {
      detail: { userId, drained: pending },
    }));
  }
  console.log(`[credits] Drained ${pending} pending credits for ${userId}`);
}

export async function getPendingCreditDelta(userId: string): Promise<number> {
  const balance = await get<CreditBalance>("creditBalances", userId);
  return balance?.pendingDelta ?? 0;
}

// Credit rewards configuration
export const CREDIT_REWARDS = {
  POST_CREATE: 1,
  COMMENT_CREATE: 0.2,
  COMMENT_DAILY_MAX: 2,
  ENGAGEMENT: 2,
  GENESIS_ALLOCATION: 100,
  ACHIEVEMENT_REWARD: 1,
  HYPE_COST: 5,
  HYPE_BURN_PERCENTAGE: 0.2, // 20% burned
  DAILY_BURN: 0.3, // Quantum metrics burn
  MAX_TRANSFER: 10000,
  MIN_TRANSFER: 1,
  TIP_MIN: 1,
  TIP_MAX: 500,
  MAX_MESSAGE_LENGTH: 240,
  TRANSFER_RATE_LIMIT: {
    WINDOW_MS: 60_000,
    MAX_TRANSACTIONS: 5,
    DAILY_AMOUNT_LIMIT: 5_000,
  },
} as const;

// Input validation schemas
const transferAmountSchema = z.number()
  .int({ message: "Amount must be a whole number" })
  .min(CREDIT_REWARDS.MIN_TRANSFER, { message: `Minimum transfer is ${CREDIT_REWARDS.MIN_TRANSFER} credit` })
  .max(CREDIT_REWARDS.MAX_TRANSFER, { message: `Maximum transfer is ${CREDIT_REWARDS.MAX_TRANSFER} credits` });

const userIdSchema = z.string()
  .trim()
  .nonempty({ message: "User ID cannot be empty" })
  .max(100, { message: "Invalid user ID format" });

interface TransferRateLimitState {
  windowStart: number;
  count: number;
  dailyWindowStart: number;
  dailyAmount: number;
}

interface TransferRateLimitCheckpoint {
  userId: string;
  storageKey: string;
  nextState: TransferRateLimitState;
}

const RATE_LIMIT_STORAGE_PREFIX = "credits:limit:";

function getRateLimitStorage(): Storage | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage;
  } catch (error) {
    console.warn("[credits] Unable to access localStorage for rate limiting", error);
    return null;
  }
}

function readRateLimitState(userId: string): TransferRateLimitState {
  const storage = getRateLimitStorage();
  const now = Date.now();

  if (!storage) {
    return {
      windowStart: now,
      count: 0,
      dailyWindowStart: now,
      dailyAmount: 0,
    };
  }

  const raw = storage.getItem(`${RATE_LIMIT_STORAGE_PREFIX}${userId}`);

  if (!raw) {
    return {
      windowStart: now,
      count: 0,
      dailyWindowStart: now,
      dailyAmount: 0,
    };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<TransferRateLimitState>;
    return {
      windowStart: typeof parsed.windowStart === "number" ? parsed.windowStart : now,
      count: typeof parsed.count === "number" ? parsed.count : 0,
      dailyWindowStart: typeof parsed.dailyWindowStart === "number" ? parsed.dailyWindowStart : now,
      dailyAmount: typeof parsed.dailyAmount === "number" ? parsed.dailyAmount : 0,
    };
  } catch (error) {
    console.warn("[credits] Failed to parse transfer rate limit state", error);
    return {
      windowStart: now,
      count: 0,
      dailyWindowStart: now,
      dailyAmount: 0,
    };
  }
}

function prepareTransferRateLimit(userId: string, amount: number): TransferRateLimitCheckpoint | null {
  const storage = getRateLimitStorage();
  if (!storage) {
    return null;
  }

  const now = Date.now();
  const currentState = readRateLimitState(userId);
  const {
    WINDOW_MS: windowMs,
    MAX_TRANSACTIONS: maxTransactions,
    DAILY_AMOUNT_LIMIT: dailyAmountLimit,
  } = CREDIT_REWARDS.TRANSFER_RATE_LIMIT;

  let { windowStart, count, dailyWindowStart, dailyAmount } = currentState;

  if (now - windowStart > windowMs) {
    windowStart = now;
    count = 0;
  }

  if (count >= maxTransactions) {
    throw new Error("Too many credit transfers right now. Please wait a moment before trying again.");
  }

  const DAY_MS = 24 * 60 * 60 * 1000;
  if (now - dailyWindowStart > DAY_MS) {
    dailyWindowStart = now;
    dailyAmount = 0;
  }

  if (dailyAmount + amount > dailyAmountLimit) {
    throw new Error(
      `Daily credit transfer limit of ${dailyAmountLimit} reached. Try again tomorrow.`,
    );
  }

  const nextState: TransferRateLimitState = {
    windowStart,
    count: count + 1,
    dailyWindowStart,
    dailyAmount: dailyAmount + amount,
  };

  return {
    userId,
    storageKey: `${RATE_LIMIT_STORAGE_PREFIX}${userId}`,
    nextState,
  };
}

function commitTransferRateLimit(checkpoint: TransferRateLimitCheckpoint | null): void {
  if (!checkpoint) {
    return;
  }

  const storage = getRateLimitStorage();
  if (!storage) {
    return;
  }

  try {
    storage.setItem(checkpoint.storageKey, JSON.stringify(checkpoint.nextState));
  } catch (error) {
    console.warn("[credits] Failed to persist transfer rate limit state", error);
  }
}

export interface CreditNotificationPayload {
  direction: "sent" | "received";
  userId: string;
  counterpartyId: string;
  amount: number;
  transactionId: string;
  type: CreditTransaction["type"];
  createdAt: string;
  message?: string;
}

function emitCreditNotification(payload: CreditNotificationPayload): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.dispatchEvent(new CustomEvent("credits:transaction", { detail: payload }));
  } catch (error) {
    console.warn("[credits] Failed to dispatch credit notification", error);
  }
}

async function notifyAchievements(event: AchievementEvent): Promise<void> {
  try {
    const module = await import("./achievements");
    await module.evaluateAchievementEvent(event);
  } catch (error) {
    console.warn("[credits] Failed to notify achievements", error);
  }
}

/**
 * Deduct credits from a user's balance
 */
export async function deductCredits(
  userId: string, 
  amount: number, 
  reason: string
): Promise<void> {
  await changeCreditBalance(userId, (balance) => {
    const available = spendableCredits(balance);
    if (available < amount) {
      throw new Error(`Insufficient credits. Required: ${amount}, Available: ${available}`);
    }
    addToBalance(balance, -amount);
    balance.totalSpent += amount;
  });

  const transaction: CreditTransaction = {
    id: `txn-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    fromUserId: userId,
    toUserId: "system",
    amount,
    type: "transfer",
    createdAt: networkIso(),
    meta: {
      description: reason,
    },
  };

  await put("creditTransactions", transaction);
  console.log(`[Credits] Deducted ${amount} credits from ${userId} for ${reason}`);
}

export async function getCreditBalance(userId: string): Promise<number> {
  const balance = await get<CreditBalance>("creditBalances", userId);
  if (balance?.balance != null) {
    return spendableCredits(balance);
  }

  const user = await get<User>("users", userId);
  return user?.credits ?? 0;
}

/** What can be spent now: Credits on their way in don't count yet, any on their way out do. */
function spendableCredits(balance: CreditBalance): number {
  return Math.max(0, balance.balance + Math.min(0, balance.pendingDelta ?? 0));
}

/** Move a balance. Below zero is kept as `owed`, never forgiven. */
export function addToBalance(balance: CreditBalance, delta: number): void {
  const total = balance.balance - (balance.owed ?? 0) + delta;
  balance.balance = Math.max(0, total);
  if (total < 0) balance.owed = -total;
  else delete balance.owed;
}

let creditChanges: Promise<unknown> = Promise.resolve();

/**
 * Run `work` alone, in every tab: a balance is read, changed and written in
 * separate steps, and two at once would lose one. Not to be nested.
 */
export function withCreditLock<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const run = creditChanges.then(() => (typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request(`credits:balance:${userId}`, work) as Promise<T>
    : work()));
  creditChanges = run.catch(() => undefined);
  return run;
}

/** Change a balance under the lock. `change` may throw to leave it as it was. */
export function changeCreditBalance(userId: string, change: (balance: CreditBalance) => void): Promise<CreditBalance> {
  return withCreditLock(userId, async () => {
    const balance = { ...await getCreditBalanceRecord(userId) };
    change(balance);
    balance.lastUpdated = networkIso();
    await put("creditBalances", balance);
    return balance;
  });
}

/**
 * Get user's full credit balance record
 */
export async function getCreditBalanceRecord(userId: string): Promise<CreditBalance> {
  let balance = await get<CreditBalance>("creditBalances", userId);
  if (!balance) {
    balance = {
      userId,
      balance: 0,
      totalEarned: 0,
      totalSpent: 0,
      totalBurned: 0,
      lastUpdated: new Date().toISOString(),
    };
    await put("creditBalances", balance);
  }
  return balance;
}

const refundIdOf = (chargeId: string) => `${chargeId}:refund`;

/** What became of a payment made with `chargeCredits`. */
export async function creditChargeState(userId: string, id: string): Promise<"none" | "charged" | "refunded"> {
  const [charge, refund] = await Promise.all([get<CreditTransaction>("creditTransactions", id), get<CreditTransaction>("creditTransactions", refundIdOf(id))]);
  return !charge || charge.fromUserId !== userId ? "none" : refund ? "refunded" : "charged";
}

/** Write a balance and the entry that explains it together: after a crash either both are there or neither. */
async function writeCharge(balance: CreditBalance, entry: CreditTransaction): Promise<void> {
  const db = await openDB();
  balance.lastUpdated = networkIso();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["creditBalances", "creditTransactions"], "readwrite");
    tx.objectStore("creditBalances").put(balance);
    tx.objectStore("creditTransactions").put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Take Credits for a trade known by `id`, so that it can be found again and given back once.
 * Asked again for the same trade it takes nothing and returns false.
 */
export async function chargeCredits(userId: string, amount: number, reason: string, id: string): Promise<boolean> {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Invalid Credits amount");
  return withCreditLock(userId, async () => {
    const before = await creditChargeState(userId, id);
    if (before === "refunded") throw new Error("This trade was called off and its Credits were returned. Start a new one.");
    if (before === "charged") return false;
    const balance = { ...await getCreditBalanceRecord(userId) };
    const available = spendableCredits(balance);
    if (available < amount) throw new Error(`Insufficient credits. Required: ${amount}, Available: ${available}`);
    addToBalance(balance, -amount);
    balance.totalSpent += amount;
    await writeCharge(balance, { id, fromUserId: userId, toUserId: "system", amount, type: "transfer", createdAt: networkIso(), meta: { description: reason } });
    return true;
  });
}

/** Give a charge back in full, once however often it is asked. They were the member's already, so they don't wait for the mesh. */
export async function refundCharge(userId: string, id: string): Promise<boolean> {
  const refunded = await withCreditLock(userId, async () => {
    if (await creditChargeState(userId, id) !== "charged") return null;
    const charge = await get<CreditTransaction>("creditTransactions", id);
    if (!charge) return null;
    const balance = { ...await getCreditBalanceRecord(userId) };
    addToBalance(balance, charge.amount);
    balance.totalSpent = Math.max(0, balance.totalSpent - charge.amount);
    const entry: CreditTransaction = { id: refundIdOf(id), fromUserId: "system", toUserId: userId, amount: charge.amount, type: "transfer", createdAt: networkIso(),
      meta: { description: "Returned: the trade did not go through" } };
    await writeCharge(balance, entry);
    return entry;
  });
  if (refunded && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("credit-transaction", { detail: refunded }));
  return !!refunded;
}

/**
 * Update user's credit balance
 */
async function updateBalance(
  userId: string,
  delta: number,
  type: "earned" | "spent" | "burned"
): Promise<void> {
  const balance = await changeCreditBalance(userId, (record) => moveBalance(record, delta, type));
  await showBalanceOnUser(balance);
}

/** Is this entry already in `userId`'s balance in this browser? */
export function isCountedFor(transaction: CreditTransaction, userId: string): boolean {
  return !transaction.countedFor || transaction.countedFor.includes(userId);
}

/**
 * Store an entry as counted for `userId`; false when it already was. The caller
 * holds that account's lock and moves its balance.
 */
export async function countEntry(userId: string, transaction: CreditTransaction): Promise<boolean> {
  const held = await get<CreditTransaction>("creditTransactions", transaction.id);
  if (held && isCountedFor(held, userId)) return false;
  await put("creditTransactions", { ...transaction, countedFor: [...(held?.countedFor ?? []), userId] });
  return true;
}

/**
 * Record an entry and move `userId`'s balance by `delta` in one go, unless the
 * entry is already there: for entries whose id every device of the account
 * would give them, which another device may be bringing at this very moment.
 * Returns whether it was recorded now. `paid` looks for it under another id.
 */
async function recordOnce(
  userId: string,
  transaction: CreditTransaction,
  delta: number,
  type: "earned" | "spent",
  paid?: () => Promise<boolean>,
): Promise<boolean> {
  const balance = await withCreditLock(userId, async () => {
    if (await paid?.() || !await countEntry(userId, transaction)) return null;
    const record = { ...await getCreditBalanceRecord(userId) };
    moveBalance(record, delta, type);
    record.lastUpdated = networkIso();
    await put("creditBalances", record);
    return record;
  });
  if (!balance) return false;
  await showBalanceOnUser(balance);
  return true;
}

function moveBalance(record: CreditBalance, delta: number, type: "earned" | "spent" | "burned"): void {
  // Phase C — mesh-gated commit:
  // Lifetime totals (earned/spent/burned) always update so audit trails
  // stay correct. Credits coming in wait in `pendingDelta` until the mesh
  // has confirmed we're online. Credits going out leave at once: left
  // waiting, the same ones could be spent again and again.
  if (type === "earned") {
    record.totalEarned += delta;
  } else if (type === "spent") {
    record.totalSpent += Math.abs(delta);
  } else if (type === "burned") {
    record.totalBurned += Math.abs(delta);
  }

  if (delta < 0 || isMeshOnline()) addToBalance(record, delta);
  else record.pendingDelta = (record.pendingDelta ?? 0) + delta;
}

/**
 * Mirror confirmed balance only — never inflate user.credits with
 * unconfirmed deltas, so legacy reads stay consistent.
 */
async function showBalanceOnUser(balance: CreditBalance): Promise<void> {
  const user = await get<User>("users", balance.userId);
  if (user) {
    user.credits = balance.balance;
    await put("users", user);
  }
}

/** Pay Credits out of the Market Vault's Credits reserve to a member who sold it SWARM. */
export async function awardVaultCredits(userId: string, amount: number, reason: string): Promise<void> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Invalid Credits payout");
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    fromUserId: "community-pool",
    toUserId: userId,
    amount,
    type: "transfer",
    createdAt: networkIso(),
    meta: { description: reason },
  };
  await put("creditTransactions", transaction);
  await updateBalance(userId, amount, "earned");
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
  }
}

/**
 * Award genesis credits to a new user
 */
export async function awardGenesisCredits(userId: string): Promise<void> {
  const balance = await get<CreditBalance>("creditBalances", userId);
  if (balance && balance.totalEarned > 0) {
    // Already received genesis credits
    return;
  }

  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    fromUserId: "system",
    toUserId: userId,
    amount: CREDIT_REWARDS.GENESIS_ALLOCATION,
    type: "earned_post",
    createdAt: networkIso(),
    meta: {
      description: "Genesis allocation",
    },
  };

  await put("creditTransactions", transaction);
  await updateBalance(userId, CREDIT_REWARDS.GENESIS_ALLOCATION, "earned");

  // Dispatch event for blockchain sync
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
  }

  void notifyAchievements({
    type: "credits:earned",
    userId,
    amount: CREDIT_REWARDS.GENESIS_ALLOCATION,
    source: "genesis",
    transactionId: transaction.id,
  });
}

/**
 * Award credits for creating a post
 */
export async function awardPostCredits(postId: string, userId: string): Promise<void> {
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    fromUserId: "system",
    toUserId: userId,
    amount: CREDIT_REWARDS.POST_CREATE,
    type: "earned_post",
    postId,
    createdAt: networkIso(),
  };

  await put("creditTransactions", transaction);
  await updateBalance(userId, CREDIT_REWARDS.POST_CREATE, "earned");

  // NOTE: Do NOT call recordPostCredit here — the system creation reward
  // is not a hype/engagement credit and should not inflate the post's
  // displayed credit total.

  // Dispatch event for blockchain sync
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
  }

  void notifyAchievements({
    type: "credits:earned",
    userId,
    amount: CREDIT_REWARDS.POST_CREATE,
    source: "post",
    transactionId: transaction.id,
    meta: { postId },
  });
}

/**
 * Award credits for creating a comment (with daily limit)
 */
export async function awardCommentCredits(commentId: string, postId: string, userId: string): Promise<void> {
  // Check daily comment reward limit
  const today = epochDay();
  const allTxs = await getAll<CreditTransaction>("creditTransactions");
  const todayCommentRewards = allTxs.filter(tx => 
    tx.toUserId === userId && 
    tx.type === "earned_post" &&
    tx.meta?.commentId &&
    tx.createdAt.startsWith(today)
  );
  
  const todayTotal = todayCommentRewards.reduce((sum, tx) => sum + tx.amount, 0);
  
  if (todayTotal >= CREDIT_REWARDS.COMMENT_DAILY_MAX) {
    console.log(`[credits] Daily comment reward limit reached for user ${userId}`);
    return;
  }
  
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    fromUserId: "system",
    toUserId: userId,
    amount: CREDIT_REWARDS.COMMENT_CREATE,
    type: "earned_post",
    postId,
    createdAt: networkIso(),
    meta: {
      commentId,
      description: "Comment reward",
    },
  };

  await put("creditTransactions", transaction);
  await updateBalance(userId, CREDIT_REWARDS.COMMENT_CREATE, "earned");

  // Dispatch event for blockchain sync
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
  }

  void notifyAchievements({
    type: "credits:earned",
    userId,
    amount: CREDIT_REWARDS.COMMENT_CREATE,
    source: "comment",
    transactionId: transaction.id,
    meta: { postId, commentId },
  });
}

/**
 * Award credits for hosting data
 */
export async function awardHostingCredits(userId: string, bytesHosted: number): Promise<void> {
  // Calculate credits based on bytes hosted (1 credit per MB)
  const amount = Math.floor(bytesHosted / (1024 * 1024));
  if (amount <= 0) return;

  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    fromUserId: "system",
    toUserId: userId,
    amount,
    type: "earned_hosting",
    createdAt: networkIso(),
    meta: {
      description: `Hosting ${bytesHosted} bytes`,
    },
  };

  await put("creditTransactions", transaction);
  await updateBalance(userId, amount, "earned");

  // Dispatch event for blockchain sync
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
  }

  void notifyAchievements({
    type: "credits:earned",
    userId,
    amount,
    source: "hosting",
    transactionId: transaction.id,
  });
}

/** One award at a time, in every tab: checking the record and writing it are separate steps. */
let taskAwards: Promise<unknown> = Promise.resolve();

/**
 * Award credits for a task done in the shared world. `key` names the task and
 * the day it was for, so each is paid once, whatever asks and however often.
 * Returns whether it was paid now.
 */
export function awardTaskCredits(userId: string, amount: number, key: string, description: string): Promise<boolean> {
  const pay = async (): Promise<boolean> => {
    const id = `task:${userId}:${key}`;
    if (amount <= 0) return false;
    const transaction: CreditTransaction = {
      id,
      fromUserId: "system",
      toUserId: userId,
      amount,
      type: "earned_task",
      createdAt: networkIso(),
      meta: { description },
    };

    if (!await recordOnce(userId, transaction, amount, "earned")) return false;

    // Dispatch event for blockchain sync
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
    }

    void notifyAchievements({ type: "credits:earned", userId, amount, source: "task", transactionId: id });
    return true;
  };
  const run = taskAwards.then(() => (typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request(`credits:task:${userId}`, pay) as Promise<boolean>
    : pay()));
  taskAwards = run.catch(() => undefined);
  return run;
}

interface AchievementCreditParams {
  userId: string;
  amount: number;
  achievementId: string;
  achievementSlug: string;
  achievementTitle: string;
  skipAchievementEvent?: boolean;
}

export async function awardAchievementCredits(params: AchievementCreditParams): Promise<void> {
  if (params.amount <= 0) {
    return;
  }

  const transaction: CreditTransaction = {
    id: `achievement:${params.userId}:${params.achievementId}`,
    fromUserId: "system",
    toUserId: params.userId,
    amount: params.amount,
    type: "achievement_reward",
    createdAt: networkIso(),
    meta: {
      achievementId: params.achievementId,
      achievementSlug: params.achievementSlug,
      achievementTitle: params.achievementTitle,
    },
  };

  // Once per account: another of its devices may have had the reward already,
  // under an id of its own if that was before rewards had a fixed one.
  const paid = async () => (await getAll<CreditTransaction>("creditTransactions")).some((tx) => tx.type === "achievement_reward"
    && tx.toUserId === params.userId && tx.meta?.achievementId === params.achievementId);
  if (!await recordOnce(params.userId, transaction, params.amount, "earned", paid)) return;

  // Dispatch event for blockchain sync
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
  }

  if (!params.skipAchievementEvent) {
    void notifyAchievements({
      type: "credits:earned",
      userId: params.userId,
      amount: params.amount,
      source: "achievement",
      transactionId: transaction.id,
      meta: { achievementId: params.achievementId },
    });
  }
}

/**
 * Hype a post (costs credits, portion burned)
 */
export async function hymePost(postId: string, amount: number = CREDIT_REWARDS.HYPE_COST): Promise<void> {
  await assertMayAct();
  const user = await getCurrentUser();
  if (!user) throw new Error("User not authenticated");

  // Validate inputs
  try {
    transferAmountSchema.parse(amount);
    userIdSchema.parse(postId);
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw new Error(error.issues[0].message);
    }
    throw error;
  }

  const balance = await getCreditBalance(user.id);
  if (balance < amount) {
    throw new Error("Insufficient credits");
  }

  const post = await get<Post>("posts", postId);
  if (!post) throw new Error("Post not found");

  const burnAmount = Math.floor(amount * CREDIT_REWARDS.HYPE_BURN_PERCENTAGE);
  const postLoadAmount = amount - burnAmount;
  const createdAt = new Date(networkNow());
  const transaction: CreditTransaction = {
    id: crypto.randomUUID(),
    fromUserId: user.id,
    toUserId: `post:${postId}`,
    amount,
    type: "hype",
    postId,
    createdAt: createdAt.toISOString(),
    meta: {
      burn: burnAmount,
      postLoad: postLoadAmount,
      description: "Post hype boost",
    },
  };

  // The author's share, as the transfer their own device receives.
  const authorTransaction = postLoadAmount > 0
    ? await signedOrStopped({
        id: crypto.randomUUID(),
        fromUserId: user.id,
        toUserId: post.author,
        amount: postLoadAmount,
        type: "hype",
        postId,
        createdAt: createdAt.toISOString(),
        meta: {
          description: `Hype boost for post`,
          postLoad: postLoadAmount,
        },
      })
    : null;

  await put("creditTransactions", transaction);

  // Update balances
  await updateBalance(user.id, -amount, "spent");
  if (burnAmount > 0) {
    await updateBalance("burned", burnAmount, "burned");
  }

  // Award post load credits to post author
  if (postLoadAmount > 0) {
    // The author may use this browser too: the entry keeps it from counting again when they do.
    if (authorTransaction && post.author !== user.id) await recordOnce(post.author, authorTransaction, postLoadAmount, "earned");
    else await updateBalance(post.author, postLoadAmount, "earned");
    void recordPostCredit(postId, postLoadAmount, createdAt);
  }

  // Dispatch for blockchain sync — use a non-navigating event name
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
    // Also notify Trending/feed to refresh metrics
    window.dispatchEvent(new Event("p2p-posts-updated"));
  }

  // Broadcast hype to mesh so post author receives credits on their node
  if (authorTransaction) {
    try {
      broadcastCreditTransferToMesh(authorTransaction);
    } catch (err) {
      console.warn("[credits] Failed to broadcast hype to mesh:", err);
    }
  }

  void notifyAchievements({
    type: "credits:hype",
    userId: user.id,
    amount,
    postId,
    recipientId: post.author,
  });
}

/**
 * Get user's credit transaction history
 */
export async function getCreditTransactions(userId: string): Promise<CreditTransaction[]> {
  const allTxs = await getAll<CreditTransaction>("creditTransactions");
  return allTxs
    .filter(tx => (tx.fromUserId === userId || tx.toUserId === userId) && isCountedFor(tx, userId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

interface TransferOptions {
  message?: string;
  /** The transfer's own id, when it belongs to a signed ledger record. */
  id?: string;
}

async function ensureRecipientExists(userId: string): Promise<User> {
  if (userId === INFINITY_GIFT_VAULT) return { ...INFINITY_RECIPIENT } as User;
  const recipient = await get<User>("users", userId);
  if (!recipient) {
    throw new Error("Recipient user not found");
  }
  return recipient;
}

function sanitizeMessage(message?: string): string | undefined {
  const trimmed = message?.trim();
  if (!trimmed) {
    return undefined;
  }

  if (trimmed.length > CREDIT_REWARDS.MAX_MESSAGE_LENGTH) {
    throw new Error(`Message must be ${CREDIT_REWARDS.MAX_MESSAGE_LENGTH} characters or fewer`);
  }

  return trimmed;
}

/**
 * Signed before any Credits move: from ENTRY_PROOF_CUTOFF_MS peers refuse an
 * unsigned transfer, so without the key it stops here instead of leaving this
 * device and arriving nowhere.
 */
async function signedOrStopped(transaction: CreditTransaction): Promise<CreditTransaction> {
  const { signCreditTransfer } = await import("./p2p/creditProof");
  const signed = await signCreditTransfer(transaction);
  if (!signed.proof && networkNow() >= ENTRY_PROOF_CUTOFF_MS) {
    throw new Error("Unlock your wallet to send Credits");
  }
  return signed;
}

async function executeCreditTransfer(
  user: User,
  toUserId: string,
  amount: number,
  kind: "transfer" | "tip",
  options?: TransferOptions,
  mode: "standard" | "account_merge" | "land_sale" = "standard",
): Promise<CreditTransaction> {
  await assertMayAct();
  try {
    // An account merge sweeps the whole (possibly fractional) balance in one
    // signed-off handover, so the per-transfer cap and rate limit do not apply.
    if (mode === "account_merge") {
      if (!Number.isFinite(amount) || amount <= 0) throw new Error("Nothing to transfer");
    } else if (mode === "land_sale") {
      // The price is the seller's signed one; the tip caps would rule out most plots.
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Amount must be a whole number");
    } else {
      transferAmountSchema.parse(amount);
    }
    userIdSchema.parse(toUserId);
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw new Error(error.issues[0].message);
    }
    throw error;
  }

  if (user.id === toUserId) {
    throw new Error("Cannot send credits to yourself");
  }

  const balance = await getCreditBalance(user.id);
  if (balance < amount) {
    throw new Error("Insufficient credits");
  }

  await ensureRecipientExists(toUserId);

  const rateLimitCheckpoint = mode !== "standard" ? null : prepareTransferRateLimit(user.id, amount);

  const message = sanitizeMessage(options?.message);

  const transaction = await signedOrStopped({
    id: options?.id ?? crypto.randomUUID(),
    fromUserId: user.id,
    toUserId,
    amount,
    type: kind,
    createdAt: networkIso(),
    meta: message || mode === "account_merge"
      ? {
          ...(message ? { description: message } : {}),
          ...(mode === "account_merge" ? { reason: "account_merge" } : {}),
        }
      : undefined,
  });

  // A transfer with an id of its own may have been made on another device already.
  if (!await recordOnce(user.id, transaction, -amount, "spent")) return transaction;
  await recordOnce(toUserId, transaction, amount, "earned");

  commitTransferRateLimit(rateLimitCheckpoint);

  // Dispatch for blockchain sync
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));
  }

  // Broadcast credit transfer through the P2P mesh so the recipient's node
  // can pick it up and update their local balance accordingly
  try {
    broadcastCreditTransferToMesh(transaction);
  } catch (err) {
    console.warn("[credits] Failed to broadcast transfer to mesh:", err);
  }

  emitCreditNotification({
    direction: "sent",
    userId: user.id,
    counterpartyId: toUserId,
    amount,
    transactionId: transaction.id,
    type: transaction.type,
    createdAt: transaction.createdAt,
    message,
  });

  emitCreditNotification({
    direction: "received",
    userId: toUserId,
    counterpartyId: user.id,
    amount,
    transactionId: transaction.id,
    type: transaction.type,
    createdAt: transaction.createdAt,
    message,
  });

  return transaction;
}

/**
 * Broadcast a credit transfer through all active P2P modes so recipients
 * on other devices can update their balance.
 */
function broadcastCreditTransferToMesh(transaction: CreditTransaction): void {
  if (typeof window === "undefined") return;

  const payload = {
    type: "credit-transfer",
    transaction,
    timestamp: Date.now(),
  };

  // SWARM Mesh: gossip immediately to connected peers, relay multi-hop, and
  // replay to peers that connect later — never dropped for being offline.
  try {
    import("@/lib/p2p/creditGossip").then(({ publishCreditTransfer }) => {
      publishCreditTransfer(transaction);
    }).catch(() => {});
  } catch { /* storage may be unavailable */ }

  try {
    import("@/lib/p2p/builderMode.standalone-archived").then(({ getStandaloneBuilderMode }) => {
      const bm = getStandaloneBuilderMode();
      if (bm.getPhase() === "online") {
        bm.broadcast(networkScoped("credits"), payload);
        console.log("[credits] Broadcast transfer via Builder Mode");
      }
    }).catch(() => {});
  } catch { /* storage may be unavailable */ }

  // Also use BroadcastChannel for same-origin tabs
  try {
    const bc = new BroadcastChannel(networkScoped("swarm-credit-transfers"));
    bc.postMessage(payload);
    bc.close();
  } catch { /* storage may be unavailable */ }
}

export async function transferCredits(toUserId: string, amount: number, options?: TransferOptions): Promise<void> {
  const user = await getCurrentUser();
  if (!user) throw new Error("User not authenticated");

  await executeCreditTransfer(user, toUserId, amount, "transfer", options);
}

/**
 * Account merge: move the signed-in (retiring) account's entire credit
 * balance to the master account in one transfer. Balance-checked like any
 * transfer; the per-transfer cap and rate limit are skipped because this is
 * a one-off handover authorised on both devices.
 */
export async function transferCreditsForAccountMerge(toUserId: string, amount: number, options?: TransferOptions): Promise<CreditTransaction> {
  const user = await getCurrentUser();
  if (!user) throw new Error("User not authenticated");
  return executeCreditTransfer(user, toUserId, amount, "transfer", options, "account_merge");
}

/** Pay for land in Credits, all of it to the seller (`world/realEstateMarket.ts`). */
export async function transferCreditsForLandSale(toUserId: string, amount: number, options: TransferOptions & { id: string }): Promise<void> {
  const user = await getCurrentUser();
  if (!user) throw new Error("User not authenticated");
  await executeCreditTransfer(user, toUserId, amount, "transfer", options, "land_sale");
}

export async function tipUser(toUserId: string, amount: number, options?: TransferOptions): Promise<void> {
  const user = await getCurrentUser();
  if (!user) throw new Error("User not authenticated");

  if (amount < CREDIT_REWARDS.TIP_MIN || amount > CREDIT_REWARDS.TIP_MAX) {
    throw new Error(
      `Tips must be between ${CREDIT_REWARDS.TIP_MIN} and ${CREDIT_REWARDS.TIP_MAX} credits`,
    );
  }

  await executeCreditTransfer(user, toUserId, amount, "tip", options);
}
