import { beforeEach, describe, expect, it } from 'vitest';
import { noSkills, pointsLeft, readCharacter } from '../character';
import { DICE, rollDie } from '../dice';
import { distance, landingPlace, readPlace, toPlace, type Place } from '../globe';
import { addItem, changeQuantity, readItems, removeItem } from '../items';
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
