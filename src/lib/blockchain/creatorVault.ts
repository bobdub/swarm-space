// Creator Vault — Profile User Markets economy.
// Splits every purchase 40/40/15/5, enforces the Buyback Ladder,
// and lets the creator withdraw earnings.
import { networkIso } from "@/lib/time/networkStamp";
import { get, put, getAll } from "../store";
// `get` is used by getCreatorVault below.
import {
  CreatorVault,
  SwarmTransaction,
  CREATOR_VAULT_BUYBACK_SHARE,
  CREATOR_VAULT_STABILITY_SHARE,
  CREATOR_VAULT_CREATOR_SHARE,
  CREATOR_VAULT_COMMUNITY_SHARE,
  CREATOR_VAULT_HARD_FLOOR,
  CREATOR_BUYBACK_LADDER,
} from "./types";
import { getSwarmChain } from "./chain";
import { generateTransactionId } from "./crypto";
import { getProfileToken } from "./storage";
import {
  addProfileTokens,
  getProfileTokenHolding,
  saveProfileTokenHolding,
} from "./profileTokenBalance";
import { emitCoinFill } from "./coin.bus";
import { withCreatorMarketOperation } from "./creatorMarketOperation";
import { networkScoped } from "@/lib/blockchain/network";
import { creatorVaultBacking } from "./creatorVaultBacking";
import { backedBuyCost, backedPrice, backedSellProceeds, backedTokensWorth, integratedBuyCost, priceAtSupply, usesBackedPrice, type TokenBacking } from "./creatorPricing";
import { networkNow } from "@/lib/time/networkClock";
import { CREATOR_EARNINGS_LAYER, CREATOR_PURCHASE_ID, isCreatorPurchase } from "./creatorMarketLedger";
import { ledgerNow, proofRequiredNow, provenHolding } from "./provenHolding";

export { integratedBuyCost, priceAtSupply };

const VAULT_STORE = "creatorVaults";

function nowIso() {
  return networkIso();
}

function round6(n: number) {
  return Math.round(n * 1_000_000) / 1_000_000;
}

export async function getCreatorVault(tokenId: string): Promise<CreatorVault | null> {
  return (await get<CreatorVault>(VAULT_STORE, tokenId)) ?? null;
}

export async function saveCreatorVault(vault: CreatorVault): Promise<void> {
  await put(VAULT_STORE, { ...vault, updatedAt: nowIso() });
}

export async function getVaultForUser(userId: string): Promise<CreatorVault | null> {
  const all = await getAll<CreatorVault>(VAULT_STORE);
  return all.find((v) => v.creatorUserId === userId) ?? null;
}

/** Initialize a vault when a Creator Token is deployed. Idempotent. */
export async function ensureCreatorVault(
  tokenId: string,
  creatorUserId: string,
): Promise<CreatorVault> {
  const existing = await getCreatorVault(tokenId);
  if (existing) return existing;
  const vault: CreatorVault = {
    tokenId,
    creatorUserId,
    buybackReserve: 0,
    stabilityFloor: 0,
    creatorEarnings: 0,
    communityContributed: 0,
    totalDeposited: 0,
    lifetimeBuybacks: 0,
    circulatingSupply: 0,
    currentTier: 0,
    updatedAt: nowIso(),
  };
  await saveCreatorVault(vault);
  return vault;
}


/** Take up trades other devices made, so this one prices and pays from the shared ledger. */
async function vaultFromSharedLedger(tokenId: string): Promise<CreatorVault | null> {
  try {
    const { reconcileCreatorVaultUnlocked } = await import("./creatorVaultLedger");
    return await reconcileCreatorVaultUnlocked(tokenId);
  } catch {
    return getCreatorVault(tokenId);
  }
}

// ── Pricing ──────────────────────────────────────────────────────────

/** SWARM backing the tokens out: the Buyback Reserve and the Stability Floor. */
const backingOf = (vault: Pick<CreatorVault, "buybackReserve" | "stabilityFloor"> | null): number =>
  Math.max(0, vault?.buybackReserve ?? 0) + Math.max(0, vault?.stabilityFloor ?? 0);

