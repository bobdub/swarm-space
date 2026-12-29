/**
 * Credits paid for SWARM out of the Market Vault, as one trade.
 *
 * The Credits are on this device and the SWARM is on the ledger, so the two
 * can't be written together. Each trade is therefore noted here first, under
 * the id its payout will have, and the note stays until a block carries that
 * payout. A payout that could not be queued gives the Credits back, once. One
 * that was lost in between (the tab closed, the queue never reached the disk)
 * is queued again under the same id, never refunded: a peer may already have
 * it, and the ledger takes an id only once, so it can't be paid twice.
 */
import { networkScoped } from "@/lib/blockchain/network";
import { releaseMinedPoolSwarm } from "./creditWrapping";

export interface CreditTrade {
  /** Id of the SWARM payout on the ledger. */
  id: string;
  userId: string;
  credits: number;
  /** What the member's Credits history says of it. */
  label: string;
  release: { to: string; amount: number; reason: string; meta?: Record<string, unknown> };
}

const KEY = networkScoped("credit-trades");

function noted(): CreditTrade[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((t): t is CreditTrade => typeof t?.id === "string" && typeof t.userId === "string" && Number(t.credits) > 0 && !!t.release) : [];
  } catch { return []; }
}

const note = (trade: CreditTrade): void => localStorage.setItem(KEY, JSON.stringify([...noted().filter((t) => t.id !== trade.id), trade]));
const forget = (id: string): void => localStorage.setItem(KEY, JSON.stringify(noted().filter((t) => t.id !== id)));

let queue: Promise<unknown> = Promise.resolve();
/** One at a time, in every tab, so a trade isn't settled while it is still being made. */
function alone<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(() => (typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request(KEY, work) as Promise<T> : work()));
  queue = run.catch(() => undefined);
  return run;
}

async function readyChain() {
  const { getSwarmChain } = await import("./chain");
  const chain = getSwarmChain();
  await chain.whenReady();
  return chain;
}

const release = (trade: CreditTrade) =>
  releaseMinedPoolSwarm({ ...trade.release, creditsLocked: trade.credits, transactionId: trade.id });

/**
 * Take the Credits and queue the SWARM for them. Throws with the member's Credits as they were.
 * A trade that was paid before a tab closed is finished, not paid again.
 */
export function payCreditsForSwarm(trade: CreditTrade): Promise<void> {
  return alone(async () => {
    const { chargeCredits, refundCharge } = await import("../credits");
    // Without the note a lost payout could not be found again, so nothing is taken.
    try { note(trade); } catch { throw new Error("This browser can't save the trade. Free some storage and try again. Nothing was charged."); }
    let paidNow: boolean;
    try {
      paidNow = await chargeCredits(trade.userId, trade.credits, trade.label, trade.id);
    } catch (error) {
      forget(trade.id);
      throw error;
    }
    if (!paidNow && (await readyChain()).hasTransaction(trade.id)) return;
    try {
      await release(trade);
    } catch (error) {
      if ((await readyChain()).hasTransaction(trade.id)) return;
      // Paid earlier, so a peer may have its SWARM already: the note stays, and it is tried again.
      if (!paidNow) return;
      await refundCharge(trade.userId, trade.id);
      forget(trade.id);
      throw error;
    }
  });
}

/** Finish this member's trades that were cut short, and drop the notes of those a block carries. */
export function settleCreditTrades(userId: string): Promise<void> {
  return alone(async () => {
    const mine = noted().filter((t) => t.userId === userId);
    if (!mine.length) return;
    const { creditChargeState } = await import("../credits");
    const chain = await readyChain();
    const mined = new Set(chain.getChain().flatMap((b) => (b.transactions ?? []).map((tx) => tx.id)));
    for (const trade of mine) {
      if (mined.has(trade.id) || await creditChargeState(userId, trade.id) !== "charged") { forget(trade.id); continue; }
      if (chain.hasTransaction(trade.id)) continue;
      // Too little in the pool today, or a locked wallet: the note stays, and it is tried again.
      await release(trade).catch((error) => console.warn("[CreditTrades] A paid trade still waits for its SWARM:", error));
    }
  });
}
