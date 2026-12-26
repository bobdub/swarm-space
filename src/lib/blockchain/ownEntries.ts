/**
 * ownEntries — what a member has paid for, read from their own ledger entries.
 *
 * The browser that paid keeps a note of it, but the member's other devices
 * have only the ledger to go by. Mined blocks and this device's waiting
 * entries both count. Wait for `chain.whenReady()` before charging anyone:
 * until then the ledger reads as empty.
 */
import { generateTransactionId } from "./crypto";
import type { SwarmBlock, SwarmTransaction, TransactionType } from "./types";

export interface OwnLedger { getChain(): SwarmBlock[]; getPendingTransactions(): SwarmTransaction[] }

const everyEntry = (ledger: OwnLedger) => [...ledger.getChain().flatMap((block) => block.transactions ?? []), ...ledger.getPendingTransactions()];

/** The member's entries of one kind, oldest first. */
export const ownEntries = (ledger: OwnLedger, userId: string, type: TransactionType): SwarmTransaction[] =>
  everyEntry(ledger).filter((tx) => tx.type === type && tx.from === userId);

/**
 * An id that every device of the member gives the same payment, so two devices
 * that haven't heard of each other's still pay once: the ledger holds an id
 * once. `made` is the entry when it is already there. An id someone else took
 * first, or one too long for a block, gives way to an ordinary one.
 */
export function oncePerAccount(ledger: OwnLedger, userId: string, id: string): { id: string; made?: SwarmTransaction } {
  const made = everyEntry(ledger).find((tx) => tx.id === id);
  return id.length > 128 || (made && made.from !== userId) ? { id: generateTransactionId() } : { id, made };
}

interface Scan { length: number; tip: string; mined: Set<string> }
const scans = new WeakMap<object, Scan>();
const unlockKey = (tx: SwarmTransaction) => `${tx.from}:${String(tx.meta?.postId)}`;

/** Whether the member paid to unlock this post. Asked while drawing, so each block is read once. */
export function hasUnlockedPost(ledger: OwnLedger, userId: string, postId: string): boolean {
  const chain = ledger.getChain();
  let scan = scans.get(ledger);
  if (!scan || scan.length === 0 || chain[scan.length - 1]?.hash !== scan.tip) scan = { length: 0, tip: "", mined: new Set() };
  for (let i = scan.length; i < chain.length; i++) {
    for (const tx of chain[i].transactions ?? []) if (tx.type === "post_unlock") scan.mined.add(unlockKey(tx));
  }
  scan.length = chain.length;
  scan.tip = chain[chain.length - 1]?.hash ?? "";
  scans.set(ledger, scan);
  const key = `${userId}:${postId}`;
  return scan.mined.has(key) || ledger.getPendingTransactions().some((tx) => tx.type === "post_unlock" && unlockKey(tx) === key);
}
