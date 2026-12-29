/**
 * Bell notifications for a creator when somebody buys into their market for
 * the first time. A purchase reaches the creator's device inside a peer's
 * block or the pending pool, so the ledger is scanned, as for tips
 * (`wallets/tipNotifications.ts`). A watermark set on first run keeps old
 * history quiet, and one inbox entry per purchase keeps rescans from
 * repeating it.
 */
import { networkNow } from "@/lib/time/networkClock";
import type { Notification, User } from "@/types";
import { get, put } from "@/lib/store";
import { isReadElsewhere } from "@/lib/noticeReads";
import { roarForNotification } from "@/lib/notificationRoar";
import { CREATOR_CURRENCY_PREFIX } from "./creatorMarketLedger";
import { networkScoped } from "./network";
import { creatorTipMove } from "./wallets/creatorTokenTips";
import type { SwarmTransaction } from "./types";

/** Per chain: each has its own ledger, so each begins its own notices. */
const SINCE_KEY = (uid: string) => networkScoped(`swarm-holder-notices-since:${uid}`);
export const holderNoticeId = (txId: string) => `creator-holder:${txId}`;

function readSince(uid: string, now: number): number {
  try {
    const raw = localStorage.getItem(SINCE_KEY(uid));
    if (raw && Number.isFinite(Number(raw))) return Number(raw);
    localStorage.setItem(SINCE_KEY(uid), String(now));
  } catch { /* storage unavailable: only purchases from this session */ }
  return now;
}

async function nameOf(userId: string): Promise<string> {
  try {
    const user = await get<User>("users", userId);
    if (user?.displayName?.trim()) return user.displayName;
    if (user?.username?.trim()) return `@${user.username}`;
  } catch { /* fall back to the id */ }
  return `User ${userId.slice(0, 8)}`;
}

/** The purchases that made somebody a holder of this token for the first time, in ledger order. */
export function firstPurchases(ledger: Iterable<SwarmTransaction>, tokenId: string, creator: string): SwarmTransaction[] {
  const currency = `${CREATOR_CURRENCY_PREFIX}${tokenId}`;
  const known = new Set<string>([creator]);
  const first: SwarmTransaction[] = [];
  for (const tx of ledger) {
    const m = tx.meta ?? {};
    if (tx.type === "creator_token_buy" && m.tokenId === tokenId && m.liquidityTopUp !== true && Number(m.tokens) > 0) {
      if (!known.has(tx.from)) first.push(tx);
      known.add(tx.from);
    } else if (tx.type === "custom_token_transfer" && m.currency === currency) {
      known.add(tx.to);
    } else if (tx.type === "wallet_tip") {
      const move = creatorTipMove(tx);
      if (move?.tokenId === tokenId) known.add(move.to);
    }
  }
  return first;
}

/** Tell `creator` of every new holder their market gained since notices began. Returns how many were added. */
export async function notifyNewHolders(
  ledger: readonly SwarmTransaction[], creator: string, token: { tokenId: string; ticker: string }, now = networkNow(),
): Promise<number> {
  if (!creator || !token.tokenId) return 0;
  const since = readSince(creator, now);
  let added = 0;
  for (const tx of firstPurchases(ledger, token.tokenId, creator)) {
    const at = Date.parse(tx.timestamp);
    if (!Number.isFinite(at) || at < since) continue;
    const id = holderNoticeId(tx.id);
    if (await get("notifications", id)) continue;
    const read = isReadElsewhere(id);
    const name = await nameOf(tx.from);
    const tokens = Number(tx.meta?.tokens).toLocaleString(undefined, { maximumFractionDigits: 6 });
    const ticker = token.ticker.slice(0, 16);
    await put("notifications", {
      id, userId: creator, type: "wallet_deposit", triggeredBy: tx.from, triggeredByName: name,
      title: `New ${ticker} holder`,
      content: `${name} bought ${tokens} ${ticker} in your market`,
      link: "/profile?tab=market", linkLabel: "Open my market", read, createdAt: new Date().toISOString(),
    } satisfies Notification);
    added++;
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("notifications-updated", { detail: { userId: creator } }));
      if (!read) try { roarForNotification({ type: "wallet_deposit", userId: creator, triggeredBy: tx.from }); } catch { /* sound is best-effort */ }
    }
  }
  return added;
}