/** What stands behind the tokens out, counting what the market still holds in Credits. */
const behindTokens = (vault: CreatorVault | null): TokenBacking =>
  ({ backing: backingOf(vault) + Math.max(0, vault?.creditBacking ?? 0), circulating: vault?.circulatingSupply ?? 0, atMarket: vault?.marketHeld ?? 0 });

/** SWARM that `tokens` are worth together: what the vault pays for them from the fork on, and their number at the going price before it. */
export function tokensWorth(vault: CreatorVault | null, tokens: number, now: number = networkNow()): number {
  if (!(tokens > 0)) return 0;
  return usesBackedPrice(now) ? backedSellProceeds(behindTokens(vault), tokens) : vaultPrice(vault, now) * tokens;
}

/** Tokens worth `swarm` together, or null when there are not enough of them. */
export function tokensForWorth(vault: CreatorVault | null, swarm: number, now: number = networkNow()): number | null {
  return usesBackedPrice(now) ? backedTokensWorth(behindTokens(vault), swarm) : swarm / vaultPrice(vault, now);
}

/** What the next token is worth at `now`: by the curve before the fork, by what the vault holds behind the tokens from it on. */
export function vaultPrice(vault: CreatorVault | null, now: number = networkNow()): number {
  return usesBackedPrice(now) ? backedPrice(behindTokens(vault)) : priceAtSupply(vault?.circulatingSupply ?? 0);
}

/** Preview cost/price for a buy without side effects. */
export function quoteBuy(vault: CreatorVault | null, tokens: number, now: number = networkNow()) {
  const s0 = vault?.circulatingSupply ?? 0;
  if (usesBackedPrice(now)) {
    const market = behindTokens(vault);
    const cost = backedBuyCost(market, tokens);
    return { cost, perToken: tokens > 0 ? cost / tokens : backedBuyCost(market, 1), newSupply: s0 + tokens };
  }
  const cost = integratedBuyCost(s0, tokens);
  const perToken = tokens > 0 ? cost / tokens : priceAtSupply(s0);
  return { cost, perToken, newSupply: s0 + tokens };
}

// ── Ladder ───────────────────────────────────────────────────────────

export function computeTier(vault: CreatorVault): number {
  if (vault.totalDeposited <= 0) return 0;
  const ratio = vault.buybackReserve / vault.totalDeposited;
  let tier = 0;
  for (const step of CREATOR_BUYBACK_LADDER) {
    if (ratio >= step.threshold) tier = step.tier;
  }
  return tier;
}

function tierUnlockShare(tier: number): number {
  const step = CREATOR_BUYBACK_LADDER.find((s) => s.tier === tier);
  return step?.unlockShare ?? 0;
}

/** What one sell-back may take from the Buyback Reserve: its tier's share, never below the hard floor. */
export function spendableReserve(vault: Pick<CreatorVault, "buybackReserve" | "totalDeposited">): number {
  const tier = computeTier(vault as CreatorVault);
  if (tier <= 0) return 0;
  const unlocked = vault.buybackReserve * tierUnlockShare(tier);
  const hardFloor = vault.totalDeposited * CREATOR_VAULT_HARD_FLOOR;
  return Math.max(0, Math.min(unlocked, vault.buybackReserve - hardFloor));
}

