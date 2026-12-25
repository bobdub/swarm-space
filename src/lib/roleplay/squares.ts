/**
 * The squares of the hologram, and what a piece finds on entering one.
 *
 * Two rolls: the first picks one of six finds, each as likely as the others,
 * and the second says how much of it (or how dangerous it is).
 */
import { rollUpTo } from './dice';
import type { Place } from './globe';

/** The board's lines are drawn from these, so a square is what the players see. */
export const SQUARE_ROWS = 9;
export const SQUARE_COLUMNS = 18;

export interface Square { row: number; column: number }

export function squareOf([x, y, z]: Place): Square {
  const lat = Math.asin(Math.max(-1, Math.min(1, y)));
  const lon = (Math.atan2(x, z) + Math.PI * 2) % (Math.PI * 2);
  return {
    row: Math.min(SQUARE_ROWS - 1, Math.floor((lat / Math.PI + 0.5) * SQUARE_ROWS)),
    column: Math.min(SQUARE_COLUMNS - 1, Math.floor((lon / (Math.PI * 2)) * SQUARE_COLUMNS)),
  };
}

export const sameSquare = (a: Square, b: Square): boolean => a.row === b.row && a.column === b.column;

export function readSquare(raw: unknown): Square | null {
  const { row, column } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const within = (n: unknown, end: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < end;
  return within(row, SQUARE_ROWS) && within(column, SQUARE_COLUMNS) ? { row, column } : null;
}

/** What can be earned: the name it has among a player's items, and the highest second roll. */
export const REWARDS = {
  gold: { label: 'Gold', max: 50 },
  shards: { label: 'DragonShards', max: 25 },
  tobacco: { label: 'Blueberry Tobacco', max: 10 },
  key: { label: 'Skeleton Key', max: 5 },
} as const;
export type Reward = keyof typeof REWARDS;
export const REWARD_IDS = Object.keys(REWARDS) as Reward[];

export const MAX_DANGER = 100;

export type Find =
  | { found: 'danger' | Reward; amount: number }
  | { found: 'empty'; amount: 0 };

const FIRST_ROLL = ['danger', ...REWARD_IDS, 'empty'] as const;

const highest = (found: 'danger' | Reward): number => (found === 'danger' ? MAX_DANGER : REWARDS[found].max);

/** `roll(n)` gives a whole number from 1 to n. */
export function rollSquare(roll: (sides: number) => number = rollUpTo): Find {
  const found = FIRST_ROLL[roll(FIRST_ROLL.length) - 1];
  return found === 'empty' ? { found, amount: 0 } : { found, amount: roll(highest(found)) };
}

export function readFind(found: unknown, amount: unknown): Find | null {
  if (found === 'empty') return { found, amount: 0 };
  if (found !== 'danger' && !REWARD_IDS.includes(found as Reward)) return null;
  const kind = found as 'danger' | Reward;
  return Number.isInteger(amount) && (amount as number) >= 1 && (amount as number) <= highest(kind)
    ? { found: kind, amount: amount as number } : null;
}
