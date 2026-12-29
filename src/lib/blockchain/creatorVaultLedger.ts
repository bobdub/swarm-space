/**
 * A creator vault's layers as the ledger alone shows them.
 *
 * A vault record is kept on each device and was only ever changed by that
 * device's own trades, so two devices trading in one market drifted apart for
 * good: the owner never heard of a visitor's purchase, and the visitor's
 * record claimed layers the vault no longer held, which closed its sell-back.
 * Every trade is already a transfer in or out of the vault's address, so the
 * record can be worked out from those, the same on every device.
 *
 * The rules are the ones the trades themselves use (40/40/15/5 in, ladder then
 * floor out); nothing here prices, pays or moves anything. A vault whose
 * history the ledger can't fully account for (opened before coin custody, or
 * holding an entry this code doesn't know) is reported as not `explained` and
 * its record is left as the device has it.
 */
import { get, put } from "../store";
import { networkIso } from "@/lib/time/networkStamp";
import {
  COMMUNITY_LAYER,
  CREATOR_CURRENCY_PREFIX,
  CREATOR_EARNINGS_LAYER,
  CREATOR_PURCHASE_ID,
  CREATOR_VAULT_PREFIX,
  creatorMarketOf,
  OPENING_CREDITS_ID,
  OPENING_SWARM_ID,
} from "./creatorMarketLedger";
import { computeTier, spendableReserve } from "./creatorVault";
import { usesBackedPrice } from "./creatorPricing";
import { COMMUNITY_POOL } from "./issuance";
import { isCreatorMarketBusy, withCreatorMarketOperation } from "./creatorMarketOperation";
import { splitTopUp } from "./creatorVaultLiquidity";
import { creatorTipTokenId } from "./wallets/creatorTokenTips";
import {
  CREATOR_TOKEN_INITIAL_CREATOR_SEED,
  CREDIT_TO_SWARM_RATIO,
  type CreatorVault,
  type SwarmTransaction,
} from "./types";

const VAULT_STORE = "creatorVaults";
const EPS = 1e-6;
const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
const positive = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Layer named on a sell-back under the vault-backed price: both backing layers, in proportion. */
export const BACKING_LAYER = "backing";

/** What a payout of `amount` takes from the Buyback Reserve when it takes from both backing layers alike. */
export function reserveShare(vault: Pick<CreatorVault, "buybackReserve" | "stabilityFloor">, amount: number): number {
  const reserve = Math.max(0, vault.buybackReserve);
  const floor = Math.max(0, vault.stabilityFloor);
  if (!(reserve + floor > 0)) return 0;
  // In proportion, and never more from either layer than it holds.
  return round6(Math.min(reserve, Math.max((amount * reserve) / (reserve + floor), amount - floor)));
}

/** The fields of a vault record that the ledger decides. */
export type LedgerVault = Pick<
  CreatorVault,
  | "buybackReserve" | "stabilityFloor" | "creatorEarnings" | "communityContributed"
  | "communityForwarded" | "totalDeposited" | "lifetimeBuybacks" | "circulatingSupply"
  | "currentTier" | "creditBacking" | "marketHeld" | "closed" | "closedAt"
>;

export interface LedgerVaultView {
  /** Who opened the market, or null when the ledger holds no opening. */
  creator: string | null;
  vault: LedgerVault;
  /** False when the ledger can't account for the whole vault: keep the device's record. */
  explained: boolean;
  /** SWARM the creator has still to pay in before their opening tokens count. */
  openingDue: number;
  /** SWARM the Market Vault has still to release into this vault for the Credits it was deployed with. */
  creditsDue: number;
}

