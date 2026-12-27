/**
 * Trading Stand vaults — ledger-derived state and settlement.
 *
 * A stand vault is keyed by where the stand stands:
 *   • a Brain room (the main Brain, a project hub or a live room), or a
 *     public Cell: stock is kept per room, and SWARM and Credits settle
 *     against the main mesh Market Vault (the community pool and its
 *     Credits reserve), so stand trades move the same vault as the Market;
 *   • a private Cell: the stand vault is its own, with stock, SWARM and
 *     Credits all held at the cell's stand address.
 *
 * Every figure is read from mined blocks of the SWARM ledger, so every peer
 * on the same chain tip sees the same stock and the same prices. Payouts are
 * also checked against this device's unmined entries, so nothing is spent
 * twice before a block carries them (the Market Vault's rule, PR #494).
 *
 * Goods move between the player's material bag (`goods.ts`) and the stand's
 * recorded stock. A goods leg is a `custom_token_transfer` in the `GOOD:<id>`
 * currency between the player and the stand address. Unsupported payment
 * fails closed: the stand settles only in SWARM, Credits, or a synced token
 * it holds (priced at the main Market Vault's rate for that token).
 *
 * Every trade, stocking and funding is online play only (`assertOnlineStand`):
 * offline the ledger can't be synced, so nothing is charged or recorded.
 */
import { networkIso } from "@/lib/time/networkStamp";
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import type { UserCell } from '@/lib/p2p/userCell';
import {
  COMMUNITY_POOL,
  VAULT_CREDITS_CURRENCY,
  assertVaultCanRelease,
  confirmedVaultTotals,
  localVaultTotals,
  sharedMarketVaultState,
  vaultCredits,
  vaultTokenHeld,
  type VaultLedgerSource,
} from '@/lib/blockchain/poolLedger';
import { TOKEN_VIRTUAL_RESERVE, marketVaultLayers, type MarketVaultState } from '@/lib/blockchain/marketVaultPricing';
import { tokenRefFromCurrency } from '@/lib/blockchain/deposits/tokenNetworks';
import { STAND_ADDRESS_PREFIX, cloneTotals, emptyTotals, VILLAGE_DELIVERY, goodCurrency, isTokenCurrency, standStock, stepStandTotals, type StandTotals } from './standTotals';
import {
  TRADING_GOODS,
  getTradingGood,
  isTradingGood,
  quoteStandBuy,
  splitStandPayment,
  STAND_FLOOR_SHARE,
  quoteStandSell,
  quoteStandBuyToken,
  quoteStandSellToken,
  standTokenOptions,
  type StandCurrency,
  type StandTokenQuote,
  type StandQuote,
  type StandVaultState,
  type TradingGood,
} from './pricing';
import { offlineSpendProblem } from '@/lib/world/playMode';
import { giveGood, heldGood, shortGoodMessage, takeGood } from './goods';

export {
  GOOD_CURRENCY_PREFIX, STAND_ADDRESS_PREFIX, goodCurrency, isTokenCurrency, standStock, standTotalsOf, stepStandTotals,
  type StandTotals,
} from './standTotals';

// ── Scope ────────────────────────────────────────────────────────────

/** Goods that came in together, at `at` (epoch seconds): the same moment on every device. */
export interface StandDelivery { qty: number; at: number }

export interface StandScope {
  /** Stable vault key, e.g. "room:global" or "cell:u/abc". */
  key: string;
  /** Ledger address holding this stand vault's stock (and, for private cells, its SWARM and Credits). */
  address: string;
  /** True when SWARM and Credits settle against the main mesh Market Vault. */
  settlesMain: boolean;
  /** Shown in the stand window. */
  label: string;
  /** Goods this stand gets from the world rather than from an owner (`villageStand.ts`). */
  supply?: {
    goods: readonly TradingGood[];
    /** The deliveries of `good` since `suppliedTo` (epoch seconds), oldest first, with `stocked` of it on the shelf. */
    since(good: TradingGood, suppliedTo: number, stocked: number): StandDelivery[];
  };
}

/**
 * The stand vault for a Brain room or Cell. A Cell is private unless it is
 * marked public (`isPublic`); public Cells and every Brain room settle
 * against the main mesh vault.
 */
export function standScopeFor(input: { universeKey?: string; cell?: (Pick<UserCell, 'cellId'> & Partial<Pick<UserCell, 'name' | 'isPublic'>>) | null }): StandScope {
  const cell = input.cell;
  if (cell?.cellId && cell.isPublic !== true) {
    const key = `cell:${cell.cellId}`;
    return { key, address: `${STAND_ADDRESS_PREFIX}${key}`, settlesMain: false, label: `Private Cell vault${cell.name ? ` · ${cell.name}` : ''}` };
  }
  const room = input.universeKey && input.universeKey.length > 0 ? input.universeKey : 'global';
  const key = `room:${room}`;
  return { key, address: `${STAND_ADDRESS_PREFIX}${key}`, settlesMain: true, label: 'Main mesh vault' };
}