/** Preview sell-back proceeds for `tokens`. */
export function quoteSell(vault: CreatorVault | null, tokens: number, now: number = networkNow()): {
  proceeds: number; tier: number; capped: boolean; fromReserve: number; fromFloor: number;
  source: "reserve" | "floor" | "mixed" | "backing" | "none";
} {
  if (!vault || tokens <= 0) {
    return { proceeds: 0, tier: 0, capped: false, fromReserve: 0, fromFloor: 0, source: "none" as const };
  }
  const tier = computeTier(vault);
  if (usesBackedPrice(now)) {
    // What the tokens take out of the backing, from both layers alike. Liquidity still in Credits is never paid out.
    const backing = backingOf(vault);
    const proceeds = Math.min(backedSellProceeds(behindTokens(vault), tokens), Math.floor(backing * 1e6) / 1e6);
    const reserve = Math.max(0, vault.buybackReserve);
    const floor = Math.max(0, vault.stabilityFloor);
    const fromReserve = backing > 0 ? round6(Math.min(reserve, Math.max((proceeds * reserve) / backing, proceeds - floor))) : 0;
    return { proceeds, tier, capped: false, fromReserve, fromFloor: round6(proceeds - fromReserve), source: proceeds > 0 ? "backing" : "none" };
  }
  const bondingPerToken = priceAtSupply(Math.max(0, vault.circulatingSupply - tokens));
  const bondingProceeds = bondingPerToken * tokens;

  // Ladder portion (Buyback Reserve, tier-gated, never breaching the hard floor)
  const fromReserve = round6(Math.min(bondingProceeds, spendableReserve(vault)));

  // Stability Floor fallback — this is what "Redeem at Floor" used to do.
  // It guarantees holders always have an exit, even at Tier 0.
  let fromFloor = 0;
  const shortfall = round6(bondingProceeds - fromReserve);
  if (shortfall > 0 && vault.circulatingSupply > 0 && vault.stabilityFloor > 0) {
    const floorPerToken = vault.stabilityFloor / vault.circulatingSupply;
    fromFloor = round6(Math.min(shortfall, floorPerToken * tokens, vault.stabilityFloor));
  }

  const proceeds = round6(fromReserve + fromFloor);
  const source: "reserve" | "floor" | "mixed" | "none" =
    fromReserve > 0 && fromFloor > 0 ? "mixed" : fromReserve > 0 ? "reserve" : fromFloor > 0 ? "floor" : "none";
  return { proceeds, tier, capped: proceeds < round6(bondingProceeds), fromReserve, fromFloor, source };
}

// ── Buy / Sell ───────────────────────────────────────────────────────

async function recordVaultTx(
  type: SwarmTransaction["type"],
  from: string,
  to: string,
  amount: number,
  meta: Record<string, unknown>,
) {
  const chain = getSwarmChain();
  const { recordEntry } = await import("./memberSignature");
  await recordEntry(chain, {
    id: generateTransactionId(),
    type,
    from,
    to,
    amount,
    timestamp: nowIso(),
    signature: "",
    publicKey: from,
    nonce: Date.now(),
    fee: 0,
    meta,
  });
}

/** Buy tokens from a creator's market. Deducts SWARM, mints tokens, splits deposit. */
export async function buyCreatorTokens(params: {
  buyerId: string;
  tokenId: string;
  tokens: number;
}): Promise<{ vault: CreatorVault; cost: number }> {
  return withCreatorMarketOperation(params.tokenId, () => buyCreatorTokensUnlocked(params));
}

