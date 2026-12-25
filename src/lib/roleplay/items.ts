/** Things a player has earned. Kept on this device only. */
export interface Item { name: string; quantity: number }

const MAX_ITEMS = 100;
const MAX_QUANTITY = 9999;
const MAX_ITEM_NAME = 60;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Add one; an item already on the list gains one instead of being listed twice. */
export function addItem(items: Item[], rawName: string): Item[] {
  const name = rawName.trim().replace(/\s+/g, ' ').slice(0, MAX_ITEM_NAME);
  if (!name) return items;
  if (items.some((i) => same(i.name, name))) return changeQuantity(items, name, 1);
  return items.length >= MAX_ITEMS ? items : [...items, { name, quantity: 1 }];
}

export function changeQuantity(items: Item[], name: string, by: number): Item[] {
  return items.map((i) => (same(i.name, name)
    ? { ...i, quantity: Math.min(MAX_QUANTITY, Math.max(0, i.quantity + by)) }
    : i));
}

export const removeItem = (items: Item[], name: string): Item[] => items.filter((i) => !same(i.name, name));

export function readItems(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((i): i is Item => !!i && typeof i.name === 'string' && !!i.name && Number.isInteger(i.quantity) && i.quantity >= 0)
    .slice(0, MAX_ITEMS)
    .map(({ name, quantity }) => ({ name, quantity }));
}
