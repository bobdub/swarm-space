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
import { addCustomToken, customTokenRef, getRecordedTokenBalance, hydrateCustomTokens, isValidSymbol, listCustomTokens, removeCustomToken, CUSTOM_TOKENS_EVENT } from "../deposits/customTokens";
import { customTipAssetId, customTipRef } from "../deposits/customTokenTips";
import { readTokenMetadataPublic } from "../deposits/nativeTokenImport";
import { parseTokenRef, TOKEN_NETWORKS } from "../deposits/tokenNetworks";
import { getUserProfileTokenHoldings } from "../profileTokenBalance";
import { receivedBy } from "@/lib/tokenHolds/holdLedger";
import { creatorTipAssetId, isCreatorTokenTip } from "./creatorTokenTips";

export interface AssetDiscovery { id: string; userId: string; symbol: string; amount: number; text: string; at: number;
  /** An imported token, which can be rejected. Creator tokens have none. */
  ref?: string }

/** How long a discovery waits for the token's own chain to say its name. */
const NAME_WAIT_MS = 4_000;
/** Peers replay transfers in bursts: read the ledger once for each burst. */
const GATHER_MS = 250;

// ── What this member already knows, and what they want ───────────────────

const KNOWN = (uid: string) => networkScoped(`swarm-known-assets:${uid}`);
const OFF = (uid: string) => networkScoped(`swarm-asset-discovery-off:${uid}`);
export const DISCOVERY_SETTING_EVENT = "swarm-asset-discovery-setting";

/**
 * Every asset that has been in this wallet on this device. An imported token
 * that is known but no longer listed was deleted: its owner rejected it, so it
 * is never added by itself again.
 */
function readKnown(uid: string): Set<string> | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KNOWN(uid)) ?? "null");
    return Array.isArray(v) ? new Set(v.map(String)) : null;
  } catch { return null; }
}
function saveKnown(uid: string, known: ReadonlySet<string>): void {
  try { localStorage.setItem(KNOWN(uid), JSON.stringify([...known])); } catch { /* looked at again next time */ }
}

/** Do new assets join this member's wallet by themselves? On unless they switched it off on this device. */
export function isAutoAddOn(uid: string): boolean {
  try { return localStorage.getItem(OFF(uid)) === null; } catch { return true; }
}
export function setAutoAdd(uid: string, on: boolean): void {
  try { if (on) localStorage.removeItem(OFF(uid)); else localStorage.setItem(OFF(uid), "1"); } catch { /* stays as it was */ }
  window.dispatchEvent(new Event(DISCOVERY_SETTING_EVENT));
}

/** Take a token out of the wallet for good. What is held stays on the ledger, and it can be added back by hand. */
export function rejectToken(uid: string, ref: string): void {
  const assetId = customTipAssetId(ref);
  // Without a first look nothing is known yet, and saying otherwise would announce every creator token already held.
  const known = readKnown(uid);
  if (known) saveKnown(uid, known.add(assetId));
  removeCustomToken(uid, ref);
  discoveries = discoveries.filter((d) => d.ref !== ref || d.userId !== uid);
  listeners.forEach((fn) => fn());
}

// ── Discoveries of this visit, for the chat ─────────────────────────────

