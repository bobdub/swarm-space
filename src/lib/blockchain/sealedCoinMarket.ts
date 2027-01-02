/**
 * Selling sealed coins (rules and price: `sealedCoinLedger.ts`).
 *
 * A coin on sale stays on its seller's device, vaulted under its escrow, with
 * its SWARM locked on the ledger. `settleSealedCoins` runs whenever the ledger
 * moves and takes the steps that are this member's to take: release a coin to
 * the first buyer who paid its price, ask peers for a coin that was bought,
 * pay for one once its data is here, and take back what is no longer needed.
 *
 * What travels is what is engraved: text, details and pointers to files, never
 * file keys. The files themselves come from the swarm, as for any post.
 */
import { assertNotCitizenCoin } from "@/lib/agents/citizenship/boundCoin";
import { waitToShare } from "@/lib/p2p/backgroundSharing";
import { networkNow } from "@/lib/time/networkClock";
import { networkIso } from "@/lib/time/networkStamp";
import { getCachedPrivateKey, getCurrentUser } from "../auth";
import { get, getAll, put, remove } from "../store";
import { canonical } from "./cellChain/roster";
import { getSwarmChain } from "./chain";
import { computeMarketTier } from "./coinMarket";
import { withEngravingLock } from "./contentPayload";
import { generateTokenId, generateTransactionId } from "./crypto";
import { ENGRAVING_CAPACITY_BYTES, engravingTier } from "./engravingTiers";
import { ENTRY_PROOF_CUTOFF_MS } from "./issuance";
import { recordEntry } from "./memberSignature";
import { networkScoped } from "./network";
import { confirmedVaultTotals, vaultPool } from "./poolLedger";
import {
  isSealedCoinExit, SALE_ESCROW_PREFIX, SEALED_COIN_ORDER, SEALED_COIN_SALE, SEALED_COIN_SWARM,
  newSealedCoinFold, sealedCoinPrice, stepSealedCoins, weightOnSale, wonCoin,
  type SealedCoinFold, type SealedCoinMarket, type SealedCoinOrder, type SealedCoinSale,
} from "./sealedCoinLedger";
import { getSwarmBalance, swarmSpendProblem } from "./token";
import { COIN_MAX_WEIGHT, type CoinPayloadEntry, type SwarmCoin, type SwarmTransaction } from "./types";
import { isWeightedCoin } from "./weightedCoin";

const COINS = "swarmCoins";
export const SEALED_COIN_CHANNEL = networkScoped("sealed-coin");
export const SEALED_COIN_EVENT = "sealed-coin-market-update";
/** Before this, peers don't yet check what leaves a sale escrow. */
export const SEALED_COIN_SALES_OPEN_MS = ENTRY_PROOF_CUTOFF_MS;

const escrowOf = (id: string) => `${SALE_ESCROW_PREFIX}${id}`;
const announce = () => { if (typeof window !== "undefined") for (const name of [SEALED_COIN_EVENT, "coin-engraving-update"]) window.dispatchEvent(new Event(name)); };

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What a coin's engraving adds up to, or null when its files aren't sized as their pointers say. */
async function fingerprint(entries: CoinPayloadEntry[]): Promise<Pick<SealedCoinSale, "bytes" | "entries" | "merkleRoot" | "recordHash"> | null> {
  let bytes = 0;
  for (const e of entries) {
    const files = e.media ?? [];
    for (const m of files) if (await sha256Hex(`${m.fileId}:${m.sizeBytes}:${m.chunks.join(",")}`) !== m.contentHash) return null;
    if (!Number.isInteger(e.sizeBytes) || files.reduce((sum, m) => sum + m.sizeBytes, 0) > e.sizeBytes) return null;
    bytes += e.sizeBytes;
  }
  return { bytes, entries: entries.length, merkleRoot: await sha256Hex(entries.map((e) => e.hash).join("")), recordHash: await sha256Hex(canonical(entries)) };
}

/**
 * The market as of the last block, kept keyed by the tip's hash and carried on
 * from there as blocks are appended. A fork (the kept tip no longer in place)
 * is read again from the start.
 */
