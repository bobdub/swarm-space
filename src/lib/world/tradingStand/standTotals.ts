/**
 * What a Trading Stand holds, folded from ledger entries. Pure, so the ledger's
 * own rules (`standPayouts.ts`) and the stand window read the same figures.
 */
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { VAULT_CREDITS_CURRENCY } from '@/lib/blockchain/poolLedger';
import { tokenRefFromCurrency } from '@/lib/blockchain/deposits/tokenNetworks';
import { TRADING_GOODS, isTradingGood, type TradingGood } from './pricing';

export const STAND_ADDRESS_PREFIX = 'trading-stand:';
export const GOOD_CURRENCY_PREFIX = 'GOOD:';

/** `meta.direction` of what the villagers bring to the village's stand. */
export const VILLAGE_DELIVERY = 'village-delivery';

export const goodCurrency = (good: TradingGood) => `${GOOD_CURRENCY_PREFIX}${good}`;

export interface StandTotals {
  stock: Map<TradingGood, number>;
  /** Credits held at the stand address (private Cells only). */
  credits: number;
  /** Synced tokens held at the stand address, by ledger currency. */
  tokens: Map<string, number>;
  /** A token's symbol, from the `ticker` its funding carried. */
  symbols: Map<string, string>;
  seen: Set<string>;
  /** Epoch seconds up to which the villagers have delivered each good (`villageStand.ts`). */
  suppliedTo: Map<TradingGood, number>;
}

export function emptyTotals(): StandTotals {
  return { stock: new Map(), credits: 0, tokens: new Map(), symbols: new Map(), seen: new Set(), suppliedTo: new Map() };
}

export function cloneTotals(t: StandTotals): StandTotals {
  return { stock: new Map(t.stock), credits: t.credits, tokens: new Map(t.tokens), symbols: new Map(t.symbols), seen: new Set(t.seen), suppliedTo: new Map(t.suppliedTo) };
}

/** True for a synced token's ledger currency (`MINTME:0x…`, `ETHEREUM:0x…`). */
export function isTokenCurrency(currency: unknown): currency is string {
  return typeof currency === 'string' && tokenRefFromCurrency(currency) !== null;
}

/** Fold one ledger entry into the totals of the stand at `address`. */
export function stepStandTotals(t: StandTotals, tx: SwarmTransaction, address: string): void {
  if (tx.type !== 'custom_token_transfer' || (tx.from !== address && tx.to !== address)) return;
  if (t.seen.has(tx.id)) return;
  t.seen.add(tx.id);
  const m = (tx.meta ?? {}) as Record<string, unknown>;
  const amount = Number(tx.amount ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) return;
  const sign = (tx.to === address ? 1 : 0) - (tx.from === address ? 1 : 0);
  if (sign === 0) return;
  if (m.currency === VAULT_CREDITS_CURRENCY) {
    t.credits += sign * amount;
    return;
  }
  if (isTokenCurrency(m.currency)) {
    t.tokens.set(m.currency, Math.round(((t.tokens.get(m.currency) ?? 0) + sign * amount) * 1e8) / 1e8);
    if (typeof m.ticker === 'string' && m.ticker.trim()) t.symbols.set(m.currency, m.ticker.trim().slice(0, 11));
    return;
  }
  if (typeof m.currency === 'string' && m.currency.startsWith(GOOD_CURRENCY_PREFIX)) {
    const good = m.currency.slice(GOOD_CURRENCY_PREFIX.length);
    if (!isTradingGood(good)) return;
    t.stock.set(good, (t.stock.get(good) ?? 0) + sign * Math.floor(amount));
    const upTo = Number(m.suppliedTo);
    // Never dated after the entry itself.
    if (sign > 0 && m.direction === VILLAGE_DELIVERY && upTo > (t.suppliedTo.get(good) ?? 0) && upTo * 1000 <= Date.parse(tx.timestamp) + 60_000) t.suppliedTo.set(good, upTo);
  }
}

export function standTotalsOf(transactions: Iterable<SwarmTransaction>, address: string): StandTotals {
  const t = emptyTotals();
  for (const tx of transactions) stepStandTotals(t, tx, address);
  return t;
}

export function standStock(t: StandTotals): Partial<Record<TradingGood, number>> {
  const out: Partial<Record<TradingGood, number>> = {};
  for (const g of TRADING_GOODS) out[g.id] = Math.max(0, Math.floor(t.stock.get(g.id) ?? 0));
  return out;
}