async function buyCreatorTokensUnlocked(params: {
  buyerId: string;
  tokenId: string;
  tokens: number;
}): Promise<{ vault: CreatorVault; cost: number }> {
  const { buyerId, tokenId, tokens } = params;
  if (tokens <= 0 || !Number.isFinite(tokens)) {
    throw new Error("Token amount must be positive");
  }
  const existingVault = await vaultFromSharedLedger(tokenId);
  if (existingVault?.closed) throw new Error("This creator market has been closed.");
  // profileTokens store is keyed by userId, so scan by tokenId.
  const allTokens = await getAll<{ tokenId: string; userId: string; ticker: string; name: string; supply: number; maxSupply: number }>(
    "profileTokens",
  );
  const record = allTokens.find((t) => t.tokenId === tokenId);
  if (!record) throw new Error("Creator Token not found");
  if ((record as { closedAt?: string }).closedAt) throw new Error("This creator market has been closed.");

  const creatorId = record.userId;
  const vault = await ensureCreatorVault(tokenId, creatorId);

  // Align market availability with the token's unlocked supply. Sales cannot
  // exceed what the creator has unlocked (40% at deploy + credit-earned unlocks).
  const unlocked = Math.max(0, (record.supply ?? 0) - vault.circulatingSupply);
  if (tokens > unlocked) {
    throw new Error(
      `Only ${unlocked.toLocaleString(undefined, { maximumFractionDigits: 2 })} ` +
        `${record.ticker} available on the market right now. ` +
        `More unlock as the creator earns credits.`,
    );
  }

  const cost = quoteBuy(vault, tokens).cost;
  if (usesBackedPrice(networkNow()) && vault.circulatingSupply <= 1e-6 && backingOf(vault) > 1e-6) {
    // Nobody holds a token, so what the layers still hold is nobody's backing: it is the creator's.
    vault.creatorEarnings = round6(vault.creatorEarnings + backingOf(vault));
    vault.buybackReserve = 0;
    vault.stabilityFloor = 0;
  }

  // Split deposit 40/40/15/5
  const buyback = round6(cost * CREATOR_VAULT_BUYBACK_SHARE);
  const stability = round6(cost * CREATOR_VAULT_STABILITY_SHARE);
  const creator = round6(cost * CREATOR_VAULT_CREATOR_SHARE);
  const community = round6(cost - buyback - stability - creator); // absorbs FP drift

  // Debit buyer SWARM into real vault custody — a transfer to the vault
  // address engraved on the vault coin, never a burn.
  const { getSwarmBalance } = await import("./token");
  const balance = await getSwarmBalance(buyerId);
  if (balance < cost) {
    throw new Error(
      `Insufficient SWARM. Need ${cost.toFixed(4)} SWARM, have ${balance.toFixed(4)}.`,
    );
  }
  const { lockIntoCreatorVault } = await import("./creatorVaultCustody");
  const operationId = `${CREATOR_PURCHASE_ID}${crypto.randomUUID()}`;
  const running = tradeRunning(operationId);
  try {
    await lockIntoCreatorVault({
      // Shared with the note of this purchase below: the ledger takes both or neither.
      operationId,
      tokens,
      fromId: buyerId,
      tokenId,
      creatorUserId: creatorId,
      amount: cost,
      split: { buyback, stability, creator, community },
      reason: `Buy ${tokens} ${record.ticker}`,
    });

    vault.buybackReserve = round6(vault.buybackReserve + buyback);
    vault.stabilityFloor = round6(vault.stabilityFloor + stability);
    vault.creatorEarnings = round6(vault.creatorEarnings + creator);
    vault.communityContributed = round6(vault.communityContributed + community);
    vault.totalDeposited = round6(vault.totalDeposited + cost);
    vault.circulatingSupply = round6(vault.circulatingSupply + tokens);
    vault.currentTier = computeTier(vault);
    await saveCreatorVault(vault);

    // Forward community share to the SWARM community pool
    if (community > 0) {
      try {
        const { getRewardPool, saveRewardPool } = await import("./storage");
        let pool = await getRewardPool();
        if (!pool) {
          pool = {
            id: "global",
            balance: 0,
            totalContributed: 0,
            lastUpdated: nowIso(),
            contributors: {},
          };
        }
        if (!pool.contributors) pool.contributors = {};
        pool.balance = round6(pool.balance + community);
        pool.totalContributed = round6(pool.totalContributed + community);
        pool.contributors[buyerId] = round6((pool.contributors[buyerId] || 0) + community);
        pool.lastUpdated = nowIso();
        await saveRewardPool(pool);
      } catch (err) {
        console.warn("[CreatorVault] Community pool update failed:", err);
      }
    }

    // Credit buyer's Creator Token holdings
    await addProfileTokens({
      userId: buyerId,
      tokenId,
      ticker: record.ticker,
      creatorUserId: creatorId,
      amount: tokens,
    });

    noteTradeMade(operationId);

    if (!running.refused) await recordVaultTx("creator_token_buy", buyerId, creatorId, cost, {
      operationId,
      tokenId,
      ticker: record.ticker,
      tokens,
      split: { buyback, stability, creator, community },
    });
    if (!running.refused && community > 0) {
      const { passOnCommunityShare } = await import("./creatorVaultLedger");
      const passedOn = await passOnCommunityShare(tokenId, creatorId, { purchase: { share: community, operationId } });
      if (passedOn > 0) {
        vault.communityForwarded = round6((vault.communityForwarded ?? 0) + passedOn);
        await saveCreatorVault(vault);
      }
    }
  } finally {
    running.finish();
  }

  // Publish onto the scaffold bus so the coin sub-Q and labour ledger
  // reflect vault activity (the vault used to be silent on the bus,
  // which made its health invisible to AppHealth spikes).
  try {
    emitCoinFill({ coinId: `creator:${tokenId}`, ownerId: creatorId, delta: Math.min(1, cost * 0.01) });
  } catch { /* bus is best-effort */ }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
  }

  return { vault, cost };
}

