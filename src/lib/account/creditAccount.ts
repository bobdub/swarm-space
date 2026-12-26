/**
 * creditAccount — one Credits balance for an account on several devices.
 *
 * Credits are kept on each member's own devices (`credits.ts`). Entries
 * (`creditTransactions`) have ids, so a set of them joins without counting any
 * twice: a transfer both devices received is one transfer. Some changes have
 * no entry of their own, and balances from before this are not explained by
 * their entries either; each device keeps that remainder in its own row of the
 * balance record. The balance is every entry once, plus every device's row.
 *
 * This makes one member's devices agree. It doesn't prove a balance to anyone
 * else: two devices kept apart can still each spend the same Credits, and the
 * balance then goes below zero (`owed`) when they meet.
 */
import { addToBalance, countEntry, getCreditBalanceRecord, isCountedFor, withCreditLock } from '@/lib/credits';
import { isCreditAmount } from '@/lib/creditAmount';
import { get, getAll, put } from '@/lib/store';
import { networkIso } from '@/lib/time/networkStamp';
import type { CreditBalance, CreditTransaction, User } from '@/types';

export type CreditRows = NonNullable<CreditBalance['rows']>;

const MAX_ROWS = 256;
/** Balances are kept to a millionth, so sums on two devices never differ in the last binary digit. */
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;

/** What a set of entries adds up to for `userId`. An achievement pays once, whichever device it was reached on. */
export function entriesTotal(userId: string, entries: Iterable<CreditTransaction>): number {
  let total = 0;
  const achievements = new Set<string>();
  for (const tx of entries) {
    if (tx.type === 'achievement_reward' && tx.meta?.achievementId) {
      if (achievements.has(tx.meta.achievementId)) continue;
      achievements.add(tx.meta.achievementId);
    }
    if (tx.toUserId === userId) total += tx.amount;
    if (tx.fromUserId === userId) total -= tx.amount;
  }
  return total;
}

/** Entries of this account, as another of its devices would send them. */
export function readCreditEntries(userId: string, raw: unknown): CreditTransaction[] {
  if (!Array.isArray(raw)) return [];
  return (raw as (Partial<CreditTransaction> | null)[]).filter((tx): tx is CreditTransaction => !!tx
    && typeof tx.id === 'string' && tx.id.length > 0 && tx.id.length <= 300
    && typeof tx.fromUserId === 'string' && typeof tx.toUserId === 'string'
    && (tx.fromUserId === userId || tx.toUserId === userId)
    && typeof tx.type === 'string' && typeof tx.createdAt === 'string' && isCreditAmount(tx.amount));
}

function readRows(raw: unknown): CreditRows {
  const rows: CreditRows = {};
  if (!raw || typeof raw !== 'object') return rows;
  for (const [id, row] of Object.entries(raw as CreditRows).slice(0, MAX_ROWS)) {
    if (id && id.length <= 300 && id !== '__proto__' && Number.isFinite(row?.v) && Number.isSafeInteger(row?.rev) && row.rev > 0) {
      rows[id] = { v: row.v, rev: row.rev };
    }
  }
  return rows;
}

/** Entries counted in this account's balance here. One another account of this browser brought is not, yet. */
async function entriesOf(userId: string): Promise<CreditTransaction[]> {
  return (await getAll<CreditTransaction>('creditTransactions')).filter((tx) => (tx.fromUserId === userId || tx.toUserId === userId)
    && isCountedFor(tx, userId));
}

/** Everything the record holds, whether or not it can be spent yet. */
const wholeOf = (record: CreditBalance) => record.balance - (record.owed ?? 0) + (record.pendingDelta ?? 0);

/** The record's rows with this device's own brought up to date. */
function ownRowUpdated(record: CreditBalance, entries: CreditTransaction[]): CreditRows {
  const id = (record.ownRow ??= crypto.randomUUID());
  const rows = { ...record.rows };
  const others = Object.entries(rows).reduce((sum, [who, row]) => (who === id ? sum : sum + row.v), 0);
  const v = tidy(wholeOf(record) - entriesTotal(record.userId, entries) - others);
  if (!rows[id] || Math.abs(rows[id].v - v) > 1e-9) rows[id] = { v, rev: (rows[id]?.rev ?? 0) + 1 };
  return rows;
}

/** This account's rows and entries as this device has them now. */
export function creditStateFor(userId: string): Promise<{ rows: CreditRows; entries: CreditTransaction[] }> {
  return withCreditLock(userId, async () => {
    const record = { ...await getCreditBalanceRecord(userId) };
    const entries = await entriesOf(userId);
    const rows = ownRowUpdated(record, entries);
    if (JSON.stringify(rows) !== JSON.stringify(record.rows)) await put('creditBalances', { ...record, rows });
    return { rows, entries: entries.map(({ countedFor: _here, ...tx }) => tx) };
  });
}

/** Join what another device of this account sent. Returns whether the balance changed. */
export async function acceptCreditState(userId: string, sent: { rows?: unknown; entries?: unknown }): Promise<boolean> {
  const changed = await withCreditLock(userId, async () => {
    const record = { ...await getCreditBalanceRecord(userId) };
    const held = await entriesOf(userId);
    const rows = ownRowUpdated(record, held);
    const known = new Set(held.map((tx) => tx.id));
    const fresh = readCreditEntries(userId, sent.entries).filter((tx) => !known.has(tx.id) && known.add(tx.id));
    for (const tx of fresh) await countEntry(userId, tx);

    for (const [who, row] of Object.entries(readRows(sent.rows))) {
      if (who !== record.ownRow && !(rows[who]?.rev >= row.rev)) rows[who] = row;
    }

    const before = wholeOf(record);
    const entries = [...held, ...fresh];
    const total = tidy(entriesTotal(userId, entries) + Object.values(rows).reduce((sum, row) => sum + row.v, 0));
    record.rows = rows;
    addToBalance(record, total - before);
    record.balance = tidy(record.balance);
    const moved = (mine: 'toUserId' | 'fromUserId') => entries.reduce((sum, tx) => (tx[mine] === userId ? sum + tx.amount : sum), 0);
    record.totalEarned = Math.max(record.totalEarned, tidy(moved('toUserId')));
    record.totalSpent = Math.max(record.totalSpent, tidy(moved('fromUserId')));
    record.lastUpdated = networkIso();
    await put('creditBalances', record);
    if (Math.abs(total - before) < 1e-9 && fresh.length === 0) return null;
    return record;
  });
  if (!changed) return false;
  const user = await get<User>('users', userId);
  if (user) await put('users', { ...user, credits: changed.balance });
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('credits:transaction', { detail: { userId, mirrored: true } }));
  return true;
}