let discoveries: readonly AssetDiscovery[] = [];
const listeners = new Set<() => void>();
export const listDiscoveries = (): readonly AssetDiscovery[] => discoveries;
export function subscribeDiscoveries(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

async function announce(uid: string, assetId: string, symbol: string, amount: number, kind: string, ref?: string): Promise<void> {
  const held = `${amount.toLocaleString(undefined, { maximumFractionDigits: 8 })} ${symbol}`;
  const text = `You discovered a new asset: ${symbol}, a ${kind}. It has been added to your wallet, and you hold ${held}.`;
  const id = `asset-discovered:${uid}:${assetId}`;
  if (discoveries.some((d) => d.id === id)) return;
  discoveries = [...discoveries, { id, userId: uid, symbol, amount, text, at: Date.now(), ref }];
  listeners.forEach((fn) => fn());
  if (await get("notifications", id)) return;
  await put("notifications", {
    id, userId: uid, type: "system", triggeredBy: "system", triggeredByName: "Infinity",
    title: `You discovered ${symbol}!`, content: `This ${kind} has been added to your wallet. You hold ${held}.${ref ? " If you don't want it, delete it in your wallet and it won't be added again." : ""}`,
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

export interface ReceivedToken { ref: string; symbol: string; decimals: number; amount: number }

/** Imported tokens this member was given and holds, but does not have in the wallet. */
export function listUnaddedTokens(uid: string): ReceivedToken[] {
  if (!uid) return [];
  const listed = new Set(listCustomTokens(uid).map(customTokenRef));
  const found = new Map<string, Omit<ReceivedToken, "amount">>();
  for (const tx of receivedBy(getSwarmChain(), uid)) {
    const ref = tx.from === uid ? null : customTipRef(tx);
    if (!ref || listed.has(ref)) continue;
    const ticker = String(tx.meta?.ticker ?? "").trim().toUpperCase();
    // Its decimals are proven: the ledger refuses a transfer with any other.
    found.set(ref, { ref, symbol: isValidSymbol(ticker) ? ticker : "TOKEN", decimals: Number(tx.meta?.decimals) });
  }
  return [...found.values()].map((t) => ({ ...t, amount: getRecordedTokenBalance(uid, t.ref) })).filter((t) => t.amount > 0);
}

/** Put a received token in the wallet. `wanted` is asked again after its chain was, for a choice made meanwhile. */
export async function addReceivedToken(uid: string, t: ReceivedToken, wanted: () => boolean = () => true): Promise<string | null> {
  const token = parseTokenRef(t.ref);
  if (!token) return null;
  const symbol = await contractName(token.contract, token.network) ?? t.symbol;
  if (!wanted() || listCustomTokens(uid).some((x) => customTokenRef(x) === t.ref)) return null;
  addCustomToken(uid, { address: token.contract, symbol, decimals: t.decimals, ...(token.network === "mintme" ? {} : { network: token.network }) });
  return symbol;
}

const hydrated = new Set<string>();

/** Add and announce every asset given to `uid` that their wallet doesn't have yet. Returns how many. */
export async function discoverAssets(uid: string): Promise<number> {
  const chain = getSwarmChain();
  await chain.whenReady();
  // Once only: the durable copy lags behind, so reading it again could bring back a token just deleted.
  if (!hydrated.has(uid)) { await hydrateCustomTokens(uid); hydrated.add(uid); }
  const first = readKnown(uid) === null;
  /** Reads what is known afresh, because a token may be rejected while this waits. */
  const learn = (ids: string[]) => {
    const known = readKnown(uid) ?? new Set<string>();
    const size = known.size;
    ids.forEach((id) => known.add(id));
    if (known.size > size || readKnown(uid) === null) saveKnown(uid, known);
  };
  learn(listCustomTokens(uid).map((t) => customTipAssetId(customTokenRef(t))));
  let found = 0;

  for (const t of listUnaddedTokens(uid)) {
    const assetId = customTipAssetId(t.ref);
    const wanted = () => isAutoAddOn(uid) && !readKnown(uid)?.has(assetId);
    if (!wanted()) continue;
    const symbol = await addReceivedToken(uid, t, wanted);
    if (!symbol) continue;
    learn([assetId]);
    await announce(uid, assetId, symbol, t.amount, `${TOKEN_NETWORKS[parseTokenRef(t.ref)!.network].label} token`, t.ref);
    found++;
  }

  const given = new Set(receivedBy(chain, uid).filter((tx) => tx.from !== uid && isCreatorTokenTip(tx)).map((tx) => creatorTipAssetId(tx.tokenId!)));
  for (const h of await getUserProfileTokenHoldings(uid)) {
    const assetId = creatorTipAssetId(h.tokenId);
    if (!(h.amount > 0) || readKnown(uid)?.has(assetId)) continue;
    learn([assetId]);
    // What was already held at the first look, bought or made here is no discovery.
    if (first || !given.has(assetId) || !isAutoAddOn(uid)) continue;
    await announce(uid, assetId, h.ticker, h.amount, "creator token");
    found++;
  }
  return found;
}

/** `notifications-updated` covers a transfer that arrived inside a peer's block, `user-login` a session restored late. */
const EVENTS = ["user-login", DISCOVERY_SETTING_EVENT, "blockchain-transaction", "creator-vault-update", CUSTOM_TOKENS_EVENT, "notifications-updated"];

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