/**
 * Sell tokens back to the vault — the single exit path for every holder.
 * Pays from the Buyback Reserve within the active ladder tier, then falls back
 * to the Stability Floor so a Tier 0 vault never traps holders.
 */
export async function sellCreatorTokens(params: {
  sellerId: string;
  tokenId: string;
  tokens: number;
}): Promise<{ vault: CreatorVault; proceeds: number; source: string }> {
  return withCreatorMarketOperation(params.tokenId, () => sellCreatorTokensUnlocked(params));
}

async function sellCreatorTokensUnlocked(params: {
  sellerId: string;
  tokenId: string;
  tokens: number;
}): Promise<{ vault: CreatorVault; proceeds: number; source: string }> {
  const { sellerId, tokenId, tokens } = params;
  if (!Number.isFinite(tokens) || tokens <= 0) throw new Error("Token amount must be positive and finite");

  const vault = await vaultFromSharedLedger(tokenId);
  if (!vault) throw new Error("Vault not initialized");
  if (vault.closed) throw new Error("This creator market has been closed.");

  const holding = await getProfileTokenHolding(sellerId, tokenId);
  if (!holding || holding.amount < tokens) {
    throw new Error("Insufficient tokens to sell");
  }
  const proven = await provenHolding(sellerId, tokenId, holding.amount);
  if (proven < tokens) {
    const { creditsDueOf } = await import("./creatorVaultLedger");
    if (await creditsDueOf(tokenId) > 0) {
      throw new Error(`You can sell ${proven} ${holding.ticker} now. The rest are opening tokens: they can be sold once the Market Vault has released the SWARM for the Credits this token was deployed with. Nothing was sold.`);
    }
    throw new Error(`The ledger shows ${proven} ${holding.ticker} you can sell. Nothing was sold.`);
  }

  if (tokens > vault.circulatingSupply) throw new Error("Token amount exceeds circulating supply");
  await assertVaultBacked(vault);
  const { proceeds, tier, fromReserve, fromFloor, source } = quoteSell(vault, tokens);
  if (proceeds <= 0) {
    throw new Error("This vault has no liquidity to buy back right now");
  }

  // Pay the seller FIRST, out of real vault custody — funds the vault
  // address physically holds, never freshly minted. If custody cannot
  // cover the payout this throws before any vault or holding state moves.
  const { releaseFromCreatorVault } = await import("./creatorVaultCustody");
  const operationId = `creator-sell:${crypto.randomUUID()}`;
  // A block can call the payout off while the writes below still run: `undoRefusedTrades` waits for them.
  const running = tradeRunning(operationId);
  try {
    await releaseFromCreatorVault({
      // Shared with the note of this sale below: if the ledger calls one off, both go.
      operationId,
      tokenId,
      creatorUserId: vault.creatorUserId,
      toId: sellerId,
      amount: proceeds,
      layer: source,
      reason: `Buyback ${tokens} ${holding.ticker}`,
      tokens,
    });

    vault.buybackReserve = round6(Math.max(0, vault.buybackReserve - fromReserve));
    vault.stabilityFloor = round6(Math.max(0, vault.stabilityFloor - fromFloor));
    vault.lifetimeBuybacks = round6(vault.lifetimeBuybacks + proceeds);
    vault.circulatingSupply = round6(Math.max(0, vault.circulatingSupply - tokens));
    vault.currentTier = computeTier(vault);
    await saveCreatorVault(vault);

    // Burn tokens from seller
    holding.amount = round6(holding.amount - tokens);
    holding.lastUpdated = nowIso();
    await saveProfileTokenHolding(holding);
    noteTradeMade(operationId);

    // The note goes with its payout, so a payout already called off leaves none.
    if (!running.refused) await recordVaultTx("creator_token_sell", vault.creatorUserId, sellerId, proceeds, {
      tokenId,
      ticker: holding.ticker,
      tokens,
      tier,
      fromReserve,
      fromFloor,
      source,
      operationId,
    });
  } finally {
    running.finish();
  }

  // Sell drains the buyback reserve — surface it on the bus as a
  // negative-ish fill so coin health tracks reserve depletion.
  try {
    emitCoinFill({ coinId: `creator:${tokenId}`, ownerId: vault.creatorUserId, delta: -Math.min(1, proceeds * 0.01) });
  } catch { /* bus is best-effort */ }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
  }

  return { vault, proceeds, source };
}

