/**
 * assetDiscovery — the first time a member is given an asset they don't hold,
 * it joins their wallet by itself and Infinity tells them so, in the inbox and
 * in chat.
 *
 * The ledger credits a found drop, a prize or a tip straight away, but the
 * wallet and the Drops tab list imported tokens only once they are added, so
 * without this they would stay out of sight. Creator tokens list themselves
 * and only need the news.
 */
import { networkScoped } from "@/lib/blockchain/network";
import { getCurrentUser } from "@/lib/auth";
import { get, put } from "@/lib/store";
import type { Notification } from "@/types";
import { getSwarmChain } from "../chain";
import { addCustomToken, customTokenRef, getRecordedTokenBalance, hydrateCustomTokens, isValidSymbol, listCustomTokens, CUSTOM_TOKENS_EVENT } from "../deposits/customTokens";
import { customTipAssetId, customTipRef } from "../deposits/customTokenTips";
import { readTokenMetadataPublic } from "../deposits/nativeTokenImport";
import { parseTokenRef, TOKEN_NETWORKS } from "../deposits/tokenNetworks";
import { getUserProfileTokenHoldings } from "../profileTokenBalance";
import { receivedBy } from "@/lib/tokenHolds/holdLedger";
import { creatorTipAssetId, isCreatorTokenTip } from "./creatorTokenTips";

export interface AssetDiscovery { id: string; userId: string; symbol: string; amount: number; text: string; at: number }

/** How long a discovery waits for the token's own chain to say its name. */
const NAME_WAIT_MS = 4_000;
/** Peers replay transfers in bursts: read the ledger once for each burst. */
const GATHER_MS = 250;
/** `notifications-updated` covers a transfer that arrived inside a peer's block, `user-login` a session restored late. */
const EVENTS = ["user-login", "blockchain-transaction", "creator-vault-update", CUSTOM_TOKENS_EVENT, "notifications-updated"];

// ── What this member already knows ──────────────────────────────────────

/** Asset id → how many transfers of it had arrived when it was last seen in the wallet. */
type Known = Record<string, number>;
const KEY = (uid: string) => networkScoped(`swarm-known-assets:${uid}`);

function readKnown(uid: string): Known | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY(uid)) ?? "null");
    return v && typeof v === "object" && !Array.isArray(v) ? v as Known : null;
  } catch { return null; }
}

// ── Discoveries of this visit, for the chat ─────────────────────────────

let discoveries: readonly AssetDiscovery[] = [];
const listeners = new Set<() => void>();
export const listDiscoveries = (): readonly AssetDiscovery[] => discoveries;
export function subscribeDiscoveries(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

async function announce(uid: string, assetId: string, receipts: number, symbol: string, amount: number, kind: string): Promise<void> {
  const held = `${amount.toLocaleString(undefined, { maximumFractionDigits: 8 })} ${symbol}`;
  const text = `You discovered a new asset: ${symbol}, a ${kind}. It has been added to your wallet, and you hold ${held}.`;
  const id = `asset-discovered:${uid}:${assetId}:${receipts}`;
  if (discoveries.some((d) => d.id === id)) return;
  discoveries = [...discoveries, { id, userId: uid, symbol, amount, text, at: Date.now() }];
  listeners.forEach((fn) => fn());
  if (await get("notifications", id)) return;
  await put("notifications", {
    id, userId: uid, type: "system", triggeredBy: "system", triggeredByName: "Infinity",
    title: `You discovered ${symbol}!`, content: `This ${kind} has been added to your wallet. You hold ${held}.`,
    link: "/wallet", linkLabel: "Open wallet", read: false, createdAt: new Date().toISOString(),
  } satisfies Notification);
  window.dispatchEvent(new CustomEvent("notifications-updated", { detail: { userId: uid } }));
}

// ── Discovering ─────────────────────────────────────────────────────────

/** The name the token's contract gives, which a sender can't make up; null when its chain doesn't answer in time. */
async function contractName(address: string, network: "mintme" | "ethereum"): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), NAME_WAIT_MS); });
  const read = await Promise.race([readTokenMetadataPublic(address, undefined, network).catch(() => null), late]);
  clearTimeout(timer);
  return read?.symbol && isValidSymbol(read.symbol) ? read.symbol.toUpperCase() : null;
}

