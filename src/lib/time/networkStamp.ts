/**
 * Stamps and days read from the network clock, for anything that is kept or
 * shared: ledger entries, Credits records, once-a-day limits.
 *
 * A day here is a whole 24 hours counted from the epoch, so it turns at the
 * same instant for every player whatever their device's clock or time zone
 * says. It is not the village's day (`worldClock.ts`), which lasts about 3.4
 * real hours: a daily reward on that calendar would pay seven times as often.
 */
import { networkNow } from './networkClock';

/** The network clock's current instant, as an ISO string. */
export function networkIso(): string {
  return new Date(networkNow()).toISOString();
}

/** The epoch day an instant falls in, as "YYYY-MM-DD". */
export function epochDay(ms: number = networkNow()): string {
  return new Date(ms).toISOString().slice(0, 10);
}