/** Work a vault's layers out from the ledger. Pure: every device gets the same answer. */
export function vaultFromLedger(ledger: readonly SwarmTransaction[], tokenId: string): LedgerVaultView {
  const address = `${CREATOR_VAULT_PREFIX}${tokenId}`;
  const market = creatorMarketOf(ledger, tokenId);
  const vault: LedgerVault = {
    buybackReserve: 0, stabilityFloor: 0, creatorEarnings: 0, communityContributed: 0,
    communityForwarded: 0, totalDeposited: 0, lifetimeBuybacks: 0, circulatingSupply: 0, currentTier: 0,
  };
  let explained = market.creator !== null;
  let opened = false;
  /** Tokens out as every entry states them, to hold against what the ledger can prove. */
  let stated = 0;
  let openingTokens = 0;

  for (const tx of ledger) {
    const amount = positive(tx.amount);
    const m = tx.meta ?? {};
    if ((tx.type === "token_transfer" || tx.type === "credit_lock") && tx.to === address) {
      if (!amount) continue;
      // Every deposit is split the same way, whatever the entry says of itself.
      const split = splitTopUp(amount);
      vault.buybackReserve = round6(vault.buybackReserve + split.buyback);
      vault.stabilityFloor = round6(vault.stabilityFloor + split.stability);
      vault.creatorEarnings = round6(vault.creatorEarnings + split.creator);
      vault.communityContributed = round6(vault.communityContributed + split.community);
      vault.totalDeposited = round6(vault.totalDeposited + amount);
    } else if (tx.type === "token_transfer" && tx.from === address) {
      if (!amount) continue;
      const layer = m.layer;
      if (layer === CREATOR_EARNINGS_LAYER) {
        vault.creatorEarnings = round6(vault.creatorEarnings - amount);
      } else if (layer === COMMUNITY_LAYER) {
        vault.communityForwarded = round6((vault.communityForwarded ?? 0) + amount);
      } else if (layer === "market-close-dissolve") {
        vault.buybackReserve = round6(vault.buybackReserve - amount);
        vault.closed = true;
        vault.closedAt = tx.timestamp;
      } else if (positive(m.tokens) && (layer === "reserve" || layer === "floor" || layer === "mixed" || layer === BACKING_LAYER)) {
        // The layer comes from the payout itself, never from what the seller wrote beside it.
        // Under the vault-backed price a sell takes from both layers alike; before
        // it, all the reserve it may before it touches the floor.
        const fromReserve = layer === BACKING_LAYER || usesBackedPrice(tx.timestamp) ? reserveShare(vault, amount)
          : layer === "reserve" ? amount
          : layer === "floor" ? 0
          : round6(Math.min(amount, spendableReserve(vault)));
        const split = { fromReserve, fromFloor: round6(amount - fromReserve) };
        vault.buybackReserve = round6(vault.buybackReserve - split.fromReserve);
        vault.stabilityFloor = round6(vault.stabilityFloor - split.fromFloor);
        vault.lifetimeBuybacks = round6(vault.lifetimeBuybacks + amount);
        stated -= positive(m.tokens);
      } else {
        explained = false;
      }
    } else if (tx.type === "profile_token_deploy" && tx.tokenId === tokenId && !opened) {
      opened = true;
      openingTokens = Math.min(amount, CREATOR_TOKEN_INITIAL_CREATOR_SEED);
      stated += openingTokens;
    } else if (tx.type === "creator_token_buy" && m.tokenId === tokenId && m.liquidityTopUp !== true) {
      stated += positive(m.tokens);
    } else if (tx.type === "creator_token_earnings_withdraw" && m.tokenId === tokenId && m.closed === true && tx.from === market.creator) {
      // A note tied to its payout closes nothing until that payout is on the ledger.
      if (m.operationId && positive(m.dissolved) && !vault.closed) continue;
      vault.closed = true;
      vault.closedAt = vault.closedAt ?? tx.timestamp;
    }
  }

  // An opening whose price never reached the vault is understood: its layers are what
  // the vault holds and its opening tokens wait until the creator pays (`openingDue`).
  // An opening that names no tokens is not one this code can read.
  if (!openingTokens) explained = false;
  // A purchase the ledger holds no payment for was settled on some device alone.
  if (Math.abs(stated - market.trimmed - market.openingUnpaid - market.circulating) > 1e-4) explained = false;
  // The layers back what the ledger says they back, settled before they are held
  // to account: backing nobody's tokens stood for went to the creator when the
  // market was bought into again, and a creator may since have withdrawn it; a
  // payment whose purchase hasn't arrived backs nothing yet.
  vault.creatorEarnings = round6(vault.creatorEarnings + market.orphaned);
  const layered = vault.buybackReserve + vault.stabilityFloor;
  if (layered > market.backing + 1e-4 && vault.buybackReserve >= 0 && vault.stabilityFloor >= 0) {
    vault.buybackReserve = round6(vault.buybackReserve * (market.backing / layered));
    vault.stabilityFloor = round6(market.backing - vault.buybackReserve);
  }
  const layers = [vault.buybackReserve, vault.stabilityFloor, vault.creatorEarnings, vault.communityContributed];
  if (layers.some((n) => !Number.isFinite(n) || n < -EPS) || (vault.communityForwarded ?? 0) > vault.communityContributed + EPS) explained = false;
  vault.buybackReserve = Math.max(0, vault.buybackReserve);
  vault.stabilityFloor = Math.max(0, vault.stabilityFloor);
  vault.circulatingSupply = round6(Math.max(0, market.circulating));
  vault.currentTier = vault.closed ? 0 : computeTier(asRecord(vault, tokenId));
  if (!vault.communityForwarded) delete vault.communityForwarded;
  if (market.creditBacking > 0) vault.creditBacking = market.creditBacking;
  const marketHeld = round6(market.held(COMMUNITY_POOL));
  if (marketHeld > 0) vault.marketHeld = marketHeld;
  const open = explained && !vault.closed;
  return { creator: market.creator, vault, explained, openingDue: open ? market.openingDue : 0, creditsDue: open ? market.creditsDue : 0 };
}