/**
 * Every stand keeps its own vault: its stock, SWARM and Credits all sit at
 * `trading-stand:stand:<placementId>`, so what its owner funds is what it
 * trades with. (The room/Cell scopes above are the first stands' shared
 * vaults, kept so their ledger records still read.) A stand rebuilt after
 * its owner deleted one trades from the deleted stand's vault instead: read a
 * placed stand's vault with `currentStandVault` (`standVaults.ts`).
 */
export function standVaultScope(placementId: string, ownerName?: string): StandScope {
  const key = `stand:${placementId}`;
  return { key, address: `${STAND_ADDRESS_PREFIX}${key}`, settlesMain: false, label: ownerName ? `${ownerName}'s stand vault` : 'Stand vault' };
}

/** The vault of the stand being traded at. Without a stand, the room or Cell's shared scope. */
export async function currentStandScope(stand?: { placementId: string; ownerId: string; ownerName?: string } | null): Promise<StandScope> {
  if (stand?.placementId) return (await import('./standVaults')).currentStandVault(stand);
  const [{ getActiveUniverse }, { getActiveUserCell }] = await Promise.all([
    import('@/lib/world/worldPlacementsStore'),
    import('@/lib/p2p/userCell'),
  ]);
  return standScopeFor({ universeKey: getActiveUniverse(), cell: getActiveUserCell() });
}

// ── Ledger folds, resumed from the last block read ───────────────────

const confirmedCache = new WeakMap<object, Map<string, { length: number; tipHash: string; totals: StandTotals }>>();

/** Stand totals over mined blocks, resumed from the cached tip like the Market Vault's. Shared: do not change. */
export function confirmedStandTotals(chain: { getChain(): SwarmBlock[] }, address: string): StandTotals {
  const blocks = chain.getChain();
  let perChain = confirmedCache.get(chain);
  if (!perChain) { perChain = new Map(); confirmedCache.set(chain, perChain); }
  const cached = perChain.get(address);
  let start = 0;
  let totals: StandTotals;
  if (cached && blocks.length >= cached.length && cached.length > 0 && blocks[cached.length - 1]?.hash === cached.tipHash) {
    if (blocks.length === cached.length) return cached.totals;
    totals = cloneTotals(cached.totals);
    start = cached.length;
  } else {
    totals = emptyTotals();
  }
  for (let b = start; b < blocks.length; b++) for (const tx of blocks[b].transactions ?? []) stepStandTotals(totals, tx, address);
  const tipHash = blocks[blocks.length - 1]?.hash;
  if (tipHash) perChain.set(address, { length: blocks.length, tipHash, totals });
  return totals;
}

/** Deliveries of `good` from the world that aren't on the ledger yet, given what is. */
function pendingSupply(scope: StandScope, totals: StandTotals, good: TradingGood): StandDelivery[] {
  if (!scope.supply?.goods.includes(good)) return [];
  return scope.supply.since(good, totals.suppliedTo.get(good) ?? 0, Math.max(0, totals.stock.get(good) ?? 0));
}

/** A stand's stock: what the ledger holds, plus what came in from the world since. */
function stockWithSupply(scope: StandScope, totals: StandTotals): Partial<Record<TradingGood, number>> {
  const stock = standStock(totals);
  for (const good of scope.supply?.goods ?? []) {
    for (const { qty } of pendingSupply(scope, totals, good)) stock[good] = (stock[good] ?? 0) + qty;
  }
  return stock;
}

/** Mined totals plus this device's unmined entries. */
export function localStandTotals(chain: { getChain(): SwarmBlock[]; getPendingTransactions(): SwarmTransaction[] }, address: string): StandTotals {
  const t = cloneTotals(confirmedStandTotals(chain, address));
  for (const tx of chain.getPendingTransactions()) stepStandTotals(t, tx, address);
  return t;
}

/**
 * The stand vault every peer on the same chain tip agrees on: prices are
 * quoted from this.
 */
