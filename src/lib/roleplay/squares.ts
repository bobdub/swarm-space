/**
 * The squares of the hologram, and what a piece finds on entering one.
 *
 * Two rolls: the first picks one of six finds, each as likely as the others,
 * and the second says how much of it (or how dangerous it is). The Dragon
 * Master's own rewards join the first roll, each by its weight (`vaultPool.ts`).
 */
import { rollUpTo } from './dice';
import { toPlace, type Place } from './globe';
import { amountOf, payoutOf, PLAIN_WEIGHT, weightOf, type VaultAsset } from './vaultPool';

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

/** The ways a piece can step, as seen on the upright hologram. */
export const DIRECTIONS = ['up', 'down', 'left', 'right'] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const ARROWS: Record<Direction, string> = { up: '↑', down: '↓', left: '←', right: '→' };

export const isDirection = (value: unknown): value is Direction => DIRECTIONS.includes(value as Direction);

/**
 * Where a piece stands one square over. Left and right go round the globe; up
 * and down stop at the top and bottom rows, and give null there.
 */
export function stepPlace(place: Place, toward: Direction): Place | null {
  const [x, y, z] = place;
  const from = squareOf(place);
  const row = from.row + (toward === 'up' ? 1 : toward === 'down' ? -1 : 0);
  if (row < 0 || row >= SQUARE_ROWS) return null;
  const column = (from.column + (toward === 'right' ? 1 : toward === 'left' ? -1 : 0) + SQUARE_COLUMNS) % SQUARE_COLUMNS;
  // Kept where it stood within its square, but clear of the lines.
  const within = (n: number) => Math.max(0.2, Math.min(0.8, n));
  const up = within((Math.asin(Math.max(-1, Math.min(1, y))) / Math.PI + 0.5) * SQUARE_ROWS - from.row);
  const along = within(((Math.atan2(x, z) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * SQUARE_COLUMNS - from.column);
  const lat = ((row + up) / SQUARE_ROWS - 0.5) * Math.PI;
  const lon = ((column + along) / SQUARE_COLUMNS) * Math.PI * 2;
  return toPlace(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
}

/** How many squares a roll of this total carries a piece: one for every five over 10. */
export const stepsFor = (total: number): number => (total > 10 ? Math.ceil((total - 10) / 5) : 0);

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
  | { found: 'empty'; amount: 0 }
  /** `amount` of the asset `asset`, from the Dragon Master's vault. */
  | { found: 'vault'; amount: number; asset: string; ticker: string };

const FIRST_ROLL = ['danger', ...REWARD_IDS, 'empty'] as const;

const highest = (found: 'danger' | Reward): number => (found === 'danger' ? MAX_DANGER : REWARDS[found].max);

const LETTERS: Record<Find['found'], string> = { danger: 'd', gold: 'g', shards: 's', tobacco: 't', key: 'k', vault: 'v', empty: 'w' };
const KINDS = new Map(Object.entries(LETTERS).map(([found, letter]) => [letter, found as Find['found']]));
const LOCKED = '.';

/**
 * The squares unlocked in a game: a letter each for what was there, row by
 * row, and a dot for one still locked. Short, as every heartbeat carries it;
 * empty while all are locked.
 */
export type Opened = string;

const indexOf = ({ row, column }: Square): number => row * SQUARE_COLUMNS + column;

/** What was on a square when it was unlocked; null while it is locked. */
export const foundAt = (opened: Opened, square: Square): Find['found'] | null => KINDS.get(opened[indexOf(square)]) ?? null;

export function withOpened(opened: Opened, square: Square, found: Find['found']): Opened {
  const letters = [...(opened || LOCKED.repeat(SQUARE_ROWS * SQUARE_COLUMNS))];
  letters[indexOf(square)] = LETTERS[found];
  return letters.join('');
}

export function openSquares(opened: Opened): Array<Square & { found: Find['found'] }> {
  return [...opened].flatMap((letter, i) => {
    const found = KINDS.get(letter);
    return found ? [{ row: Math.floor(i / SQUARE_COLUMNS), column: i % SQUARE_COLUMNS, found }] : [];
  });
}

export const isFound = (raw: unknown): raw is Find['found'] => Object.keys(LETTERS).includes(raw as string);

export const readOpened = (raw: unknown): Opened =>
  (typeof raw === 'string' && raw.length === SQUARE_ROWS * SQUARE_COLUMNS && [...raw].every((l) => l === LOCKED || KINDS.has(l)) ? raw : '');

/** `roll(n)` gives a whole number from 1 to n. */
export function rollSquare(roll: (sides: number) => number = rollUpTo, vault: readonly VaultAsset[] = []): Find {
  const rewards = vault.filter((a) => weightOf(a) > 0);
  let first: number;
  if (rewards.length) {
    let value = roll(FIRST_ROLL.length * PLAIN_WEIGHT + rewards.reduce((sum, a) => sum + weightOf(a), 0));
    for (const asset of rewards) {
      if (value <= weightOf(asset)) return { found: 'vault', amount: amountOf(payoutOf(asset, roll(100))), asset: asset.id, ticker: asset.ticker };
      value -= weightOf(asset);
    }
    first = Math.ceil(value / PLAIN_WEIGHT);
  } else first = roll(FIRST_ROLL.length);
  const found = FIRST_ROLL[first - 1];
  return found === 'empty' ? { found, amount: 0 } : { found, amount: roll(highest(found)) };
}

/** How likely `asset` is to be on the next square, 0 to 1. */
export function chanceOf(asset: VaultAsset, vault: readonly VaultAsset[]): number {
  return weightOf(asset) / (FIRST_ROLL.length * PLAIN_WEIGHT + vault.reduce((sum, a) => sum + weightOf(a), 0));
}

export function readFind(found: unknown, amount: unknown): Exclude<Find, { found: 'vault' }> | null {
  if (found === 'empty') return { found, amount: 0 };
  if (found !== 'danger' && !REWARD_IDS.includes(found as Reward)) return null;
  const kind = found as 'danger' | Reward;
  return Number.isInteger(amount) && (amount as number) >= 1 && (amount as number) <= highest(kind)
    ? { found: kind, amount: amount as number } : null;
}
