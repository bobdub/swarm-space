/**
 * A player's items for one game. Finds and the Dragon-Master's gifts arrive by themselves: `taken` is how
 * much of the shared record is already in the bag, so a find goes in once,
 * however often the record is heard, and one missed while away still comes.
 * Going back to an older save takes the later finds out again.
 *
 * The bag goes with the member to their other devices (`account/recordKinds.ts`),
 * but each device is a player of its own in the game record. So `taken` is kept
 * for each, and a device only ever settles its own.
 */
import { addItem, gainItem, readItems, type Item } from './items';
import type { Share } from './savedGame';
import { REWARD_IDS, REWARDS, type Reward } from './squares';

/** What the shared record says a player got: finds by their id, gifts by `item:` and their name. What they sent away is counted by `sent:` and its name. */
export type Earned = Record<string, number>;
const GIFT = 'item:';
const SENT = 'sent:';

export const earnedOf = (share: Pick<Share, 'found' | 'given' | 'sent'> | undefined): Earned => ({
  ...share?.found, ...Object.fromEntries((share?.given ?? []).map((i) => [GIFT + i.name, i.quantity])),
  ...Object.fromEntries((share?.sent ?? []).map((i) => [SENT + i.name, i.quantity])),
});

const isReward = (id: string): id is Reward => REWARD_IDS.includes(id as Reward);
const nameOf = (id: string): string => (isReward(id) ? REWARDS[id].label : id.slice(id.indexOf(':') + 1));

export interface Bag { items: Item[]; /** By the peer id of the device that found it. */ taken: Record<string, Earned> }
/** By game id, newest last; `''` is the bag used while there is no game. */
export type Bags = Record<string, Bag>;

const MAX_BAGS = 20;
export const EMPTY_BAG: Bag = { items: [], taken: {} };

const isRow = (raw: unknown): raw is Record<string, unknown> => !!raw && typeof raw === 'object' && !Array.isArray(raw);
/** From before finds were kept for each device. */
export const isOldBag = (raw: unknown): boolean => isRow(raw) && isRow(raw.taken) && Object.values(raw.taken).some((v) => typeof v === 'number');
export const isBag = (raw: unknown): raw is Bag => isRow(raw) && Array.isArray(raw.items) && isRow(raw.taken) && Object.values(raw.taken).every(isRow);
export const isEmptyBag = ({ items, taken }: Bag): boolean => !items?.length && !Object.keys(taken ?? {}).length;

export function settleBag(bag: Bag, self: string, found: Earned): Bag {
  let { items } = bag;
  const { [self]: had = {}, ...others } = bag.taken;
  const taken: Earned = {};
  let changed = false;
  // One item can be found, given and sent on. What the bag gains is the sum of those, so that
  // an item that came and went again leaves nothing behind, whichever is counted first.
  const gains = new Map<string, { name: string; by: number }>();
  for (const reward of new Set([...Object.keys(found), ...Object.keys(had)])) {
    const now = found[reward] ?? 0;
    const more = now - (had[reward] ?? 0);
    if (now) taken[reward] = now;
    if (!more) continue;
    changed = true;
    const name = nameOf(reward);
    const gain = gains.get(name.toLowerCase()) ?? { name, by: 0 };
    gain.by += reward.startsWith(SENT) ? -more : more;
    gains.set(name.toLowerCase(), gain);
  }
  for (const { name, by } of gains.values()) if (by) items = gainItem(items, name, by);
  return changed ? { items, taken: Object.keys(taken).length ? { ...others, [self]: taken } : others } : bag;
}

/** The bags once `gameId` is being played: things noted down before the game come along into it. */
export function openBag(bags: Bags, gameId: string, self: string, found: Earned): Bags {
  if (!gameId) return bags;
  const loose = bags['']?.items ?? [];
  const held = bags[gameId] ?? EMPTY_BAG;
  const packed = loose.length
    ? { ...held, items: loose.reduce((list, i) => gainItem(addItem(list, i.name, 0), i.name, i.quantity), held.items) }
    : held;
  const bag = settleBag(packed, self, found);
  if (bag === held) return bags;
  const { '': _loose, [gameId]: _held, ...others } = bags;
  const kept = Object.entries(others);
  // Only the oldest goes: with those of other devices there can be more, and dropping them here drops them everywhere.
  return { ...Object.fromEntries(kept.slice(!_held && kept.length >= MAX_BAGS ? 1 : 0)), [gameId]: bag };
}

function readFound(raw: unknown): Earned {
  const counts: Earned = {};
  for (const [reward, count] of Object.entries(isRow(raw) ? raw : {})) {
    if (!isReward(reward) && !reward.startsWith(GIFT) && !reward.startsWith(SENT)) continue;
    if (Number.isInteger(count) && (count as number) > 0) counts[reward] = count as number;
  }
  return counts;
}

export function readBags(raw: unknown, self: string): Bags {
  if (!isRow(raw)) return {};
  return Object.fromEntries(Object.entries(raw).map(([id, value]) => {
    const { items, taken } = isRow(value) ? value : {};
    const byDevice = isOldBag(value) ? { [self]: taken } : isRow(taken) ? taken : {};
    const read = Object.entries(byDevice).map(([device, found]) => [device, readFound(found)] as const);
    return [id, { items: readItems(items), taken: Object.fromEntries(read.filter(([, found]) => Object.keys(found).length)) }];
  }));
}
