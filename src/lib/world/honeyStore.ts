/**
 * honeyStore — each player can take honey from a hive once a day.
 *
 * "A day" is the epoch day on the network clock, so the hive is ready again
 * at the same instant for everyone, whatever their device's clock says. It is
 * remembered for the account, on all of its devices (`accountKept.ts`), so
 * neither a reload nor another device refills the comb.
 */

import { AccountKept } from '@/lib/account/accountKept';
import { networkNow } from '@/lib/time/networkClock';
import { epochDay } from '@/lib/time/networkStamp';

/** Honey a player takes from a hive in one visit (its own good, traded at the Trading Stand). */
export const HONEY_PER_DAY = 3;

/** The hives emptied, by day. */
type HoneyDays = Record<string, string[]>;
/** Only today counts; a few are kept in case a device's clock runs ahead. */
const DAYS_KEPT = 4;
const OLD_PREFIX = 'swarm.honey.lastDay.';

/** One key a hive, as this browser kept it before. */
function oldKeys(): string[] {
  try { return Object.keys(localStorage).filter((k) => k.startsWith(OLD_PREFIX)); } catch { return []; }
}

export const honeyTaken = new AccountKept<HoneyDays>({
  key: 'swarm.honey.days',
  empty: {},
  read: (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter(([day, hives]) => /^\d{4}-\d\d-\d\d$/.test(day) && Array.isArray(hives))
      .map(([day, hives]) => [day, (hives as unknown[]).filter((h): h is string => typeof h === 'string')]))
    : null),
  join: (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().slice(-DAYS_KEPT)
    .map((day) => [day, [...new Set([...a[day] ?? [], ...b[day] ?? []])].sort()])),
  before: {
    read: () => {
      const days: HoneyDays = {};
      for (const key of oldKeys()) (days[localStorage.getItem(key)!] ??= []).push(key.slice(OLD_PREFIX.length));
      return Object.keys(days).length ? days : null;
    },
    drop: () => { for (const key of oldKeys()) localStorage.removeItem(key); },
  },
});

/** True if this player has not yet taken honey from `hiveId` today. */
export function canCollectHoney(hiveId: string, now = networkNow()): boolean {
  return !honeyTaken.now()[epochDay(now)]?.includes(hiveId);
}

/** Take today's honey. Returns how much, or 0 if it was already taken today. */
export function collectHoney(hiveId: string, now = networkNow()): number {
  if (!canCollectHoney(hiveId, now)) return 0;
  honeyTaken.add({ [epochDay(now)]: [hiveId] });
  return HONEY_PER_DAY;
}

export function _resetHoneyForTest(): void {
  honeyTaken.forget();
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('swarm.honey.')) localStorage.removeItem(k);
  } catch { /* noop */ }
}