function asRecord(vault: LedgerVault, tokenId: string): CreatorVault {
  return { tokenId, creatorUserId: "", updatedAt: "", ...vault };
}

const FIELDS = [
  "buybackReserve", "stabilityFloor", "creatorEarnings", "communityContributed", "communityForwarded",
  "totalDeposited", "lifetimeBuybacks", "circulatingSupply", "currentTier", "creditBacking", "marketHeld",
] as const;

/** Whether a stored record already says what the ledger says. */
export function sameAsLedger(stored: CreatorVault, ledger: LedgerVault): boolean {
  return FIELDS.every((f) => Math.abs((stored[f] ?? 0) - (ledger[f] ?? 0)) <= EPS)
    && !!stored.closed === !!ledger.closed;
}

/** Whether an entry can change what `vaultFromLedger` says of this market. */
function concerns(tx: SwarmTransaction, tokenId: string, address: string): boolean {
  if (tx.to === address || tx.from === address || tx.tokenId === tokenId) return true;
  const m = tx.meta;
  if (!m) return false;
  if (m.tokenId === tokenId || m.currency === `${CREATOR_CURRENCY_PREFIX}${tokenId}`) return true;
  return tx.type === "wallet_tip" && creatorTipTokenId(tx) === tokenId;
}

/**
 * A market's own entries in mined blocks, kept between reads so that a long
 * chain is walked once: later reads take up only the blocks added since. A
 * chain that was replaced below the last block read is walked again.
 */
const minedEntries = new Map<string, { blocks: number; tip: string; entries: SwarmTransaction[] }>();
const MAX_MARKETS_REMEMBERED = 32;

/** For tests: forget what was read. */
export function forgetLedgerReads(): void {
  minedEntries.clear();
}

async function readLedger(tokenId: string): Promise<SwarmTransaction[] | null> {
  try {
    const { getSwarmChain } = await import("./chain");
    const chain = getSwarmChain();
    await chain.whenReady();
    const address = `${CREATOR_VAULT_PREFIX}${tokenId}`;
    const blocks = chain.getChain();
    const kept = minedEntries.get(tokenId);
    const follows = !!kept && kept.blocks > 0 && kept.blocks <= blocks.length && blocks[kept.blocks - 1]?.hash === kept.tip;
    const entries = follows && kept ? kept.entries : [];
    for (let i = follows && kept ? kept.blocks : 0; i < blocks.length; i++) {
      for (const tx of blocks[i].transactions ?? []) if (concerns(tx, tokenId, address)) entries.push(tx);
    }
    minedEntries.delete(tokenId);
    if (blocks.length) minedEntries.set(tokenId, { blocks: blocks.length, tip: blocks[blocks.length - 1].hash, entries });
    if (minedEntries.size > MAX_MARKETS_REMEMBERED) minedEntries.delete(minedEntries.keys().next().value as string);
    return [...entries, ...chain.getPendingTransactions().filter((tx) => concerns(tx, tokenId, address))];
  } catch {
    return null;
  }
}

/** SWARM of the opening price that never reached this vault, or 0 when it did or the ledger can't tell. */
export async function openingDueOf(tokenId: string): Promise<number> {
  const ledger = await readLedger(tokenId);
  return ledger ? vaultFromLedger(ledger, tokenId).openingDue : 0;
}

