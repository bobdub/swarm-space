import { beforeEach, describe, expect, it } from 'vitest';
import { getHarvested, recordHarvest } from '@/lib/remix/harvestedInventory';
import { POT_MAX_BOWLS, StewPot, decodePot } from './stewPot';

const T = 10_000;
const send = (from: StewPot, to: StewPot, now = T) => to.hear(JSON.parse(JSON.stringify(from.wire())), now);

beforeEach(() => localStorage.clear());

describe('the stew pot', () => {
  it('turns food from your bag into bowls anyone aboard can have', () => {
    const [ann, bob] = [new StewPot(), new StewPot()];
    recordHarvest('good:shark', 1);
    recordHarvest('good:egg', 3);
    expect(ann.share('shark', T)).toBe(2);
    expect(ann.share('egg', T)).toBe(1);
    expect(ann.share('egg', T)).toBe(0); // two to a bowl, and one left
    expect(getHarvested('good:egg')).toBe(1);
    expect(ann.share('stone', T)).toBe(0);
    send(ann, bob);
    expect(bob.bowls()).toBe(3);
    expect(bob.serve(T)).toBe(true);
    send(bob, ann);
    send(ann, bob);
    expect([ann.bowls(), bob.bowls()]).toEqual([2, 2]);
  });

  it('comes out the same in any order, and outlasts whoever filled it', () => {
    const [ann, bob, cat] = [new StewPot(), new StewPot(), new StewPot()];
    recordHarvest('good:fish', 2);
    ann.share('fish', T);
    bob.share('fish', T);
    const old = ann.wire()!;
    send(ann, bob);
    bob.serve(T + 5);
    send(bob, cat); // never met Ann
    cat.hear(old, T + 6);
    expect(cat.bowls()).toBe(1);
  });

  it('never owes a bowl: food put in after two shared the last one still counts', () => {
    const [ann, bob] = [new StewPot(), new StewPot()];
    recordHarvest('good:fish', 2);
    ann.share('fish', T);
    send(ann, bob);
    ann.serve(T);
    bob.serve(T);
    send(ann, bob);
    expect(bob.bowls()).toBe(0);
    bob.share('fish', T);
    expect(bob.bowls()).toBe(1);
  });

  it('is kept over a reload, holds so much, and is thrown out after a day', () => {
    const pot = new StewPot();
    recordHarvest('good:fish', POT_MAX_BOWLS + 1);
    for (let i = 0; i <= POT_MAX_BOWLS; i++) pot.share('fish', T);
    expect(pot.bowls()).toBe(POT_MAX_BOWLS);
    expect(getHarvested('good:fish')).toBeGreaterThanOrEqual(1);
    const again = new StewPot();
    again.recall(T + 60);
    expect(again.bowls()).toBe(POT_MAX_BOWLS);
    expect(again.serve(T + 25 * 3600)).toBe(false);
    send(pot, again, T + 25 * 3600);
    expect(again.bowls()).toBe(0);
  });

  it('serves nobody the tally has no room for, so every tally sent can be read', () => {
    const crowd = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`eater${i}`, [1, 0, T]]));
    const pot = new StewPot();
    pot.hear(crowd, T);
    expect(pot.bowls()).toBe(64);
    expect(pot.canServe(T)).toBe(false);
    expect(pot.serve(T)).toBe(false);
    expect(decodePot(pot.wire(), T)).not.toBeNull();
    // Someone already in it still eats.
    localStorage.setItem('raven-stew-v1', JSON.stringify({ me: 'eater3', tally: crowd }));
    const known = new StewPot();
    known.recall(T);
    expect(known.serve(T)).toBe(true);
    expect(decodePot(known.wire(), T)).not.toBeNull();
  });

  it('ignores nonsense from the network', () => {
    expect(decodePot({ abcd: [1, 0, T] }, T)).toEqual({ abcd: [1, 0, T] });
    for (const bad of [null, [], 'x', { abcd: [1.5, 0, T] }, { abcd: [-1, 0, T] }, { abcd: [1, 0, T + 99] }, { 'no spaces': [1, 0, T] }, { abcd: 5 }, { abcd: [1e9, 0, T] }]) {
      expect(decodePot(bad, T)).toBeNull();
    }
  });
});