/**
 * Trades that changed a holding on this device, newest last. One is undone
 * only against its entry here, and once: peers' pending trades and
 * copies of their holdings are on this device too, and a dropped entry can be
 * announced again.
 */
/** Named when it held sales only. Kept, so a sale still waiting when the app is updated can be undone. */
const TRADES_MADE_KEY = networkScoped("creator-sales-made");
const TRADES_REMEMBERED = 200;

function tradesMade(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(TRADES_MADE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }
}

function noteTradeMade(operationId: string): void {
  try { localStorage.setItem(TRADES_MADE_KEY, JSON.stringify([...tradesMade(), operationId].slice(-TRADES_REMEMBERED))); }
  catch { /* storage is full or blocked: a called-off trade can't be undone here */ }
}

interface RunningTrade { refused: boolean; done: Promise<void>; finish: () => void }
const runningTrades = new Map<string, RunningTrade>();

/** Marks a trade whose payment or payout may already be pending while its own writes are not finished. */
function tradeRunning(operationId: string): RunningTrade {
  let settle = () => {};
  const done = new Promise<void>((resolve) => { settle = resolve; });
  const sale: RunningTrade = { refused: false, done, finish: () => { runningTrades.delete(operationId); settle(); } };
  runningTrades.set(operationId, sale);
  return sale;
}

/** Whether this device made the trade and hasn't undone it yet; it counts as undone from here on. */
function takeTradeMade(operationId: unknown): boolean {
  const open = tradesMade();
  if (typeof operationId !== "string" || !open.includes(operationId)) return false;
  try { localStorage.setItem(TRADES_MADE_KEY, JSON.stringify(open.filter((id) => id !== operationId))); }
  catch { return false; }
  return true;
}

/**
 * Trades the ledger called off. For a sale another trade came before, the SWARM
 * never left the vault; for a purchase, it never left the buyer (their SWARM
 * was spent elsewhere first, or the token had reached its maximum supply). The
 * tokens go back to how they were on the device that made the trade, and the
 * member is told. They need not be the member signed in now: the trade is
 * dropped only once, so an account that signed out meanwhile is put right too.
 * Returns the trades undone.
 */
export async function undoRefusedTrades(dropped: readonly SwarmTransaction[]): Promise<number> {
  const unfinished = dropped.flatMap((tx) => runningTrades.get(String(tx.meta?.operationId ?? "")) ?? []);
  for (const running of unfinished) running.refused = true;
  await Promise.all(unfinished.map((running) => running.done));
  const { isCreatorSellBack, isMarketCloseDissolve } = await import("./payoutRules");
  let undone = 0;
  for (const trade of dropped) {
    if (isMarketCloseDissolve(trade)) {
      if (takeTradeMade(trade.meta?.operationId)) { await closeAgain(String(trade.meta?.tokenId ?? "")); undone++; }
      continue;
    }
    const sold = isCreatorSellBack(trade);
    if (!sold && !isCreatorPurchase(trade)) continue;
    const member = sold ? trade.to : trade.from;
    const tokenId = String(trade.meta?.tokenId ?? "");
    const tokens = Number(trade.meta?.tokens);
    const holding = await getProfileTokenHolding(member, tokenId);
    if (!holding || !takeTradeMade(trade.meta?.operationId)) continue;
    await addProfileTokens({ userId: member, tokenId, ticker: holding.ticker, creatorUserId: holding.creatorUserId, amount: sold ? tokens : -Math.min(tokens, holding.amount) });
    undone++;
    try {
      const { reconcileCreatorVault } = await import("./creatorVaultLedger");
      await reconcileCreatorVault(tokenId);
      const ticker = holding.ticker.slice(0, 16);
      await put("notifications", {
        id: `creator-trade-undone:${trade.id}`, userId: member, type: "wallet_deposit", triggeredBy: member, triggeredByName: ticker,
        title: `Your ${sold ? "sale" : "purchase"} of ${tokens} ${ticker} did not go through`,
        content: sold
          ? "Another trade came first and lowered the price, so the sale was called off. The tokens are back in your wallet. You can sell them at the new price."
          : "Another payment or purchase came first, so this one was called off. No SWARM was taken for it.",
        link: "/wallet", linkLabel: "Open my wallet", read: false, createdAt: nowIso(),
      });
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("notifications-updated", { detail: { userId: member } }));
    } catch { /* the notice is best-effort */ }
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId, source: "trade-undone" } }));
  }
  return undone;
}

