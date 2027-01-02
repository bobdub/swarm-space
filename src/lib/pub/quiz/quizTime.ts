/**
 * When each Quantum Quiz ends: Thursday, 9 pm in New York, summer and winter.
 *
 * Every peer checks payouts against this, so it is plain arithmetic over New
 * York's rule (an hour ahead from the second Sunday of March to the first
 * Sunday of November) and never the browser's own time zone tables, which
 * differ between devices.
 */
import { ENTRY_PROOF_CUTOFF_MS } from '@/lib/blockchain/issuance';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Quiz no. 1 ends on Thursday 7 January 2027. */
const FIRST_THURSDAY = Date.UTC(2027, 0, 7);
const CLOSES_AT_H = 21;

/** Nobody can start a quiz in its last half hour: playing takes about ten minutes, and the answers need a block after that. */
export const LAST_ENTRY_MS = 30 * 60 * 1000;
/** What isn't finished by then is handed in as it is. */
export const HAND_IN_MS = 10 * 60 * 1000;

/** The `nth` Sunday of a month (0 = January), at midnight. */
function sunday(year: number, month: number, nth: number): number {
  const first = Date.UTC(year, month, 1);
  return first + (((7 - new Date(first).getUTCDay()) % 7) + 7 * (nth - 1)) * DAY;
}

/** The instant quiz no. `week` ends and pays out. */
export function quizCloses(week: number): number {
  const date = FIRST_THURSDAY + (week - 1) * 7 * DAY;
  const year = new Date(date).getUTCFullYear();
  const summer = date >= sunday(year, 2, 2) && date < sunday(year, 10, 1);
  return date + (CLOSES_AT_H + (summer ? 4 : 5)) * HOUR;
}

/** The instant quiz no. `week` opens: when the one before it ends, and the first with the rules it needs. */
export const quizOpens = (week: number): number => (week <= 1 ? ENTRY_PROOF_CUTOFF_MS : quizCloses(week - 1));

/** The quiz under way at `ms`, or the first one when none has begun. */
export function quizWeekAt(ms: number): number {
  let week = Math.max(1, Math.floor((ms - FIRST_THURSDAY) / (7 * DAY)));
  while (quizCloses(week) <= ms) week++;
  return week;
}
