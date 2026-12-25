/**
 * A player's items for one game. Finds arrive by themselves: `taken` is how
 * much of the shared record is already in the bag, so a find goes in once,
 * however often the record is heard, and one missed while away still comes.
 * Going back to an older save takes the later finds out again.
 */
import { addItem, gainItem, readItems, type Item } from './items';
import type { Found } from './savedGame';
import { REWARD_IDS, REWARDS } from './squares';

export interface Bag { items: Item[]; taken: Found }
/** By game id, newest last; `''` is the bag used while there is no game. */
export type Bags = Record<string, Bag>;

const MAX_BAGS = 20;
export const EMPTY_BAG: Bag = { items: [], taken: {} };

export function settleBag(bag: Bag, found: Found): Bag {
  let { items } = bag;
  const taken: Found = {};
  let changed = false;
  for (const reward of REWARD_IDS) {
    const now = found[reward] ?? 0;
    const more = now - (bag.taken[reward] ?? 0);
    if (now) taken[reward] = now;
    if (more) { items = gainItem(items, REWARDS[reward].label, more); changed = true; }
  }
  return changed ? { items, taken } : bag;
}

/** The bags once `gameId` is being played: things noted down before the game come along into it. */
export function openBag(bags: Bags, gameId: string, found: Found): Bags {
  if (!gameId) return bags;
  const loose = bags['']?.items ?? [];
  const held = bags[gameId] ?? EMPTY_BAG;
  const packed = loose.length
    ? { ...held, items: loose.reduce((list, i) => gainItem(addItem(list, i.name, 0), i.name, i.quantity), held.items) }
    : held;
  const bag = settleBag(packed, found);
  if (bag === bags[gameId]) return bags;
  const { '': _loose, [gameId]: _held, ...others } = bags;
  return { ...Object.fromEntries(Object.entries(others).slice(1 - MAX_BAGS)), [gameId]: bag };
}

export function readBags(raw: unknown): Bags {
  if (!raw || typeof raw !== 'object') return {};
  return Object.fromEntries(Object.entries(raw).slice(-MAX_BAGS).map(([id, value]) => {
    const { items, taken } = (value ?? {}) as Record<string, unknown>;
    const counts: Found = {};
    for (const reward of REWARD_IDS) {
      const count = (taken as Record<string, unknown> | undefined)?.[reward];
      if (Number.isInteger(count) && (count as number) > 0) counts[reward] = count as number;
    }
    return [id, { items: readItems(items), taken: counts }];
  }));
}
