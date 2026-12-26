/**
 * bagRows — an account's supplies, counted so that several devices agree.
 *
 * Every device keeps one row: how much of each thing it ever put in and took
 * out. A device only changes its own row and both numbers only grow, so two
 * copies are joined by taking the larger number, in any order and any number
 * of times. What is held is everything in, less everything out. When two
 * devices spent the same thing while apart that falls below zero: nothing is
 * held, and later gathers make it up first.
 */
export type BagTally = [into: number, out: number];
export type BagRow = Record<string, BagTally>;
export type BagRows = Record<string, BagRow>;

/** The supplies a new account starts with: one shared row, so they count once however many devices it has. */
export const STARTER_ROW = 'starter';
export const STARTER_ATOMS: readonly (readonly [string, number])[] = [['H', 24], ['O', 12], ['C', 12], ['N', 4]];

const MAX_ROWS = 256;
const MAX_KEYS = 4_000;
const MAX_NAME = 300;
const MAX_TALLY = 1e12;

const isTally = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= MAX_TALLY;
const isName = (s: string) => s.length > 0 && s.length <= MAX_NAME && s !== '__proto__';

/** Rows read from storage or from another device; anything unsound is left out. */
export function readBagRows(raw: unknown): BagRows {
  const rows: BagRows = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return rows;
  for (const [id, row] of Object.entries(raw).slice(0, MAX_ROWS)) {
    if (!isName(id) || !row || typeof row !== 'object') continue;
    const read: BagRow = {};
    for (const [key, tally] of Object.entries(row).slice(0, MAX_KEYS)) {
      if (isName(key) && Array.isArray(tally) && isTally(tally[0]) && isTally(tally[1])) read[key] = [tally[0], tally[1]];
    }
    rows[id] = read;
  }
  return rows;
}

/** Join `from` into `into`. Returns whether anything changed. */
export function mergeBagRows(into: BagRows, from: BagRows): boolean {
  let changed = false;
  for (const [id, row] of Object.entries(from)) {
    const mine = (into[id] ??= {});
    for (const [key, [a, b]] of Object.entries(row)) {
      const held = mine[key];
      if (held && held[0] >= a && held[1] >= b) continue;
      mine[key] = [Math.max(held?.[0] ?? 0, a), Math.max(held?.[1] ?? 0, b)];
      changed = true;
    }
  }
  return changed;
}

/** Everything in less everything out, by key. Can be below zero (see above). */
export function bagTotals(rows: BagRows): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of Object.values(rows)) {
    for (const [key, [a, b]] of Object.entries(row)) totals.set(key, (totals.get(key) ?? 0) + a - b);
  }
  return totals;
}

/** Record a change made on device `id`. */
export function tallyBag(rows: BagRows, id: string, key: string, change: number): void {
  const row = (rows[id] ??= {});
  const [a, b] = row[key] ?? [0, 0];
  row[key] = change >= 0 ? [a + change, b] : [a, b - change];
}

/** The row every account starts from. */
export function starterRow(): BagRow {
  return Object.fromEntries(STARTER_ATOMS.map(([symbol, count]) => [symbol, [count, 0] as BagTally]));
}

/**
 * Plain counts, from before supplies belonged to an account, as the rows of
 * device `id`. The starting supplies in them go to the shared row.
 */
export function rowsFromCounts(counts: Record<string, number>, id: string): BagRows {
  const rows: BagRows = { [STARTER_ROW]: starterRow(), [id]: {} };
  const starters = new Map(STARTER_ATOMS);
  for (const key of new Set([...starters.keys(), ...Object.keys(counts)])) {
    const change = (isTally(counts[key]) ? counts[key] : 0) - (starters.get(key) ?? 0);
    if (change !== 0) tallyBag(rows, id, key, change);
  }
  return rows;
}