const folds = new WeakMap<object, { length: number; tip: string; fold: SealedCoinFold }>();
function marketNow(chain: ReturnType<typeof getSwarmChain>): SealedCoinMarket {
  const blocks = chain.getChain();
  const kept = folds.get(chain);
  const resume = !!kept && blocks.length >= kept.length && blocks[kept.length - 1]?.hash === kept.tip;
  const fold = resume ? kept.fold : newSealedCoinFold();
  for (let b = resume ? kept.length : 0; b < blocks.length; b++) for (const tx of blocks[b].transactions ?? []) stepSealedCoins(fold, tx);
  const tip = blocks[blocks.length - 1]?.hash;
  if (tip) folds.set(chain, { length: blocks.length, tip, fold });
  return fold.market;
}

async function readyMarket(): Promise<{ chain: ReturnType<typeof getSwarmChain>; market: SealedCoinMarket; leaving: Set<string> }> {
  const chain = getSwarmChain();
  await chain.whenReady();
  // Exits this device already wrote and that wait for a block.
  const leaving = new Set(chain.getPendingTransactions().filter(isSealedCoinExit).map((tx) => tx.from));
  return { chain, market: marketNow(chain), leaving };
}

async function record(tx: Pick<SwarmTransaction, "type" | "from" | "to" | "amount" | "meta">): Promise<void> {
  const chain = getSwarmChain();
  const entry = await recordEntry(chain, {
    ...tx, id: generateTransactionId(), timestamp: networkIso(), signature: "", publicKey: getCurrentUser()?.id ?? "", nonce: Date.now(), fee: 0,
  });
  if (!chain.hasTransaction(entry.id)) throw new Error("The ledger didn't take this entry. Nothing was moved.");
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("blockchain-transaction", { detail: entry }));
}

/** The member must be signed in and unlocked before anything is locked up. */
async function assertCanTrade(userId: string): Promise<void> {
  if (networkNow() < SEALED_COIN_SALES_OPEN_MS) throw new Error("Sealed coins can be sold from 5 January 2027.");
  if (!userId || getCurrentUser()?.id !== userId) throw new Error("Sign in to trade sealed coins.");
  if (!await getCachedPrivateKey()) throw new Error("Your wallet is locked. Sign in again to unlock it; nothing was moved.");
}

// ── What a screen shows ──────────────────────────────────────────────

export interface SealedCoinOffer extends SealedCoinSale { price: number }
export interface SealedCoinView {
  /** Coins anyone can buy now. */
  offers: SealedCoinOffer[];
  /** This member's orders that aren't finished, and the coin each is for. */
  orders: { order: SealedCoinOrder; sale?: SealedCoinSale; won: boolean }[];
  /** This member's coins on sale, or sold and waiting to be paid. */
  mine: { sale: SealedCoinSale; order?: SealedCoinOrder; price: number }[];
  /** Escrows with an entry from this device that isn't in a block yet. */
  leaving: Set<string>;
  /** Coins this member paid for, and coins they put on sale, that aren't in a block yet. */
  buying: Set<string>;
  listing: { id: string; bytes: number }[];
}

export async function getSealedCoinView(userId: string): Promise<SealedCoinView> {
  const { chain, market, leaving } = await readyMarket();
  const pool = vaultPool(confirmedVaultTotals(chain));
  const held = weightOnSale(market);
  const priceOf = (s: SealedCoinSale) => sealedCoinPrice(pool, s.bytes, held);
  const sales = [...market.sales.values()];
  const waits = chain.getPendingTransactions().filter((tx) => tx.type === "coin_market_list" && tx.from === userId);
  return {
    offers: sales.filter((s) => s.state === "open" && s.seller !== userId).map((s) => ({ ...s, price: priceOf(s) })),
    orders: [...market.orders.values()].filter((o) => o.buyer === userId && o.state === "open")
      .map((order) => ({ order, sale: market.sales.get(order.saleId), won: wonCoin(market, order) })),
    mine: sales.filter((s) => s.seller === userId).map((sale) => ({ sale, order: market.orders.get(sale.orderId ?? ""), price: priceOf(sale) }))
      .filter(({ sale, order }) => sale.state === "open" || order?.state === "open"),
    leaving,
    buying: new Set(waits.filter((tx) => tx.meta?.kind === SEALED_COIN_ORDER).map((tx) => String(tx.meta?.saleId))),
    listing: waits.filter((tx) => tx.meta?.kind === SEALED_COIN_SALE).map((tx) => ({ id: String(tx.meta?.listingId), bytes: Number(tx.meta?.bytes) })),
  };
}

/** What a sealed coin of this size would be priced at once it is on sale. */
export async function quoteSealedCoin(bytes: number): Promise<number> {
  const { chain, market } = await readyMarket();
  return sealedCoinPrice(vaultPool(confirmedVaultTotals(chain)), bytes, weightOnSale(market) + bytes);
}

