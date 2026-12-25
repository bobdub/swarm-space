/**
 * What a Trading Stand may hand over, checked by every peer from the ledger
 * alone (`payoutRules.ts`): goods for a payment, a payment for goods, and the
 * owner's share of what they buy at their own stand.
 *
 * Goods are gathered in the world, not on the ledger, so a peer can check that
 * the stand received them but not where they came from.
 */
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { CREATOR_VAULT_COMMUNITY_SHARE, CREATOR_VAULT_CREATOR_SHARE, CREDIT_TO_SWARM_RATIO } from '@/lib/blockchain/types';
import { MARKET_VAULT_FLOOR_SHARE, MARKET_VAULT_MAX_TRADE_SHARE, TOKEN_VIRTUAL_RESERVE } from '@/lib/blockchain/marketVaultPricing';
import { VAULT_CREDITS_CURRENCY, vaultTokenHeld, vaultTotalsOf } from '@/lib/blockchain/poolLedger';
import { GOOD_CURRENCY_PREFIX, isTokenCurrency, standTotalsOf } from './standTotals';
import { getTradingGood } from './pricing';

/** Prices are quoted from mined blocks, so other trades may land first. */
const SLIPPAGE = 1.25;
const EPS = 1e-6;

interface StandPayoutContext {
  ledger: readonly SwarmTransaction[];
  pool: number;
  balance: number;
  signer: string;
}

/** What an entry really moves. Only a `token_transfer` moves SWARM, whatever another kind names as its currency. */
function currencyOf(tx: SwarmTransaction): string {
  if (tx.type === 'token_transfer') return 'SWARM';
  const currency = tx.type === 'custom_token_transfer' ? String(tx.meta?.currency ?? '') : '';
  return currency === 'SWARM' ? '' : currency;
}

const isGoods = (tx: SwarmTransaction) => tx.type === 'custom_token_transfer' && currencyOf(tx).startsWith(GOOD_CURRENCY_PREFIX);

/** SWARM value of `qty` units moving the stand's stock from `from` to `to`. */
function goodsValue(currency: string, from: number, to: number): number {
  const good = getTradingGood(currency.slice(GOOD_CURRENCY_PREFIX.length));
  if (!good) return NaN;
  const K = good.virtualReserve;
  return good.baseSwarm * K * Math.abs(Math.log((to + K) / (from + K)));
}

/**
 * SWARM per unit of `currency`: the least and the most the market can put on
 * it. Credits run from 100 to 200 to the SWARM as the Market Vault thins.
 */
function unitValue(currency: string, c: StandPayoutContext): { low: number; high: number } | null {
  if (currency === 'SWARM') return { low: 1, high: 1 };
  if (currency === VAULT_CREDITS_CURRENCY) return { low: 1 / (2 * CREDIT_TO_SWARM_RATIO), high: 1 / CREDIT_TO_SWARM_RATIO };
  if (!isTokenCurrency(currency)) return null;
  const held = vaultTokenHeld(vaultTotalsOf(c.ledger), currency);
  const price = (Math.max(0, c.pool) * (1 - MARKET_VAULT_FLOOR_SHARE)) / (TOKEN_VIRTUAL_RESERVE + held);
  return price > 0 ? { low: price, high: price } : null;
}

/** Whoever first stocked or funded the stand owns it. */
const founderOf = (ledger: readonly SwarmTransaction[], address: string): string | undefined =>
  ledger.find((t) => t.to === address && t.meta?.direction === 'donation')?.from;

export function standPayoutStands(tx: SwarmTransaction, c: StandPayoutContext): boolean {
  if ((tx.type !== 'token_transfer' && tx.type !== 'custom_token_transfer') || tx.to !== c.signer) return false;
  const { operationId, tradeLeg } = tx.meta ?? {};
  if (typeof operationId !== 'string' || !operationId) return false;
  const legs = c.ledger.filter((t) => t.meta?.operationId === operationId);
  // Each leg of a trade is paid once.
  if (legs.some((t) => t.from === tx.from && t.meta?.tradeLeg === tradeLeg)) return false;
  const received = legs.filter((t) => t.from === tx.to && t.to === tx.from);
  const amount = Number(tx.amount);
  const currency = currencyOf(tx);

  if (tradeLeg === 'goods') {
    const payment = received.find((t) => t.meta?.tradeLeg === 'payment' && !isGoods(t));
    const worth = payment && unitValue(currencyOf(payment), c);
    if (!payment || !worth || !isGoods(tx) || !Number.isSafeInteger(amount)) return false;
    const stock = standTotalsOf(c.ledger, tx.from).stock.get(currency.slice(GOOD_CURRENCY_PREFIX.length) as never) ?? 0;
    if (amount > stock) return false;
    // The stand's vault takes what is left after the owner's and the community's shares.
    const due = goodsValue(currency, stock, stock - amount) * (1 - CREATOR_VAULT_CREATOR_SHARE - CREATOR_VAULT_COMMUNITY_SHARE);
    return Number(payment.amount) * worth.high * SLIPPAGE + EPS >= due;
  }

  if (tradeLeg === 'owner-cut') {
    const payment = received.find((t) => t.meta?.tradeLeg === 'payment' && currencyOf(t) === currency && !isGoods(t));
    if (!payment || founderOf(c.ledger, tx.from) !== tx.to) return false;
    // They paid the full price less the community's share, so theirs is 15 parts of 95.
    return amount <= Number(payment.amount) * CREATOR_VAULT_CREATOR_SHARE / (1 - CREATOR_VAULT_COMMUNITY_SHARE) + EPS;
  }

  if (tradeLeg !== 'payout' || isGoods(tx)) return false;
  const goods = received.find((t) => t.meta?.tradeLeg === 'goods' && isGoods(t));
  const worth = unitValue(currency, c);
  if (!goods || !worth) return false;
  const totals = standTotalsOf(c.ledger, tx.from);
  const qty = Math.floor(Number(goods.amount));
  const stock = totals.stock.get(currencyOf(goods).slice(GOOD_CURRENCY_PREFIX.length) as never) ?? 0;
  const held = currency === 'SWARM' ? c.balance : currency === VAULT_CREDITS_CURRENCY ? totals.credits : totals.tokens.get(currency) ?? 0;
  if (amount > held * (1 - MARKET_VAULT_FLOOR_SHARE) * MARKET_VAULT_MAX_TRADE_SHARE * SLIPPAGE) return false;
  return amount * worth.low <= goodsValue(currencyOf(goods), stock - qty, stock) * SLIPPAGE + EPS;
}