/** A sell-back came before the closing payout and took from the reserve: the market is open still, and closes again with what is left. */
async function closeAgain(tokenId: string): Promise<void> {
  const stored = await getCreatorVault(tokenId);
  if (!stored) return;
  const creatorId = stored.creatorUserId;
  const token = await getProfileToken(creatorId);
  const reason = token?.closureReason;
  if (token?.tokenId === tokenId) {
    delete token.closedAt;
    delete token.closureReason;
    const { saveProfileToken } = await import("./storage");
    await saveProfileToken(token);
  }
  const { reconcileCreatorVault } = await import("./creatorVaultLedger");
  await reconcileCreatorVault(tokenId);
  try {
    await closeCreatorMarket({ creatorId, tokenId, reason });
  } catch (err) {
    console.warn("[CreatorVault] The market is open again; it could not be closed just now:", err);
    try {
      const ticker = (token?.ticker ?? "token").slice(0, 16);
      await put("notifications", {
        id: `creator-close-undone:${tokenId}`, userId: creatorId, type: "wallet_deposit", triggeredBy: creatorId, triggeredByName: ticker,
        title: `Your ${ticker} market is still open`,
        content: "Someone sold tokens just before it closed, so the closing was called off. Open your market and close it again.",
        link: "/wallet", linkLabel: "Open my wallet", read: false, createdAt: nowIso(),
      });
    } catch { /* the notice is best-effort */ }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId, source: "trade-undone" } }));
}

if (typeof window !== "undefined") {
  window.addEventListener("swarm-spend-refused", (event) => {
    const dropped = (event as CustomEvent<{ transactions?: SwarmTransaction[] }>).detail?.transactions;
    if (dropped?.length) void undoRefusedTrades(dropped).catch((err) => console.warn("[CreatorVault] Could not undo a trade that was called off:", err));
  });
}

/** Creator withdraws accumulated earnings to their SWARM wallet. */
export async function withdrawCreatorEarnings(params: {
  creatorId: string;
  tokenId: string;
  amount: number;
}): Promise<CreatorVault> {
  return withCreatorMarketOperation(params.tokenId, () => releaseCreatorEarnings(params));
}

async function releaseCreatorEarnings(params: { creatorId: string; tokenId: string; amount: number }): Promise<CreatorVault> {
  const { creatorId, tokenId, amount } = params;
  const vault = await vaultFromSharedLedger(tokenId);
  if (!vault) throw new Error("Vault not initialized");
  if (vault.creatorUserId !== creatorId) throw new Error("Only the creator can withdraw");
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Amount must be positive and finite");
  if (amount > vault.creatorEarnings) throw new Error("Insufficient earnings");
  await assertVaultBacked(vault);

  // Release custody before touching the earnings bucket, so a vault with
  // no engraved funds fails without draining the accounting.
  const { releaseFromCreatorVault } = await import("./creatorVaultCustody");
  await releaseFromCreatorVault({
    tokenId,
    creatorUserId: creatorId,
    toId: creatorId,
    amount,
    layer: CREATOR_EARNINGS_LAYER,
    reason: `Creator earnings withdraw (${tokenId})`,
  });

  vault.creatorEarnings = round6(vault.creatorEarnings - amount);
  await saveCreatorVault(vault);

  await recordVaultTx("creator_token_earnings_withdraw", creatorId, creatorId, amount, { tokenId });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
  }

  return vault;
}

export function ladderState(vault: CreatorVault | null) {
  const ratio = vault && vault.totalDeposited > 0
    ? vault.buybackReserve / vault.totalDeposited
    : 0;
  const active = vault ? computeTier(vault) : 0;
  return { ratio, active, tiers: CREATOR_BUYBACK_LADDER };
}

/**
 * Market Closure Protocol — dissolve the vault's Open Market bucket, freeze all
 * trading, and mark the token as closed so it cannot be redeployed.
 */