// ── Selling ──────────────────────────────────────────────────────────

/** A listing this tab can't see may wait in another one, so its coin isn't given back at once. */
const LISTING_LOST_MS = 30 * 60_000;

const shelved = (coin: SwarmCoin, saleId: string): SwarmCoin => ({
  ...coin, status: "vaulted", locked: true, vaultAddress: escrowOf(saleId),
  custodyChain: [...(coin.custodyChain ?? []), { at: new Date().toISOString(), from: coin.ownerId, to: escrowOf(saleId), reason: "On sale in the SWARM Market" }],
});
const shelvedAt = (coin: SwarmCoin): number => Date.parse(coin.custodyChain?.filter((c) => c.to === coin.vaultAddress).pop()?.at ?? "") || 0;

export async function sellSealedCoin(userId: string, coinId: string): Promise<string> {
  await assertCanTrade(userId);
  return withEngravingLock(userId, async () => {
    const coin = await get<SwarmCoin>(COINS, coinId);
    assertNotCitizenCoin(coin);
    if (!coin || coin.ownerId !== userId) throw new Error("This coin isn't in your wallet.");
    if (coin.status !== "wallet" || coin.locked || coin.vaultAddress || !isWeightedCoin(coin) || !coin.payloadEntries?.length) throw new Error("Only a sealed coin in your wallet can be sold.");
    if (coin.wrappedTokens?.length || coin.wrappedChat || coin.wrappedGame || coin.wrappedChemicals?.length) throw new Error("This coin carries more than its engraving. Take that out first.");
    const print = await fingerprint(coin.payloadEntries);
    if (!print) throw new Error("This coin's record of its files doesn't add up, so a buyer couldn't check it.");
    const short = await swarmSpendProblem(userId, SEALED_COIN_SWARM, "moved");
    if (short) throw new Error(`Selling a sealed coin locks the 1 SWARM in it. ${short}`);
    const { chain, market } = await readyMarket();
    const tier = computeMarketTier(vaultPool(confirmedVaultTotals(chain)));
    const waiting = chain.getPendingTransactions().filter((tx) => tx.type === "coin_market_list" && tx.from === userId && tx.meta?.kind === SEALED_COIN_SALE).length;
    const open = [...market.sales.values()].filter((s) => s.seller === userId && s.state === "open").length + waiting;
    if (open >= tier.maxOpenListings) throw new Error(`You can have ${tier.maxOpenListings} on sale at once while the community pool is at its ${tier.label} tier.`);

    const id = generateTokenId();
    // Vaulted first: a coin on the ledger's shelf is never also spendable here.
    await put(COINS, shelved(coin, id));
    try {
      await record({ type: "coin_market_list", from: userId, to: escrowOf(id), amount: SEALED_COIN_SWARM, meta: { listingId: id, kind: SEALED_COIN_SALE, coinId, ...print, tier: engravingTier(print.bytes) } });
    } catch (error) {
      await put(COINS, coin);
      throw error;
    }
    announce();
    return id;
  });
}

const leave = (type: "coin_market_settle" | "coin_market_cancel", kind: string, id: string, to: string, amount: number, extra: Record<string, unknown> = {}) =>
  record({ type, from: escrowOf(id), to, amount, meta: { listingId: id, kind, ...extra } });

/** Take a coin off sale. It comes back to the wallet once the entry is in a block. */
export async function withdrawSealedCoin(userId: string, saleId: string): Promise<void> {
  await assertCanTrade(userId);
  const { market, leaving } = await readyMarket();
  const sale = market.sales.get(saleId);
  if (!sale || sale.seller !== userId || sale.state !== "open" || leaving.has(escrowOf(saleId))) throw new Error("This coin is no longer on sale.");
  await leave("coin_market_cancel", SEALED_COIN_SALE, saleId, userId, SEALED_COIN_SWARM, { tier: engravingTier(sale.bytes) });
  announce();
}

/** The seller hands a buyer's price back, when the coin's data can't reach them. */
export async function refundSealedCoin(userId: string, saleId: string): Promise<void> {
  await assertCanTrade(userId);
  const { market, leaving } = await readyMarket();
  const sale = market.sales.get(saleId);
  const order = market.orders.get(sale?.orderId ?? "");
  if (!sale || sale.seller !== userId || !order || order.state !== "open" || !wonCoin(market, order) || leaving.has(escrowOf(order.id))) throw new Error("There is no payment waiting for this coin.");
  await leave("coin_market_cancel", SEALED_COIN_ORDER, order.id, order.buyer, order.price, { saleId });
  announce();
}