export function sharedStandVaultState(chain: VaultLedgerSource, scope: StandScope): StandVaultState {
  const market = sharedMarketVaultState(chain);
  const totals = confirmedStandTotals(chain, scope.address);
  if (scope.settlesMain) {
    return { swarmPool: market.poolBalance, creditReserve: vaultCredits(confirmedVaultTotals(chain)), stock: standStock(totals), market };
  }
  const swarm = Math.max(0, chain.getConfirmedBalance(scope.address));
  // Held tokens are priced the way the main Market Vault prices them:
  // SWARM per token = its liquid SWARM / (virtual reserve + what it holds).
  const tokens: Record<string, number> = {};
  const tokenPrices: Record<string, number> = {};
  const tokenSymbols: Record<string, string> = {};
  const { liquid } = marketVaultLayers(market);
  let vaultTotals: ReturnType<typeof confirmedVaultTotals> | null = null;
  for (const [currency, held] of totals.tokens) {
    if (!(held > 0)) continue;
    tokens[currency] = held;
    vaultTotals ??= confirmedVaultTotals(chain);
    const price = liquid / (TOKEN_VIRTUAL_RESERVE + vaultTokenHeld(vaultTotals, currency));
    if (Number.isFinite(price) && price > 0) tokenPrices[currency] = price;
    const symbol = totals.symbols.get(currency);
    if (symbol) tokenSymbols[currency] = symbol;
  }
  return { swarmPool: round6(swarm), creditReserve: Math.max(0, Math.floor(totals.credits)), stock: stockWithSupply(scope, totals), market, tokens, tokenPrices, tokenSymbols };
}

/**
 * What this device may pay out or hand over right now: the shared figures,
 * lowered (never raised) by this device's own unmined stand trades.
 */
