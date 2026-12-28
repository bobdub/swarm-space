import { expect, it } from 'vitest';
import { earnedOf, openBag, readBags } from '../bag';

it('puts a gift in the bag once, under names like "constructor" too', () => {
  const earned = earnedOf({ found: { gold: 5 }, given: [{ name: 'Rope', quantity: 2 }, { name: 'constructor', quantity: 1 }] });
  const once = openBag({ g: { items: [{ name: 'rope', quantity: 1 }], taken: {} } }, 'g', 'me', earned);
  expect(once.g.items).toEqual([{ name: 'rope', quantity: 3 }, { name: 'Gold', quantity: 5 }, { name: 'constructor', quantity: 1 }]);
  const kept = readBags(JSON.parse(JSON.stringify(once)), 'me');
  expect(kept).toEqual(once);
  expect(openBag(kept, 'g', 'me', earned)).toBe(kept);
});

it('takes out what was sent away, once, and puts it back when the game goes back', () => {
  const bags = { g: { items: [{ name: 'Rope', quantity: 3 }], taken: {} } };
  const sent = earnedOf({ found: {}, sent: [{ name: 'Rope', quantity: 2 }] });
  const once = openBag(bags, 'g', 'me', sent);
  expect(once.g.items).toEqual([{ name: 'Rope', quantity: 1 }]);
  expect(openBag(readBags(JSON.parse(JSON.stringify(once)), 'me'), 'g', 'me', sent).g.items).toEqual(once.g.items);
  expect(openBag(once, 'g', 'me', {}).g.items).toEqual(bags.g.items);
});

it('leaves nothing behind of an item that came and went, when the game goes back to before both', () => {
  const both = earnedOf({ found: {}, given: [{ name: 'Rope', quantity: 1 }], sent: [{ name: 'rope', quantity: 1 }] });
  const empty = { g: { items: [], taken: {} } };
  const after = openBag(empty, 'g', 'me', both);
  expect(after.g).toEqual({ items: [], taken: { me: both } });
  expect(openBag(after, 'g', 'me', {}).g.items).toEqual([]);
  // Sent on before it was counted in: the bag has the rest.
  const more = earnedOf({ found: {}, given: [{ name: 'Rope', quantity: 3 }], sent: [{ name: 'Rope', quantity: 2 }] });
  expect(openBag(empty, 'g', 'me', more).g.items).toEqual([{ name: 'Rope', quantity: 1 }]);
  expect(openBag(openBag(empty, 'g', 'me', more), 'g', 'me', {}).g.items).toEqual([{ name: 'Rope', quantity: 0 }]);
});