// ── Buying ───────────────────────────────────────────────────────────

export async function buySealedCoin(userId: string, saleId: string, agreedPrice: number): Promise<string> {
  await assertCanTrade(userId);
  const { chain, market } = await readyMarket();
  const sale = market.sales.get(saleId);
  if (!sale || sale.state !== "open") throw new Error("This coin is no longer on sale. Nothing was charged.");
  if (sale.seller === userId) throw new Error("This is your own coin.");
  const already = [...market.orders.values()].some((o) => o.buyer === userId && o.saleId === saleId && o.state === "open")
    || chain.getPendingTransactions().some((tx) => tx.type === "coin_market_list" && tx.from === userId && tx.meta?.saleId === saleId);
  if (already) throw new Error("You have already paid for this coin. It is on its way.");
  const price = sealedCoinPrice(vaultPool(confirmedVaultTotals(chain)), sale.bytes, weightOnSale(market));
  if (price > agreedPrice * 1.01) throw new Error(`The price moved to ${price} SWARM. Nothing was charged.`);
  if (await getSwarmBalance(userId) < price) throw new Error(await swarmSpendProblem(userId, price, "charged") ?? "Not enough SWARM. Nothing was charged.");
  const id = generateTokenId();
  await record({ type: "coin_market_list", from: userId, to: escrowOf(id), amount: price, meta: { listingId: id, kind: SEALED_COIN_ORDER, saleId } });
  announce();
  return id;
}

/** Take the price back while the coin hasn't been released. */
export async function cancelSealedCoinOrder(userId: string, orderId: string): Promise<void> {
  await assertCanTrade(userId);
  const { market, leaving } = await readyMarket();
  const order = market.orders.get(orderId);
  if (!order || order.buyer !== userId || order.state !== "open" || wonCoin(market, order) || leaving.has(escrowOf(orderId))) throw new Error("This order can't be taken back any more.");
  await leave("coin_market_cancel", SEALED_COIN_ORDER, orderId, userId, order.price, { saleId: order.saleId });
  announce();
}

// ── The steps that follow the ledger ─────────────────────────────────

interface Transport {
  getConnectedPeerIds(): string[];
  send(channel: string, peerId: string, payload: unknown): Promise<boolean> | boolean;
  onMessage(channel: string, handler: (peerId: string, payload: unknown) => void): () => void;
}
let transport: Transport | null = null;

async function tell(userId: string, title: string, content: string): Promise<void> {
  try {
    const { notifySystem } = await import("../notifications");
    await notifySystem({ userId, type: "system", title, content, link: "/wallet?tab=market", linkLabel: "Open the market" });
  } catch { /* the market screen shows it too */ }
}

let settling: Promise<void> | null = null;
let again = false;

/** Take every step that is this member's to take. Safe to call at any time. */
export function settleSealedCoins(userId: string): Promise<void> {
  if (settling) { again = true; return settling; }
  settling = (async () => {
    do { again = false; await settle(userId); } while (again);
  })().finally(() => { settling = null; });
  return settling;
}