export function spendableStandVaultState(chain: VaultLedgerSource, scope: StandScope): StandVaultState {
  const shared = sharedStandVaultState(chain, scope);
  const local = localStandTotals(chain, scope.address);
  const stock: Partial<Record<TradingGood, number>> = {};
  const localStock = stockWithSupply(scope, local);
  for (const g of TRADING_GOODS) stock[g.id] = Math.min(shared.stock[g.id] ?? 0, localStock[g.id] ?? 0);
  if (scope.settlesMain) {
    const credits = Math.min(shared.creditReserve, vaultCredits(localVaultTotals(chain)));
    return { ...shared, creditReserve: credits, stock };
  }
  return {
    ...shared,
    swarmPool: round6(Math.min(shared.swarmPool, Math.max(0, chain.getBalance(scope.address)))),
    creditReserve: Math.min(shared.creditReserve, Math.max(0, Math.floor(local.credits))),
    stock,
    tokens: Object.fromEntries(Object.entries(shared.tokens ?? {}).map(([c, n]) => [c, Math.max(0, Math.min(n, local.tokens.get(c) ?? 0))])),
  };
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

// ── Reads ────────────────────────────────────────────────────────────

async function readyChain() {
  const { getSwarmChain } = await import('@/lib/blockchain/chain');
  const chain = getSwarmChain();
  await chain.whenReady();
  return chain;
}

export async function getStandVaultState(scope: StandScope): Promise<StandVaultState> {
  return sharedStandVaultState(await readyChain(), scope);
}

/**
 * Stock as this device's ledger holds it: mined blocks plus this device's
 * own unmined stand entries. A sale is on the chain from the moment it is
 * made (it waits in pending, persisted, until a block takes it), so the
 * stand shows it straight away and after a refresh; prices are still
 * quoted from the mined figures every peer shares.
 */
export function localStandStock(chain: VaultLedgerSource, scope: StandScope): Partial<Record<TradingGood, number>> {
  return stockWithSupply(scope, localStandTotals(chain, scope.address));
}

export async function getStandLocalStock(scope: StandScope): Promise<Partial<Record<TradingGood, number>>> {
  return localStandStock(await readyChain(), scope);
}

export const TRADING_STAND_EVENT = 'trading-stand-update';

function announce(scope: StandScope, tx?: SwarmTransaction) {
  if (typeof window === 'undefined') return;
  if (tx) window.dispatchEvent(new CustomEvent('blockchain-transaction', { detail: tx }));
  window.dispatchEvent(new CustomEvent(TRADING_STAND_EVENT, { detail: { key: scope.key } }));
}

// ── Settlement ───────────────────────────────────────────────────────

export interface StandTradeRequest {
  userId: string;
  scope: StandScope;
  good: TradingGood;
  qty: number;
  /** SWARM, Credits, or the ledger currency of a token the stand holds. */
  currency: StandCurrency | (string & {});
  /** The stand being traded at, so its owner takes their 15% of sales. */
  stand?: { placementId: string; ownerId: string } | null;
}

/** Trades settle only against a stand's own vault (`standVaultScope`). */
function assertOwnVault(scope: StandScope) {
  if (scope.settlesMain) throw new Error('Trade at a placed Trading Stand: each stand is its own market. Nothing was charged.');
}

/** Stock and funding go only into the vault the stand trades from right now. */
async function assertStandVault(scope: StandScope, stand: { placementId: string; ownerId: string }) {
  if (scope.key !== (await currentStandScope(stand)).key) throw new Error('Stock or fund a stand from that stand. Nothing was taken.');
}

function assertSupported(currency: string): asserts currency is StandCurrency {
  if (currency !== 'SWARM' && currency !== 'CREDITS') {
    throw new Error('The Trading Stand settles only in SWARM, Credits or a token it holds. Nothing was charged.');
  }
}

/** Stand trades, stocking and funding all write to the SWARM ledger: online play only. */
export function assertOnlineStand(action = 'trade at the stand'): void {
  const problem = offlineSpendProblem(action);
  if (problem) throw new Error(problem);
}

async function assertSignedIn(userId: string) {
  const { getCurrentUser } = await import('@/lib/auth');
  if (!userId || getCurrentUser()?.id !== userId) throw new Error('Sign in to trade at the stand.');
}

export function standLockFor(scope: StandScope) {
  // Main-vault trades share the Market Vault's lock, so a stand trade and a
  // Market trade can never spend the same pool at once.
  return scope.settlesMain ? 'swarm-market-vault' : `trading-stand:${scope.key}`;
}

async function addRecord(params: {
  from: string;
  to: string;
  amount: number;
  currency: string;
  meta: Record<string, unknown>;
  /** An id every device would give this entry, so the ledger holds it once. */
  id?: string;
}): Promise<SwarmTransaction> {
  const { generateTransactionId } = await import('@/lib/blockchain/crypto');
  const chain = await readyChain();
  const tx: SwarmTransaction = {
    id: params.id ?? generateTransactionId(), type: 'custom_token_transfer', from: params.from, to: params.to, amount: params.amount,
    timestamp: networkIso(), signature: '', publicKey: params.from, nonce: Date.now(), fee: 0,
    meta: { currency: params.currency, ...params.meta },
  };
  const { recordEntry } = await import('@/lib/blockchain/memberSignature');
  return recordEntry(chain, tx);
}

/**
 * Put what came in from the world on the ledger, so the goods a buyer has paid
 * for are there to hand over. The buyer's device writes it: nobody else is sure
 * to be around. Each delivery is an entry of its own, with the same id on every
 * device, so two buyers who each write it add it once.
 */
async function recordSupply(scope: StandScope, userId: string, good: TradingGood): Promise<void> {
  if (!scope.supply?.goods.includes(good)) return;
  const chain = await readyChain();
  for (const { qty, at } of pendingSupply(scope, localStandTotals(chain, scope.address), good)) {
    // Food came first, and its entries carry no good in their id: keep it, so none counts twice.
    const operationId = good === 'food' ? `${scope.key}-delivery-${at}` : `${scope.key}-delivery-${good}-${at}`;
    // Another buyer's device may have written it a moment ago.
    if (chain.hasTransaction(operationId)) continue;
    await addRecord({ from: userId, to: scope.address, amount: qty, currency: goodCurrency(good), id: operationId,
      meta: { tradingStand: true, standKey: scope.key, direction: VILLAGE_DELIVERY, operationId, suppliedTo: at } });
  }
}

/** Player buys goods from the stand, paying SWARM or Credits. */
export async function buyFromStand(req: StandTradeRequest): Promise<StandQuote> {
  assertOnlineStand('trade at the stand');
  assertOwnVault(req.scope);
  if (isTokenCurrency(req.currency)) return buyFromStandWithToken(req, req.currency);
  const currency = req.currency;
  assertSupported(currency);
  return buyInStandCurrency({ ...req, currency });
}

async function buyInStandCurrency(req: StandTradeRequest & { currency: StandCurrency }): Promise<StandQuote> {
  if (!getTradingGood(req.good)) throw new Error('The stand does not trade this good.');
  const { withCreatorMarketOperation } = await import('@/lib/blockchain/creatorMarketOperation');
  return withCreatorMarketOperation(standLockFor(req.scope), async () => {
    await assertSignedIn(req.userId);
    const chain = await readyChain();
    const shared = sharedStandVaultState(chain, req.scope);
    const balance = await payerBalance(req.userId, req.currency);
    const quote = quoteStandBuy({ ...shared, liveStock: localStandStock(chain, req.scope) }, req.good, req.qty, req.currency, balance);
    if (quote.error) throw new Error(quote.error);
    // The quote's cap already counts this device's unmined buys (`liveStock`).
    const operationId = crypto.randomUUID();
    const standMeta = req.stand ? { standId: req.stand.placementId, standOwner: req.stand.ownerId } : {};
    const meta = { tradingStand: true, standKey: req.scope.key, direction: 'stand-buy', operationId, good: req.good, goodQty: req.qty, ...standMeta };
    const vaultAddress = req.scope.settlesMain ? COMMUNITY_POOL : req.scope.address;
    // A stand is its own market: each sale splits like a creator market buy,
    // 15% to the stand's owner, 5% to the community pool and 80% (buyback and
    // stability) into the stand's own vault. Owner and community legs go
    // first, so if one fails the vault leg has not moved. The owner buying at
    // their own stand pays the full price and the vault pays their 15% back.
    const split = splitStandPayment(quote.amount, req.currency, req.stand?.ownerId);
    const ownerBuys = !!req.stand && req.stand.ownerId === req.userId;
    const toVault = ownerBuys ? split.vault + split.owner : split.vault;
    let payment: SwarmTransaction;
    let refund: SwarmTransaction | undefined;
    if (req.currency === 'SWARM') {
      const { transferSwarm } = await import('@/lib/blockchain/token');
      if (split.owner > 0 && req.stand && !ownerBuys) {
        await transferSwarm({ from: req.userId, to: req.stand.ownerId, amount: split.owner, meta: { ...meta, tradeLeg: 'owner-cut' } });
      }
      if (split.community > 0) {
        // Counted as pool inflow the way a Market sale's SWARM is (poolLedger).
        await transferSwarm({ from: req.userId, to: COMMUNITY_POOL, amount: split.community,
          meta: { ...meta, tradeLeg: 'community', marketVault: true, direction: 'vault-sell' } });
      }
      payment = await transferSwarm({ from: req.userId, to: vaultAddress, amount: round6(toVault), meta: { ...meta, tradeLeg: 'payment' } });
      if (ownerBuys && split.owner > 0) {
        refund = await transferSwarm({ from: vaultAddress, to: req.userId, amount: split.owner, meta: { ...meta, tradeLeg: 'owner-cut' } });
      }
    } else {
      const { awardVaultCredits, deductCredits, transferCredits } = await import('@/lib/credits');
      if (split.owner > 0 && req.stand && !ownerBuys) {
        await transferCredits(req.stand.ownerId, split.owner, { message: `Trading Stand sale: ${req.qty} ${req.good}` });
        // The Credits move off-chain; this records the owner's 15% on the chain too.
        await addRecord({ from: req.userId, to: req.stand.ownerId, amount: split.owner, currency: VAULT_CREDITS_CURRENCY,
          meta: { ...meta, tradeLeg: 'owner-cut' } });
      }
      await deductCredits(req.userId, toVault + split.community, `Trading Stand: ${req.qty} ${req.good} for ${quote.credits} credits`);
      if (split.community > 0) {
        // The community share of Credits joins the Market Vault's Credits reserve.
        await addRecord({ from: req.userId, to: COMMUNITY_POOL, amount: split.community, currency: VAULT_CREDITS_CURRENCY,
          meta: { ...meta, tradeLeg: 'community', marketVault: true } });
      }
      payment = await addRecord({ from: req.userId, to: vaultAddress, amount: toVault, currency: VAULT_CREDITS_CURRENCY,
        meta: { ...meta, tradeLeg: 'payment', ownerCut: split.owner, communityCut: split.community } });
      if (ownerBuys && split.owner > 0) {
        refund = await addRecord({ from: vaultAddress, to: req.userId, amount: split.owner, currency: VAULT_CREDITS_CURRENCY, meta: { ...meta, tradeLeg: 'owner-cut' } });
        await awardVaultCredits(req.userId, split.owner, 'Trading Stand: your 15% of a sale at your stand');
      }
    }
    await recordSupply(req.scope, req.userId, req.good);
    const goods = await addRecord({ from: req.scope.address, to: req.userId, amount: req.qty, currency: goodCurrency(req.good),
      meta: { ...meta, tradeLeg: 'goods', paidAmount: quote.amount, paidAsset: req.currency } });
    giveGood(req.good, req.qty);
    if (req.scope.settlesMain) {
      const { derivePoolFromChain } = await import('@/lib/blockchain/storage');
      await derivePoolFromChain().catch(() => {});
    }
    announce(req.scope, payment);
    if (refund) announce(req.scope, refund);
    announce(req.scope, goods);
    return quote;
  });
}

/** Player sells goods to the stand for SWARM or Credits. */
export async function sellToStand(req: StandTradeRequest): Promise<StandQuote> {
  assertOnlineStand('trade at the stand');
  assertOwnVault(req.scope);
  if (isTokenCurrency(req.currency)) return sellToStandForToken(req, req.currency);
  const currency = req.currency;
  assertSupported(currency);
  return sellInStandCurrency({ ...req, currency });
}

async function sellInStandCurrency(req: StandTradeRequest & { currency: StandCurrency }): Promise<StandQuote> {
  if (!getTradingGood(req.good)) throw new Error('The stand does not trade this good.');
  const { withCreatorMarketOperation } = await import('@/lib/blockchain/creatorMarketOperation');
  return withCreatorMarketOperation(standLockFor(req.scope), async () => {
    await assertSignedIn(req.userId);
    const chain = await readyChain();
    const shared = sharedStandVaultState(chain, req.scope);
    const spendable = spendableStandVaultState(chain, req.scope);
    const quote = quoteStandSell({ ...shared, liveStock: localStandStock(chain, req.scope) }, req.good, req.qty, req.currency, heldGood(req.good));
    if (quote.error) throw new Error(quote.error);
    // Payouts come from what this device can still release above the floor.
    if (req.currency === 'SWARM') {
      if (req.scope.settlesMain) assertVaultCanRelease(chain, shared.market as MarketVaultState, quote.swarm);
      else if (quote.swarm > spendable.swarmPool - shared.swarmPool * STAND_FLOOR_SHARE + 1e-9) {
        throw new Error('The stand vault can pay less from this device until your earlier trades are mined. Nothing was taken.');
      }
    } else if (quote.credits > spendable.creditReserve - Math.ceil(shared.creditReserve * STAND_FLOOR_SHARE)) {
      throw new Error('The stand vault can pay fewer Credits from this device until your earlier trades are mined. Nothing was taken.');
    }
    if (!takeGood(req.good, req.qty)) throw new Error(shortGoodMessage(req.good, req.qty));
    const operationId = crypto.randomUUID();
    const meta = { tradingStand: true, standKey: req.scope.key, direction: 'stand-sell', operationId, good: req.good, goodQty: req.qty };
    let payout: SwarmTransaction | undefined;
    let goods: SwarmTransaction | undefined;
    try {
      // The goods go on the ledger first: peers take no payout without them.
      goods = await addRecord({ from: req.userId, to: req.scope.address, amount: req.qty, currency: goodCurrency(req.good),
        meta: { ...meta, tradeLeg: 'goods' } });
      if (req.currency === 'SWARM') {
        if (req.scope.settlesMain) {
          const { releaseMinedPoolSwarm } = await import('@/lib/blockchain/creditWrapping');
          const payoutId = `${operationId}:payout`;
          await releaseMinedPoolSwarm({ to: req.userId, amount: quote.swarm, creditsLocked: 0, transactionId: payoutId,
            reason: `Trading Stand: sold ${req.qty} ${req.good} for ${quote.swarm} SWARM`,
            meta: { ...meta, marketVault: true, tradeLeg: 'payout', paidAmount: req.qty, paidAsset: req.good, receivedAsset: 'SWARM' } });
        } else {
          const { transferSwarm } = await import('@/lib/blockchain/token');
          payout = await transferSwarm({ from: req.scope.address, to: req.userId, amount: quote.swarm,
            meta: { ...meta, tradeLeg: 'payout', paidAmount: req.qty, paidAsset: req.good, receivedAsset: 'SWARM' } });
        }
      } else {
        payout = await addRecord({ from: req.scope.settlesMain ? COMMUNITY_POOL : req.scope.address, to: req.userId, amount: quote.credits,
          currency: VAULT_CREDITS_CURRENCY,
          meta: { ...meta, tradeLeg: 'payout', paidAmount: req.qty, paidAsset: req.good, receivedAsset: 'Credits', ...(req.scope.settlesMain ? { marketVault: true } : {}) } });
        const { awardVaultCredits } = await import('@/lib/credits');
        await awardVaultCredits(req.userId, quote.credits, `Trading Stand: sold ${req.qty} ${req.good} for ${quote.credits} credits`);
      }
    } catch (error) {
      // Nothing was paid, so the goods go back in the bag.
      const paidOut = chain.hasTransaction(`${operationId}:payout`) || (payout && chain.hasTransaction(payout.id));
      if (!paidOut) {
        if (goods) chain.withdrawPending(goods.id);
        giveGood(req.good, req.qty);
      }
      throw error;
    }
    if (req.scope.settlesMain) {
      const { derivePoolFromChain } = await import('@/lib/blockchain/storage');
      await derivePoolFromChain().catch(() => {});
    }
    announce(req.scope, payout);
    announce(req.scope, goods);
    return quote;
  });
}

async function tokenBalanceOf(userId: string, currency: string): Promise<number> {
  const ref = tokenRefFromCurrency(currency);
  if (!ref) return 0;
  const { getAvailableTokenBalance } = await import('@/lib/blockchain/deposits/customTokens');
  return getAvailableTokenBalance(userId, ref);
}

/**
 * Buy goods paying in a token the stand holds, at the Market Vault's price
 * for it. Splits like every sale: 15% to the owner, 5% to the community pool
 * (the Market Vault, which then holds that token), 80% into the stand.
 */
async function buyFromStandWithToken(req: StandTradeRequest, token: string): Promise<StandTokenQuote> {
  if (!getTradingGood(req.good)) throw new Error('The stand does not trade this good.');
  const { withCreatorMarketOperation } = await import('@/lib/blockchain/creatorMarketOperation');
  return withCreatorMarketOperation(standLockFor(req.scope), async () => {
    await assertSignedIn(req.userId);
    const chain = await readyChain();
    const shared = sharedStandVaultState(chain, req.scope);
    const quote = quoteStandBuyToken({ ...shared, liveStock: localStandStock(chain, req.scope) }, req.good, req.qty, token, await tokenBalanceOf(req.userId, token));
    if (quote.error) throw new Error(quote.error);
    const ticker = standTokenOptions(shared).find((t) => t.currency === token)?.symbol;
    const operationId = crypto.randomUUID();
    const standMeta = req.stand ? { standId: req.stand.placementId, standOwner: req.stand.ownerId } : {};
    const meta = { tradingStand: true, standKey: req.scope.key, direction: 'stand-buy', operationId, good: req.good, goodQty: req.qty, ...(ticker ? { ticker } : {}), ...standMeta };
    const total = quote.tokenAmount;
    const ownerBuys = !!req.stand && req.stand.ownerId === req.userId;
    const owner = req.stand ? Math.floor(total * 0.15 * 1e8) / 1e8 : 0;
    const community = Math.floor(total * 0.05 * 1e8) / 1e8;
    const vault = Math.round((total - owner - community) * 1e8) / 1e8;
    // As with SWARM and Credits, the owner buying at their own stand pays the
    // full price and the vault pays their 15% back.
    const toVault = ownerBuys ? Math.round((vault + owner) * 1e8) / 1e8 : vault;
    if (owner > 0 && req.stand && !ownerBuys) await addRecord({ from: req.userId, to: req.stand.ownerId, amount: owner, currency: token, meta: { ...meta, tradeLeg: 'owner-cut' } });
    if (community > 0) await addRecord({ from: req.userId, to: COMMUNITY_POOL, amount: community, currency: token, meta: { ...meta, tradeLeg: 'community', marketVault: true } });
    const payment = await addRecord({ from: req.userId, to: req.scope.address, amount: toVault, currency: token, meta: { ...meta, tradeLeg: 'payment' } });
    const refund = ownerBuys && owner > 0
      ? await addRecord({ from: req.scope.address, to: req.userId, amount: owner, currency: token, meta: { ...meta, tradeLeg: 'owner-cut' } })
      : undefined;
    await recordSupply(req.scope, req.userId, req.good);
    const goods = await addRecord({ from: req.scope.address, to: req.userId, amount: req.qty, currency: goodCurrency(req.good),
      meta: { ...meta, tradeLeg: 'goods', paidAmount: total, paidAsset: token } });
    giveGood(req.good, req.qty);
    announce(req.scope, payment);
    if (refund) announce(req.scope, refund);
    announce(req.scope, goods);
    return quote;
  });
}

/** Sell goods for a token the stand holds, paid from its liquid layer of that token. */
async function sellToStandForToken(req: StandTradeRequest, token: string): Promise<StandTokenQuote> {
  if (!getTradingGood(req.good)) throw new Error('The stand does not trade this good.');
  const { withCreatorMarketOperation } = await import('@/lib/blockchain/creatorMarketOperation');
  return withCreatorMarketOperation(standLockFor(req.scope), async () => {
    await assertSignedIn(req.userId);
    const chain = await readyChain();
    const shared = sharedStandVaultState(chain, req.scope);
    const spendable = spendableStandVaultState(chain, req.scope);
    const quote = quoteStandSellToken({ ...shared, liveStock: localStandStock(chain, req.scope) }, req.good, req.qty, token, heldGood(req.good));
    if (quote.error) throw new Error(quote.error);
    const held = shared.tokens?.[token] ?? 0;
    if (quote.tokenAmount > (spendable.tokens?.[token] ?? 0) - held * STAND_FLOOR_SHARE + 1e-9) {
      throw new Error('The stand vault can pay less of this token from this device until your earlier trades are mined. Nothing was taken.');
    }
    if (!takeGood(req.good, req.qty)) throw new Error(shortGoodMessage(req.good, req.qty));
    const ticker = standTokenOptions(shared).find((t) => t.currency === token)?.symbol;
    const operationId = crypto.randomUUID();
    const meta = { tradingStand: true, standKey: req.scope.key, direction: 'stand-sell', operationId, good: req.good, goodQty: req.qty, ...(ticker ? { ticker } : {}) };
    let payout: SwarmTransaction;
    let goods: SwarmTransaction | undefined;
    try {
      goods = await addRecord({ from: req.userId, to: req.scope.address, amount: req.qty, currency: goodCurrency(req.good), meta: { ...meta, tradeLeg: 'goods' } });
      payout = await addRecord({ from: req.scope.address, to: req.userId, amount: quote.tokenAmount, currency: token,
        meta: { ...meta, tradeLeg: 'payout', paidAmount: req.qty, paidAsset: req.good, receivedAsset: token } });
    } catch (error) {
      if (goods) chain.withdrawPending(goods.id);
      giveGood(req.good, req.qty);
      throw error;
    }
    announce(req.scope, payout);
    announce(req.scope, goods);
    return quote;
  });
}

/** Stock a stand with goods for nothing back, so a new private stand has something to sell. */
export async function donateGoodsToStand(
  userId: string,
  scope: StandScope,
  stand: { placementId: string; ownerId: string } | null | undefined,
  good: TradingGood,
  qty: number,
): Promise<void> {
  assertOnlineStand('stock the stand');
  // Only a stand's owner stocks it, and only into that stand's own vault.
  if (!stand || stand.ownerId !== userId) throw new Error('Only the stand\'s owner can stock it.');
  if (scope.settlesMain) throw new Error('Stock a stand from that stand.');
  await assertStandVault(scope, stand);
  if (!getTradingGood(good)) throw new Error('The stand does not trade this good.');
  if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('Enter a whole number of units.');
  const { withCreatorMarketOperation } = await import('@/lib/blockchain/creatorMarketOperation');
  await withCreatorMarketOperation(standLockFor(scope), async () => {
    await assertSignedIn(userId);
    // Again under the lock: the vault may have come back meanwhile.
    await assertStandVault(scope, stand);
    if (!takeGood(good, qty)) throw new Error(shortGoodMessage(good, qty));
    try {
      const tx = await addRecord({ from: userId, to: scope.address, amount: qty, currency: goodCurrency(good),
        meta: { tradingStand: true, standKey: scope.key, standId: stand.placementId, direction: 'donation', operationId: crypto.randomUUID(), tradeLeg: 'goods' } });
      announce(scope, tx);
    } catch (error) {
      giveGood(good, qty);
      throw error;
    }
  });
}

async function payerBalance(userId: string, currency: StandCurrency): Promise<number> {
  if (currency === 'SWARM') {
    const { getSwarmBalance } = await import('@/lib/blockchain/token');
    return getSwarmBalance(userId);
  }
  const { getCreditBalance } = await import('@/lib/credits');
  return getCreditBalance(userId);
}

export async function getPlayerBalances(userId: string): Promise<{ swarm: number; credits: number }> {
  const [swarm, credits] = await Promise.all([payerBalance(userId, 'SWARM').catch(() => 0), payerBalance(userId, 'CREDITS').catch(() => 0)]);
  return { swarm, credits };
}

// ── Owner funding ────────────────────────────────────────────────────

export type StandDonationAsset =
  | { kind: 'SWARM' }
  | { kind: 'CREDITS' }
  | { kind: 'TOKEN'; contract: string; symbol?: string };

/**
 * The stand's owner adds their own SWARM, Credits or synced tokens to the
 * stand's own vault, never the main Market Vault. Anything else fails closed.
 */
export async function donateToStandVault(
  userId: string,
  scope: StandScope,
  stand: { placementId: string; ownerId: string },
  asset: StandDonationAsset,
  amount: number,
): Promise<void> {
  assertOnlineStand('fund the stand');
  if (stand.ownerId !== userId) throw new Error('Only the stand\'s owner can fund it.');
  if (scope.settlesMain) throw new Error('This stand has no vault of its own to fund.');
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter an amount above zero.');
  const { withCreatorMarketOperation } = await import('@/lib/blockchain/creatorMarketOperation');
  await withCreatorMarketOperation(standLockFor(scope), async () => {
    await assertSignedIn(userId);
    await assertStandVault(scope, stand);
    const meta = { tradingStand: true, standKey: scope.key, standId: stand.placementId, direction: 'donation', operationId: crypto.randomUUID() };
    let tx: SwarmTransaction;
    if (asset.kind === 'SWARM') {
      const { transferSwarm } = await import('@/lib/blockchain/token');
      tx = await transferSwarm({ from: userId, to: scope.address, amount: Math.round(amount * 1e6) / 1e6, meta });
    } else if (asset.kind === 'CREDITS') {
      if (!Number.isSafeInteger(amount)) throw new Error('Credits are donated in whole numbers.');
      const { deductCredits } = await import('@/lib/credits');
      await deductCredits(userId, amount, `Trading Stand: funded your stand with ${amount} credits`);
      tx = await addRecord({ from: userId, to: scope.address, amount, currency: VAULT_CREDITS_CURRENCY, meta });
    } else if (asset.kind === 'TOKEN') {
      const c = asset.contract.toLowerCase();
      const { getAvailableTokenBalance, tokenCurrency } = await import('@/lib/blockchain/deposits/customTokens');
      if (amount > getAvailableTokenBalance(userId, c) + 1e-9) throw new Error('More than your available (synced) balance.');
      tx = await addRecord({ from: userId, to: scope.address, amount: Math.round(amount * 1e8) / 1e8, currency: tokenCurrency(c),
        meta: { ...meta, ...(asset.symbol ? { ticker: asset.symbol } : {}) } });
    } else {
      throw new Error('This asset cannot be added to a stand vault. Nothing was moved.');
    }
    announce(scope, tx);
  });
}