/** SWARM still to come from the Market Vault for the Credits this market was deployed with, or 0. */
export async function creditsDueOf(tokenId: string): Promise<number> {
  const ledger = await readLedger(tokenId);
  return ledger ? vaultFromLedger(ledger, tokenId).creditsDue : 0;
}

/**
 * Have the Market Vault release the SWARM for the Credits a deployment was
 * already paid with. The creator pays nothing here: their Credits were taken
 * when they deployed. It waits when the day's releases are used up, or the
 * pool is short, and is asked for again the next time the creator is here.
 * One release, whichever of their devices asks.
 */
export async function settleOpeningCredits(creatorId: string, tokenId: string): Promise<number> {
  return withCreatorMarketOperation(tokenId, async () => {
    const ledger = await readLedger(tokenId);
    if (!ledger) return 0;
    const { creator, creditsDue } = vaultFromLedger(ledger, tokenId);
    if (creator !== creatorId || creditsDue <= EPS) return 0;
    const { getSwarmChain } = await import("./chain");
    const once = `${OPENING_CREDITS_ID}${tokenId}`;
    // A release under this id that left something open was for less: the rest is asked for under one of its own.
    const id = getSwarmChain().hasTransaction(once) ? `${once}:${Math.round(creditsDue * 1e6)}` : once;
    if (getSwarmChain().hasTransaction(id)) return 0;
    const { assertRoomForCredits } = await import("./creditWrapping");
    await assertRoomForCredits(creditsDue);
    const { lockIntoCreatorVault } = await import("./creatorVaultCustody");
    await lockIntoCreatorVault({
      fromId: "community-pool", tokenId, creatorUserId: creatorId, amount: creditsDue, split: splitTopUp(creditsDue),
      reason: "SWARM for the Credits this Creator Token was deployed with",
      creditsLocked: Math.ceil(creditsDue * CREDIT_TO_SWARM_RATIO), openingId: id,
    });
    await passOnCommunityShare(tokenId, creatorId);
    await reconcileCreatorVaultUnlocked(tokenId);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId, source: "credits-settled" } }));
    return creditsDue;
  });
}

/**
 * Pass the community's 5% of a vault's deposits on to the community pool, where
 * the pool's own figures already count it. A purchase passes on its own share,
 * tied to the purchase; anywhere else all that is still in the vault goes, so
 * shares that older versions left there follow. What can't go now stays in the
 * vault for the next time. Returns what was passed on. Call inside the market's
 * operation guard, once the entries of the deposit itself are written.
 */
export async function passOnCommunityShare(tokenId: string, creatorUserId: string, own?: {
  /** This deposit's share and the operation it belongs to. */
  purchase?: { share: number; operationId: string };
  operationId?: string;
  /** Share of SWARM the pool itself paid in for Credits: the pool's figures count it when it comes back. */
  fromPool?: number;
}): Promise<number> {
  try {
    const all = await readLedger(tokenId);
    if (!all) return 0;
    // Purchases still waiting pass on their own, from the device that made them.
    const { getSwarmChain } = await import("./chain");
    const waiting = new Set(own?.purchase ? [] : getSwarmChain().getPendingTransactions()
      .filter((tx) => String(tx.meta?.operationId ?? "").startsWith(CREATOR_PURCHASE_ID)).map((tx) => tx.id));
    const { vault, explained } = vaultFromLedger(all.filter((tx) => !waiting.has(tx.id)), tokenId);
    if (!explained) return 0;
    const passedOn = vault.communityForwarded ?? 0;
    const left = round6(vault.communityContributed - passedOn);
    const amount = own?.purchase ? Math.min(own.purchase.share, left) : left;
    if (!(amount > EPS)) return 0;
    const operationId = own?.purchase?.operationId ?? own?.operationId;
    const { releaseFromCreatorVault } = await import("./creatorVaultCustody");
    await releaseFromCreatorVault({
      tokenId, creatorUserId, toId: COMMUNITY_POOL, amount, layer: COMMUNITY_LAYER,
      reason: `Community share of vault deposits (${tokenId})`,
      ...(operationId ? { operationId } : {}),
      ...(own?.fromPool ? { poolContribution: Math.min(amount, own.fromPool) } : {}),
      // Two devices that see the same vault pass the same share on once.
      ...(own?.purchase ? {} : { onceId: `creator-community:${tokenId}:${Math.round(passedOn * 1e6)}` }),
    });
    return amount;
  } catch (err) {
    console.warn("[CreatorVault] The community share stays in the vault for now:", err);
    return 0;
  }
}

