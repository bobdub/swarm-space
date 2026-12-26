import { beforeEach, describe, expect, it } from 'vitest';
import { noSkills, pointsLeft, readCharacter } from '../character';
import { DICE, rollDie } from '../dice';
import { distance, landingPlace, readPlace, toPlace, type Place } from '../globe';
import { addItem, changeQuantity, readItems, removeItem } from '../items';
import { openBag, readBags } from '../bag';
import { MAX_DANGER, readFind, REWARDS, rollSquare, squareOf } from '../squares';
import { loadSaved, save } from '../sessionSave';

describe('character', () => {
  const skills = { ...noSkills(), magic: 6, stealth: 3, perception: 1 };
  it('takes exactly ten points across the six skills', () => {
    expect(pointsLeft(skills)).toBe(0);
    expect(readCharacter({ name: '  Mira   Vale ', style: 'wizard', skills })).toEqual({ name: 'Mira Vale', style: 'wizard', skills });
    expect(readCharacter({ name: 'Mira', style: 'wizard', skills: { ...skills, magic: 7 } })).toBeNull();
    expect(readCharacter({ name: 'Mira', style: 'wizard', skills: { ...skills, magic: 12, stealth: -3 } })).toBeNull();
    expect(readCharacter({ name: 'Mira', style: 'wizard', skills: { ...skills, magic: 5.5, stealth: 3.5 } })).toBeNull();
  });
  it('refuses unknown styles and empty names', () => {
    expect(readCharacter({ name: 'Mira', style: 'toString', skills })).toBeNull();
    expect(readCharacter({ name: '  ', style: 'cat', skills })).toBeNull();
    expect(readCharacter(null)).toBeNull();
  });
});

describe('dice', () => {
  it('reaches every face of every die and nothing else', () => {
    for (const sides of DICE) {
      const seen = new Set(Array.from({ length: sides }, (_, i) => rollDie(sides, () => i)));
      expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: sides }, (_, i) => i + 1));
    }
  });
  it('throws away draws that would favour low faces', () => {
    const draws = [2 ** 32 - 1, 4];
    expect(rollDie(6, () => draws.shift()!)).toBe(5);
  });
});

describe('items', () => {
  beforeEach(() => sessionStorage.clear());
  it('adds, counts without going below zero, and removes', () => {
    let items = addItem(addItem([], ' Gold  coin '), 'gold coin');
    expect(items).toEqual([{ name: 'Gold coin', quantity: 2 }]);
    items = changeQuantity(items, 'Gold coin', -5);
    expect(items[0].quantity).toBe(0);
    expect(addItem(items, '   ')).toBe(items);
    expect(removeItem(items, 'Gold coin')).toEqual([]);
  });
  it('survives a reload, per person', () => {
    save('items', 'u1', [{ name: 'Key', quantity: 1 }]);
    expect(readItems(loadSaved('items', 'u1'))).toEqual([{ name: 'Key', quantity: 1 }]);
    expect(readItems(loadSaved('items', 'u2'))).toEqual([]);
  });
});

describe('places', () => {
  it('always lie on the globe', () => {
    expect(toPlace(0, 0, 5)).toEqual([0, 0, 1]);
    expect(readPlace([0, 0, 0])).toBeNull();
    expect(readPlace([Number.NaN, 0, 1])).toBeNull();
    expect(readPlace([1, 0])).toBeNull();
  });
  it('gives newcomers room, on the side facing the opening view', () => {
    const taken: Place[] = [];
    for (let i = 0; i < 8; i += 1) {
      const place = landingPlace(taken);
      expect(Math.hypot(...place)).toBeCloseTo(1, 3);
      expect(place[2]).toBeGreaterThan(0);
      for (const t of taken) expect(distance(t, place)).toBeGreaterThan(0.1);
      taken.push(place);
    }
  });
});

describe('squares', () => {
  it('follow the lines of the board', () => {
    expect(squareOf([0, 0, 1])).toEqual({ row: 4, column: 0 });
    expect(squareOf([1, 0, 0])).toEqual({ row: 4, column: 4 });
    expect(squareOf([-0.1, 0, 0.99])).toEqual({ row: 4, column: 17 });
    expect(squareOf([0, 1, 0]).row).toBe(8);
    expect(squareOf([0, -1, 0]).row).toBe(0);
  });
  it('hold six finds, each with its own second roll', () => {
    const asked: number[][] = [];
    const finds = [1, 2, 3, 4, 5, 6].map((first) => {
      const sides: number[] = [];
      asked.push(sides);
      return rollSquare((n) => { sides.push(n); return sides.length === 1 ? first : n; });
    });
    expect(finds.map((f) => [f.found, f.amount])).toEqual([['danger', 100], ['gold', 50], ['shards', 25], ['tobacco', 10], ['key', 5], ['empty', 0]]);
    expect(asked).toEqual([[6, 100], [6, 50], [6, 25], [6, 10], [6, 5], [6]]);
    expect(readFind('gold', REWARDS.gold.max + 1)).toBeNull();
    expect(readFind('danger', MAX_DANGER)).toEqual({ found: 'danger', amount: 100 });
    expect(readFind('toString', 1)).toBeNull();
  });
});

describe('the bag', () => {
  it('takes each find once, keeps what was spent spent, and goes back with an older save', () => {
    let bags = openBag({ '': { items: [{ name: 'Rope', quantity: 1 }], taken: {} } }, 'g1', 'me', { gold: 20 });
    expect(bags).toEqual({ g1: { items: [{ name: 'Rope', quantity: 1 }, { name: 'Gold', quantity: 20 }], taken: { me: { gold: 20 } } } });
    expect(openBag(bags, 'g1', 'me', { gold: 20 })).toBe(bags);
    bags = { g1: { ...bags.g1, items: changeQuantity(bags.g1.items, 'Gold', -5) } };
    bags = openBag(readBags(JSON.parse(JSON.stringify(bags)), 'me'), 'g1', 'me', { gold: 30, key: 1 });
    expect(bags.g1.items).toEqual([{ name: 'Rope', quantity: 1 }, { name: 'Gold', quantity: 25 }, { name: 'Skeleton Key', quantity: 1 }]);
    bags = openBag(bags, 'g1', 'me', { gold: 20 });
    expect(bags.g1.items.map((i) => i.quantity)).toEqual([1, 15, 0]);
    expect(openBag(bags, 'g2', 'me', { gold: 1 }).g1).toBe(bags.g1);
    expect(openBag(bags, 'g2', 'me', {})).toBe(bags);
  });

  it('counts the finds of each of a member\'s devices apart, and reads a bag from before that as this device\'s', () => {
    const old = readBags({ g1: { items: [{ name: 'Gold', quantity: 20 }], taken: { gold: 20 } } }, 'one');
    expect(old.g1.taken).toEqual({ one: { gold: 20 } });
    expect(openBag(old, 'g1', 'one', { gold: 20 })).toBe(old);
    expect(openBag(old, 'g1', 'two', {})).toBe(old);
    expect(openBag(old, 'g1', 'two', { gold: 5 }).g1).toEqual({ items: [{ name: 'Gold', quantity: 25 }], taken: { one: { gold: 20 }, two: { gold: 5 } } });
  });

  it('makes room for a new game one bag at a time', () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`g${i}`, { items: [{ name: 'Rope', quantity: 1 }], taken: {} }]));
    expect(Object.keys(openBag(many, 'new', 'me', { gold: 1 }))).toHaveLength(30);
    expect(openBag(many, 'new', 'me', { gold: 1 }).g0).toBeUndefined();
  });
});
