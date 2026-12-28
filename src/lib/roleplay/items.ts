/** Things a player has earned, and the items the table knows of (`Declared`). */
export interface Item { name: string; quantity: number }

/** What a player may write down by hand; finds always fit. */
const MAX_ITEMS = 100;
const ROOM_FOR_FINDS = 70;
const MAX_QUANTITY = 9999;
const MAX_ITEM_NAME = 60;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const cleanItemName = (raw: string): string => raw.trim().replace(/\s+/g, ' ').slice(0, MAX_ITEM_NAME);

/** Add one (or `quantity`); an item already on the list gains it instead of being listed twice. */
export function addItem(items: Item[], rawName: string, quantity = 1): Item[] {
  const name = cleanItemName(rawName);
  if (!name) return items;
  if (items.some((i) => same(i.name, name))) return changeQuantity(items, name, quantity);
  return items.length >= MAX_ITEMS ? items : [...items, { name, quantity }];
}

export function changeQuantity(items: Item[], name: string, by: number): Item[] {
  return items.map((i) => (same(i.name, name)
    ? { ...i, quantity: Math.min(MAX_QUANTITY, Math.max(0, i.quantity + by)) }
    : i));
}

/** Put `by` of something found into the list, or take it out again. */
export function gainItem(items: Item[], name: string, by: number): Item[] {
  if (items.some((i) => same(i.name, name))) return changeQuantity(items, name, by);
  return by > 0 ? changeQuantity([...items, { name, quantity: 0 }], name, by) : items;
}

/** A running total is not a bag: it only ever grows, so it is not held to what a bag may hold. */
const MAX_TALLY = 1e12;

/** Count `by` more of an item on a running total of what was given or sent. Null when the total can take no more. */
export function tallyItem(items: readonly Item[], name: string, by: number): Item[] | null {
  const held = items.find((i) => same(i.name, name));
  if (!held) return [...items, { name, quantity: by }];
  return held.quantity + by > MAX_TALLY ? null : items.map((i) => (i === held ? { ...i, quantity: i.quantity + by } : i));
}

export const findCarried = (items: readonly Item[], name: string): Item | undefined => items.find((i) => same(i.name, name));

export const removeItem = (items: Item[], name: string): Item[] => items.filter((i) => !same(i.name, name));

export function readItems(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((i): i is Item => !!i && typeof i.name === 'string' && !!i.name && Number.isInteger(i.quantity) && i.quantity >= 0)
    .slice(0, MAX_ITEMS + ROOM_FOR_FINDS)
    .map(({ name, quantity }) => ({ name, quantity }));
}

/** An item somebody told the table about, and what it adds to a roll while it is used. */
export interface Declared { name: string; boost: number }

/** How many of a player's items the others see. */
export const MAX_SHOWN = 60;

/** What a player shows the table of their items: those they have some of. */
export const shownItems = (items: readonly Item[]): Item[] => items.filter((i) => i.quantity > 0).slice(0, MAX_SHOWN);

/** The whole list is in every game message, so it stays short. */
export const MAX_DECLARED = 60;
export const MAX_BOOST = 20;

export const isBoost = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_BOOST;

export const findDeclared = (list: readonly Declared[], name: string): Declared | undefined => list.find((d) => same(d.name, name));

/** Put an item on the list, or change its boost if one is given. The same list when nothing changes. */
export function declareItem(list: Declared[], rawName: string, boost?: number): Declared[] {
  const name = cleanItemName(rawName);
  const held = findDeclared(list, name);
  if (held) return boost === undefined || boost === held.boost ? list : list.map((d) => (d === held ? { ...d, boost } : d));
  return !name || list.length >= MAX_DECLARED ? list : [...list, { name, boost: boost ?? 0 }];
}

export function readDeclared(raw: unknown): Declared[] {
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_DECLARED).reduce<Declared[]>((list, d) =>
    (typeof d?.name === 'string' ? declareItem(list, d.name, isBoost(d.boost) ? d.boost : 0) : list), []);
}