export async function closeCreatorMarket(params: {
  creatorId: string;
  tokenId: string;
  reason?: string;
}): Promise<CreatorVault> {
  return withCreatorMarketOperation(params.tokenId, () => closeCreatorMarketUnlocked(params));
}

async function closeCreatorMarketUnlocked(params: {
  creatorId: string;
  tokenId: string;
  reason?: string;
}): Promise<CreatorVault> {
  const { creatorId, tokenId, reason } = params;
  const vault = await vaultFromSharedLedger(tokenId);
  if (!vault) throw new Error("Vault not initialized");
  if (vault.creatorUserId !== creatorId) throw new Error("Only the creator can close the market");
  if (vault.closed) return vault;

  // Refuse unbacked accounting before releasing or committing closure.
  await assertVaultBacked(vault);
  const { passOnCommunityShare } = await import("./creatorVaultLedger");
  vault.communityForwarded = round6((vault.communityForwarded ?? 0) + await passOnCommunityShare(tokenId, creatorId));
  // Peers let go of the Buyback Reserve the ledger shows and no more. A vault it can't account for closes with its SWARM in place.
  const { creatorPoolPayoutLimit, MARKET_CLOSE_LAYER } = await import("./payoutRules");
  const chainLedger = proofRequiredNow() ? await ledgerNow() : null;
  const dissolved = round6(chainLedger ? Math.min(vault.buybackReserve, creatorPoolPayoutLimit(chainLedger, tokenId, MARKET_CLOSE_LAYER)) : vault.buybackReserve);
  const operationId = `creator-close:${crypto.randomUUID()}`;
  const running = tradeRunning(operationId);
  try {
    if (dissolved > 0) {
      const { releaseFromCreatorVault } = await import("./creatorVaultCustody");
      await releaseFromCreatorVault({
        tokenId, creatorUserId: creatorId, toId: "community-pool",
        amount: dissolved, layer: MARKET_CLOSE_LAYER,
        // Shared with the note that closes the market below: a payout called off leaves no note behind.
        operationId,
        reason: `Market closed — buyback reserve dissolved (${tokenId})`,
      });
    }
    vault.buybackReserve = 0;
    vault.closed = true;
    vault.closedAt = nowIso();
    vault.currentTier = 0;
    await saveCreatorVault(vault);

    if (dissolved > 0) {
      try {
        const { getRewardPool, saveRewardPool } = await import("./storage");
        let pool = await getRewardPool();
        if (!pool) {
          pool = { id: "global", balance: 0, totalContributed: 0, lastUpdated: nowIso(), contributors: {} };
        }
        if (!pool.contributors) pool.contributors = {};
        pool.balance = round6(pool.balance + dissolved);
        pool.totalContributed = round6(pool.totalContributed + dissolved);
        pool.contributors[creatorId] = round6((pool.contributors[creatorId] || 0) + dissolved);
        pool.lastUpdated = nowIso();
        await saveRewardPool(pool);
      } catch (err) {
        console.warn("[CreatorVault] Pool dissolve deposit failed:", err);
      }
    }

    // Mark the token record itself as closed.
    try {
      const token = await getProfileToken(creatorId);
      if (token && token.tokenId === tokenId) {
        token.closedAt = vault.closedAt;
        token.closureReason = reason ?? "creator_closed";
        const { saveProfileToken } = await import("./storage");
        await saveProfileToken(token);
      }
    } catch (err) {
      console.warn("[CreatorVault] Token close flag failed:", err);
    }

    noteTradeMade(operationId);
    if (!running.refused) await recordVaultTx("creator_token_earnings_withdraw", creatorId, creatorId, 0, {
      operationId,
      tokenId,
      closed: true,
      dissolved,
      reason: reason ?? "creator_closed",
    });
  } finally {
    running.finish();
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
  }
  return vault;
}
async function assertVaultBacked(vault: CreatorVault): Promise<void> {
  const { getSwarmBalance } = await import("./token");
  const { creatorVaultAddress } = await import("./creatorVaultCustody");
  const backing = creatorVaultBacking(vault, await getSwarmBalance(creatorVaultAddress(vault.tokenId)));
  if (!backing.backed) {
    throw new Error(`Vault has no engraved funds covering all recorded layers. Custody shortfall: ${backing.shortfall.toFixed(4)} SWARM. Sync or reconcile the vault before payouts.`);
  }
}
