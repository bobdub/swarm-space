import { expect, it } from 'vitest';
import { TABLET_VERSES } from '../emberIsle/tabletWords';

it("has the traveler's whole song on the tablet, as the book words it", () => {
  expect(TABLET_VERSES.map((v) => v.length)).toEqual([3, 3, 3, 3, 2]);
  for (const verse of TABLET_VERSES) expect(verse[0]).toMatch(/^A myth, a myth, /);
  expect(TABLET_VERSES.flat().at(-1)).toBe('Enter at your own risk to see.');
});