async function settle(userId: string): Promise<void> {
  if (!userId || getCurrentUser()?.id !== userId || !await getCachedPrivateKey()) return;
  let moved = false;
  const paid: number[] = [];

  await withEngravingLock(userId, async () => {
    // Read inside the lock: a coin may have gone on sale while this waited for it.
    const { chain, market } = await readyMarket();
    const listed = new Set(chain.getPendingTransactions().filter((tx) => tx.type === "coin_market_list").map((tx) => tx.to));
    for (const sale of market.sales.values()) {
      if (sale.seller !== userId || sale.state !== "open") continue;
      // On sale by the ledger, so on the shelf here too, whatever took it down.
      const coin = await get<SwarmCoin>(COINS, sale.coinId);
      if (coin?.ownerId === userId && coin.status === "wallet" && isWeightedCoin(coin) && coin.creatorProof?.merkleRoot === sale.merkleRoot) {
        await put(COINS, shelved(coin, sale.id));
        moved = true;
      }
    }
    for (const coin of await getAll<SwarmCoin>(COINS)) {
      if (coin.ownerId !== userId || coin.status !== "vaulted" || !coin.vaultAddress?.startsWith(SALE_ESCROW_PREFIX)) continue;
      const sale = market.sales.get(coin.vaultAddress.slice(SALE_ESCROW_PREFIX.length));
      const order = market.orders.get(sale?.orderId ?? "");
      if (sale?.state === "sold") {
        // Kept until it is paid for, so it can be handed over again.
        if (order && order.state !== "open") {
          await remove(COINS, coin.coinId);
          if (order.state === "paid") paid.push(order.price);
          moved = true;
        }
      } else if (sale?.state === "withdrawn" || (!sale && !listed.has(coin.vaultAddress) && Date.now() - shelvedAt(coin) > LISTING_LOST_MS)) {
        const { vaultAddress: _sale, locked: _locked, ...rest } = coin;
        void _sale; void _locked;
        await put(COINS, { ...rest, status: "wallet" } satisfies SwarmCoin);
        moved = true;
      }
    }
  });

  for (const price of paid) await tell(userId, "You were paid for your sealed coin", `It reached its buyer, and ${price} SWARM is in your wallet.`);

  const { market, leaving } = await readyMarket();
  for (const sale of market.sales.values()) {
    if (sale.seller !== userId || sale.state !== "open" || leaving.has(escrowOf(sale.id))) continue;
    const order = [...market.orders.values()].find((o) => o.saleId === sale.id && o.state === "open" && o.fair);
    // Only the device that holds the coin can hand it over.
    if (!order || (await get<SwarmCoin>(COINS, sale.coinId))?.vaultAddress !== escrowOf(sale.id)) continue;
    await leave("coin_market_settle", SEALED_COIN_SALE, sale.id, order.buyer, SEALED_COIN_SWARM, { orderId: order.id, tier: engravingTier(sale.bytes) });
    await tell(userId, "Your sealed coin was bought", `${order.price} SWARM is locked for it and is paid to you when the coin arrives. Keep this device online until then.`);
    moved = true;
  }

  for (const order of market.orders.values()) {
    if (order.buyer !== userId || order.state !== "open" || leaving.has(escrowOf(order.id))) continue;
    const sale = market.sales.get(order.saleId);
    if (wonCoin(market, order)) {
      if (await get<SwarmCoin>(COINS, boughtCoinId(order.saleId))) { await pay(order, sale!); moved = true; }
      else askPeers(order.saleId);
    } else if (sale?.state !== "open") {
      await leave("coin_market_cancel", SEALED_COIN_ORDER, order.id, userId, order.price, { saleId: order.saleId });
      await tell(userId, "A sealed coin went to someone else", `Your ${order.price} SWARM is coming back.`);
      moved = true;
    }
  }
  if (moved) announce();
}

/** Two sellers' coins can share an id ("mined:…"), so a bought one is named by its sale. */
const boughtCoinId = (saleId: string) => `bought:${saleId}`;
const pay = (order: SealedCoinOrder, sale: SealedCoinSale) =>
  leave("coin_market_settle", SEALED_COIN_ORDER, order.id, sale.seller, order.price, { saleId: sale.id });

type Parcel = { t: "coin"; saleId: string; entries: CoinPayloadEntry[]; sealedAt?: string };
type Message = { t: "want"; saleId: string } | Parcel;

/**
 * Buyer and seller may only know each other through other members, so whoever
 * is asked for a sold coin asks on, and passes the answer back. A parcel is
 * checked against the ledger at every step, so nobody on the way can change it.
 */
const waiting = new Map<string, Set<string>>();
const askedAt = new Map<string, number>();
const passing = new Map<string, Parcel>();
const ASK_AGAIN_MS = 20_000;
const MAX_PASSING = 16;

function askPeers(saleId: string, except?: string): void {
  for (const peer of transport?.getConnectedPeerIds() ?? []) {
    if (peer !== except) void transport?.send(SEALED_COIN_CHANNEL, peer, { t: "want", saleId } satisfies Message);
  }
}

/** A coin's data is sent as files are. Who gets nothing asks again. */
async function hand(peerId: string, parcel: Parcel): Promise<void> {
  if (await waitToShare(JSON.stringify(parcel))) await transport?.send(SEALED_COIN_CHANNEL, peerId, parcel);
}

