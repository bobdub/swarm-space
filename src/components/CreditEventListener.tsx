import { networkScoped } from "@/lib/blockchain/network";
import { useEffect } from "react";
import { notifySystem } from "@/lib/notifications";
import { get, put } from "@/lib/store";
import { getCurrentUser } from "@/lib/auth";
import { getCreditBalanceRecord } from "@/lib/credits";
import { isCreditAmount } from "@/lib/creditAmount";
import { creditTransferStanding } from "@/lib/p2p/creditProof";
import type { CreditNotificationPayload } from "@/lib/credits";
import type { User, CreditTransaction } from "@/types";

const CREDIT_TYPE_COPY: Partial<Record<CreditNotificationPayload["type"], string>> = {
  tip: "Tip",
  transfer: "Transfer",
  hype: "Hype",
  earned_post: "Post reward",
  earned_hosting: "Hosting reward",
  achievement_reward: "Achievement",
  earned_task: "Task reward",
};

async function resolveUserName(userId: string): Promise<string> {
  try {
    const user = await get<User>("users", userId);
    if (user?.displayName?.trim()) {
      return user.displayName;
    }
    if (user?.username?.trim()) {
      return `@${user.username}`;
    }
  } catch (error) {
    console.warn("[credit-events] Failed to resolve counterparty", error);
  }

  return `User ${userId.slice(0, 8)}`;
}

function formatAmount(amount: number): string {
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 0,
  }).format(amount);
}

/**
 * Process an incoming credit transfer received via P2P mesh.
 * If this user is the recipient, credit their local balance.
 * `fromPeer`: it came from another device, so it must stand on its sender's
 * signature. This browser's own tabs pass on what they already checked.
 */
// Transfers being applied right now — the same transfer can arrive at once
// over BroadcastChannel and the mesh, and the DB check below is async.
const inFlightTransfers = new Set<string>();
let applyQueue: Promise<void> = Promise.resolve();

export async function handleMeshCreditTransfer(transaction: CreditTransaction, fromPeer = true): Promise<void> {
  const currentUser = getCurrentUser();
  if (!currentUser) return;

  // Only process if we are the recipient
  if (transaction.toUserId !== currentUser.id) return;
  if (inFlightTransfers.has(transaction.id)) return;
  inFlightTransfers.add(transaction.id);
  // Apply one transfer at a time: the balance update below is an async
  // read-modify-write, so a burst of replayed transfers must not interleave.
  const run = applyQueue.then(() => applyMeshCreditTransfer(transaction, currentUser.id, fromPeer));
  applyQueue = run.catch(() => undefined);
  try {
    await run;
  } finally {
    inFlightTransfers.delete(transaction.id);
  }
}

async function applyMeshCreditTransfer(transaction: CreditTransaction, currentUserId: string, fromPeer: boolean): Promise<void> {
  // Checked before anything is stored, so a bad amount leaves no trace.
  if (!isCreditAmount(transaction.amount)) return;
  const standing = fromPeer ? await creditTransferStanding(transaction) : "signed";
  if (standing === "refused") return;
  const currentUser = { id: currentUserId };

  // Deduplicate — check if we already have this transaction
  const existing = await get<CreditTransaction>("creditTransactions", transaction.id);
  if (existing) return;

  // Store the transaction
  await put("creditTransactions", transaction);

  // Credit our balance
  const balance = await getCreditBalanceRecord(currentUser.id);
  balance.balance += transaction.amount;
  balance.totalEarned += transaction.amount;
  balance.lastUpdated = new Date().toISOString();
  await put("creditBalances", balance);

  // Update user credits field
  const user = await get<User>("users", currentUser.id);
  if (user) {
    user.credits = balance.balance;
    await put("users", user);
  }

  console.log(`[credits] Received ${transaction.amount} credits from ${transaction.fromUserId} via mesh`);

  // Refresh wallet balances/history right away instead of on their next poll.
  window.dispatchEvent(new CustomEvent("credit-transaction", { detail: transaction }));

  // Record it in the Notifications inbox: credits arrive in the background,
  // often while the user is somewhere else, so a toast is easy to miss.
  const senderName = await resolveUserName(transaction.fromUserId);
  const note = transaction.meta?.description;
  await notifySystem({
    userId: currentUserId,
    type: "credits_received",
    title: `+${formatAmount(transaction.amount)} credits`,
    content: `from ${senderName} · ${CREDIT_TYPE_COPY[transaction.type] ?? "Credits"}${note ? ` · "${note}"` : ""}${standing === "unsigned" ? " · sender not verified" : ""}`,
    link: "/wallet",
    linkLabel: "Open wallet",
    triggeredBy: transaction.fromUserId,
    triggeredByName: senderName,
  });
}

const CreditEventListener = () => {
  // Listen for incoming credit transfers via P2P mesh
  useEffect(() => {
    // Listen via BroadcastChannel (same-origin tabs)
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel(networkScoped("swarm-credit-transfers"));
      bc.onmessage = (event) => {
        const data = event.data;
        if (data?.type === "credit-transfer" && data.transaction) {
          void handleMeshCreditTransfer(data.transaction as CreditTransaction, false);
        }
      };
    } catch { /* BroadcastChannel not available */ }

    // Listen via P2P standalone mesh channels
    const cleanups: (() => void)[] = [];

    // SWARM Mesh: credit gossip (immediate push, multi-hop relay, replay on
    // connect). Also carries mining-reward ledger entries between peers.
    // It runs for the app's lifetime, so it is not torn down on unmount.
    import("@/lib/p2p/creditGossip").then(({ startCreditGossip }) => {
      void startCreditGossip((transaction) => handleMeshCreditTransfer(transaction));
    }).catch(() => { /* swarm mesh not available */ });

    import("@/lib/p2p/builderMode.standalone-archived").then(({ getStandaloneBuilderMode }) => {
      const bm = getStandaloneBuilderMode();
      const unsub = bm.onMessage(networkScoped("credits"), (_peerId: string, payload: unknown) => {
        const data = payload as { type?: string; transaction?: CreditTransaction };
        if (data?.type === "credit-transfer" && data.transaction) {
          void handleMeshCreditTransfer(data.transaction);
        }
      });
      cleanups.push(unsub);
    }).catch(() => { /* builder mode not available */ });

    return () => {
      bc?.close();
      cleanups.forEach((fn) => fn());
    };
  }, []);

  return null;
};

export default CreditEventListener;