/**
 * The creator pays in the part of the opening price their vault never got
 * (bobdub's choice, 29 December 2026: the creator completes it, not the pool).
 * It is split over the layers like any deposit, and the opening tokens count
 * from then on, wherever they have been passed to since.
 */
export async function payOpeningDue(creatorId: string, tokenId: string): Promise<number> {
  return withCreatorMarketOperation(tokenId, async () => {
    const ledger = await readLedger(tokenId);
    if (!ledger) throw new Error("The ledger can't be read right now. Nothing was charged.");
    const { creator, openingDue, creditsDue } = vaultFromLedger(ledger, tokenId);
    if (creator !== creatorId) throw new Error("Only the creator can complete this payment.");
    if (creditsDue > EPS) throw new Error("This token was paid for with Credits. There is nothing more to pay.");
    if (openingDue <= EPS) throw new Error("This vault already has its opening SWARM. Nothing was charged.");
    const { getSwarmBalance } = await import("./token");
    const balance = await getSwarmBalance(creatorId);
    if (balance < openingDue) throw new Error(`Insufficient SWARM. Have ${balance.toFixed(4)}, need ${openingDue.toFixed(4)}. Nothing was charged.`);
    const { lockIntoCreatorVault } = await import("./creatorVaultCustody");
    await lockIntoCreatorVault({
      fromId: creatorId, tokenId, creatorUserId: creatorId, amount: openingDue, split: splitTopUp(openingDue),
      reason: "Creator Token opening price, completed",
      // From two devices at once it is still one payment.
      onceId: `${OPENING_SWARM_ID}${tokenId}`,
    });
    await passOnCommunityShare(tokenId, creatorId);
    await reconcileCreatorVaultUnlocked(tokenId);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId } }));
    return openingDue;
  });
}

/**
 * Bring this device's record of a vault in line with the ledger. Only an
 * existing record is changed, and only when the ledger accounts for all of it.
 * Call inside the market's operation guard. Returns the record as it now stands.
 */
export async function reconcileCreatorVaultUnlocked(tokenId: string): Promise<CreatorVault | null> {
  const stored = (await get<CreatorVault>(VAULT_STORE, tokenId)) ?? null;
  if (!stored) return null;
  const ledger = await readLedger(tokenId);
  if (!ledger) return stored;
  let view: LedgerVaultView;
  try {
    view = vaultFromLedger(ledger, tokenId);
  } catch {
    return stored;
  }
  if (!view.explained || view.creator !== stored.creatorUserId || sameAsLedger(stored, view.vault)) return stored;
  const next: CreatorVault = { ...stored, ...view.vault, updatedAt: networkIso() };
  if (!view.vault.communityForwarded) delete next.communityForwarded;
  if (!view.vault.creditBacking) delete next.creditBacking;
  if (!view.vault.marketHeld) delete next.marketHeld;
  if (!view.vault.closed) { delete next.closed; delete next.closedAt; }
  await put(VAULT_STORE, next);
  return next;
}

/**
 * The same, for a screen that shows a market. Skipped while a trade is running
 * here, whose own entries are still being written. Announces a change.
 */
export async function reconcileCreatorVault(tokenId: string): Promise<void> {
  if (isCreatorMarketBusy(tokenId)) return;
  try {
    const before = await get<CreatorVault>(VAULT_STORE, tokenId);
    const after = await withCreatorMarketOperation(tokenId, () => reconcileCreatorVaultUnlocked(tokenId));
    if (before && after && after !== before && after.updatedAt !== before.updatedAt && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("creator-vault-update", { detail: { tokenId, source: "ledger" } }));
    }
  } catch {
    // A trade started meanwhile; it reconciles before it prices.
  }
  try {
    const { getCurrentUser } = await import("../auth");
    const me = getCurrentUser()?.id;
    if (me && !isCreatorMarketBusy(tokenId)) await settleOpeningCredits(me, tokenId);
  } catch {
    // No room today, too little in the pool, or the wallet is locked: asked again on the next visit.
  }
}