export async function onSealedCoinMessage(peerId: string, payload: unknown): Promise<void> {
  const m = payload as Message | null;
  if (typeof m?.saleId !== "string" || (m.t !== "want" && m.t !== "coin")) return;
  const userId = getCurrentUser()?.id;
  const { market, leaving } = await readyMarket();
  const sale = market.sales.get(m.saleId);
  const order = market.orders.get(sale?.orderId ?? "");
  // Its data goes out once it is sold, never before, and only until it is paid for.
  if (sale?.state !== "sold" || order?.state !== "open") return;

  if (m.t === "want") {
    const coin = sale.seller === userId ? await get<SwarmCoin>(COINS, sale.coinId) : undefined;
    const parcel: Parcel | undefined = coin?.vaultAddress === escrowOf(sale.id) && coin.payloadEntries
      ? { t: "coin", saleId: sale.id, entries: coin.payloadEntries, sealedAt: coin.creatorProof?.sealedAt } : passing.get(sale.id);
    if (parcel) { await hand(peerId, parcel); return; }
    waiting.set(sale.id, (waiting.get(sale.id) ?? new Set()).add(peerId));
    // Asked once in a while however many ask, so a question never circles.
    if (Date.now() - (askedAt.get(sale.id) ?? 0) < ASK_AGAIN_MS) return;
    askedAt.set(sale.id, Date.now());
    askPeers(sale.id, peerId);
    return;
  }

  if (!Array.isArray(m.entries) || passing.has(sale.id)) return;
  const print = await fingerprint(m.entries).catch(() => null);
  if (!print || print.recordHash !== sale.recordHash || print.merkleRoot !== sale.merkleRoot || print.bytes !== sale.bytes || print.entries !== sale.entries) {
    console.warn("[SealedCoins] What arrived isn't what was put on sale; not taken.");
    return;
  }
  const askers = waiting.get(sale.id);
  if (askers) {
    waiting.delete(sale.id);
    passing.set(sale.id, m);
    if (passing.size > MAX_PASSING) passing.delete(passing.keys().next().value!);
    for (const asker of askers) if (asker !== peerId) await hand(asker, m);
  }
  if (!userId || sale.buyer !== userId) return;
  const coinId = boughtCoinId(sale.id);
  const fresh = await withEngravingLock(userId, async () => {
    if (await get<SwarmCoin>(COINS, coinId)) return false;
    const at = new Date().toISOString();
    const sealedAt = typeof m.sealedAt === "string" && Number.isFinite(Date.parse(m.sealedAt)) ? m.sealedAt : sale.at;
    await put(COINS, {
      coinId, ownerId: userId, status: "wallet", weight: 0, maxWeight: COIN_MAX_WEIGHT, wrappedTokens: [], minedAt: sealedAt,
      fillState: "sealed", fill: 1, sealedAt, payloadEntries: m.entries, sealBytes: sale.bytes,
      creatorProof: { version: 1, sealedAt, payloadBytes: sale.bytes, merkleRoot: sale.merkleRoot, tier: engravingTier(sale.bytes), capacityBytes: ENGRAVING_CAPACITY_BYTES },
      custodyChain: [{ at, from: sale.seller, to: userId, reason: "Bought in the SWARM Market" }],
    } satisfies SwarmCoin);
    return true;
  });
  if (!fresh) return;
  if (!leaving.has(escrowOf(order.id))) void settleSealedCoins(userId);
  await tell(userId, "Your sealed coin has arrived", `${order.price} SWARM now goes to its seller.`);
  announce();
}

export function startSealedCoinMarket(mesh: Transport): () => void {
  transport = mesh;
  const unsub = mesh.onMessage(SEALED_COIN_CHANNEL, (peerId, payload) => { void onSealedCoinMessage(peerId, payload).catch(() => { /* bad message: dropped */ }); });
  const look = () => {
    const me = getCurrentUser()?.id;
    if (me && networkNow() >= SEALED_COIN_SALES_OPEN_MS) void settleSealedCoins(me).catch((err) => console.warn("[SealedCoins]", err));
  };
  look();
  // Peers' blocks announce themselves nowhere a page can hear, so look again now and then.
  const timer = setInterval(look, 30_000);
  window.addEventListener("swarm-block-mined", look);
  return () => { unsub(); clearInterval(timer); window.removeEventListener("swarm-block-mined", look); transport = null; for (const m of [waiting, askedAt, passing]) m.clear(); };
}

let attached = false;
/** Follow sales on the live mesh. Idempotent; boot (main.tsx) calls it. */
export async function attachSealedCoinMarket(): Promise<void> {
  if (attached) return;
  attached = true;
  const { getSwarmMeshStandalone } = await import("../p2p/swarmMesh.standalone");
  startSealedCoinMarket(getSwarmMeshStandalone());
}