/** Add and announce every asset given to `uid` that their wallet doesn't have yet. Returns how many. */
export async function discoverAssets(uid: string): Promise<number> {
  const chain = getSwarmChain();
  await Promise.all([chain.whenReady(), hydrateCustomTokens(uid)]);
  const receipts = new Map<string, number>();
  const tokens = new Map<string, { ref: string; ticker: string; decimals: number }>();
  for (const tx of receivedBy(chain, uid)) {
    if (tx.from === uid) continue;
    const ref = customTipRef(tx);
    const assetId = ref ? customTipAssetId(ref) : isCreatorTokenTip(tx) && tx.tokenId ? creatorTipAssetId(tx.tokenId) : null;
    if (!assetId) continue;
    receipts.set(assetId, (receipts.get(assetId) ?? 0) + 1);
    if (ref) tokens.set(assetId, { ref, ticker: String(tx.meta?.ticker ?? "").trim().toUpperCase(), decimals: Number(tx.meta?.decimals) });
  }
  const before = readKnown(uid);
  const known: Known = { ...before };
  const news: Array<() => Promise<void>> = [];

  for (const [assetId, t] of tokens) {
    const count = receipts.get(assetId)!;
    const listed = () => listCustomTokens(uid).some((x) => customTokenRef(x) === t.ref);
    // One that was deleted stays away until more of it arrives.
    if (!listed()) {
      const token = parseTokenRef(t.ref);
      if (!token || count <= (known[assetId] ?? 0) || !(getRecordedTokenBalance(uid, t.ref) > 0)) continue;
      const symbol = await contractName(token.contract, token.network) ?? (isValidSymbol(t.ticker) ? t.ticker : "TOKEN");
      // The member may have added it by hand while its chain was asked.
      if (!listed()) {
        // Its decimals are proven: the ledger refuses a transfer with any other.
        addCustomToken(uid, { address: token.contract, symbol, decimals: t.decimals, ...(token.network === "mintme" ? {} : { network: token.network }) });
        news.push(() => announce(uid, assetId, count, symbol, getRecordedTokenBalance(uid, t.ref), `${TOKEN_NETWORKS[token.network].label} token`));
      }
    }
    known[assetId] = count;
  }

  for (const h of await getUserProfileTokenHoldings(uid)) {
    const assetId = creatorTipAssetId(h.tokenId);
    if (assetId in known || !(h.amount > 0)) continue;
    const count = receipts.get(assetId) ?? 0;
    known[assetId] = count;
    // What was already held at the first look, bought or made here is no discovery.
    if (before && count > 0) news.push(() => announce(uid, assetId, count, h.ticker, h.amount, "creator token"));
  }

  const next = JSON.stringify(known);
  if (!before || next !== JSON.stringify(before)) {
    try { localStorage.setItem(KEY(uid), next); } catch { /* looked at again next time */ }
  }
  for (const tell of news) await tell();
  return news.length;
}

/** Look for new assets for as long as the app is open. */
export function startAssetDiscovery(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  const look = async () => {
    timer = undefined;
    if (running) { again = true; return; }
    const uid = getCurrentUser()?.id;
    if (!uid || stopped) return;
    running = true;
    try { await discoverAssets(uid); } catch (err) { console.warn("[Asset discovery] will look again:", err); }
    running = false;
    if (again) { again = false; soon(); }
  };
  const soon = () => { if (!stopped) timer ??= setTimeout(() => void look(), GATHER_MS); };
  for (const e of EVENTS) window.addEventListener(e, soon);
  soon();
  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const e of EVENTS) window.removeEventListener(e, soon);
  };
}

/** Test hook. */
export function _resetDiscoveriesForTest(): void { discoveries = []; }
