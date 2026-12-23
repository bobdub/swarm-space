import { beforeEach, describe, expect, it } from 'vitest';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { _resetLifeForTest, bindLifeUser, damageLife, getLife, isGhost, mendLife, tickLife } from '@/lib/brain/life/lifeStore';
import { recordHarvest, getHarvested } from '@/lib/remix/harvestedInventory';
import { ShipDayLog, TASKS, shipMealsLeft } from './shipDay';

const T0 = 5000;
const day = (n: number) => T0 + (n - 1) * GAME_DAY_SECONDS + 60;

beforeEach(() => {
  localStorage.clear();
  _resetLifeForTest();
  bindLifeUser('u1');
});

describe('the ship’s day', () => {
  it('has the five tasks, each done once a day, and begins again the next', () => {
    const log = new ShipDayLog('u1');
    expect(log.complete('shower')).toBe(false); // not under way
    expect(log.sync(T0, day(1))).toBe('voyage');
    expect(TASKS.map((t) => t.id).sort()).toEqual(['eat', 'engine', 'exercise', 'shower', 'talk']);
    expect(log.complete('shower')).toBe(true);
    expect(log.complete('shower')).toBe(false);
    expect(log.sync(T0, day(1) + 5)).toBeNull();
    expect(log.sync(T0, day(2))).toBe('day');
    expect(log.get()).toMatchObject({ day: 2, done: [] });
  });

  it('is kept over a reload, and a new voyage starts at day one', () => {
    const log = new ShipDayLog('u1');
    log.sync(T0, day(2));
    log.complete('talk');
    const again = new ShipDayLog('u1');
    expect(again.sync(T0, day(2))).toBeNull();
    expect(again.get()!.done).toEqual(['talk']);
    expect(new ShipDayLog('u2').get()).toBeNull();
    expect(again.sync(T0 + 9e5, T0 + 9e5)).toBe('voyage');
    expect(again.get()).toMatchObject({ day: 1, done: [], served: 0 });
  });

  it('feeds you for two days, one meal a day, then you eat your own', () => {
    const log = new ShipDayLog('u1');
    log.sync(T0, day(1));
    expect(shipMealsLeft(log.get()!)).toBe(2);
    // Even with a full stomach: the ship's meal is there to be enjoyed.
    expect(log.eat().ate).toBe(true);
    expect(log.get()!.done).toContain('eat');
    expect(log.eat().ate).toBe(false);
    expect(shipMealsLeft(log.get()!)).toBe(1);
    log.sync(T0, day(2));
    expect(log.eat().ate).toBe(true);
    expect(shipMealsLeft(log.get()!)).toBe(0);
    log.sync(T0, day(3));
    expect(log.eat()).toMatchObject({ ate: false });
    recordHarvest('good:cooked_fish', 2);
    for (let i = 0; i < 1000; i++) tickLife({ dt: 2, swimming: false, swimMetres: 0 });
    const hungry = getLife().hunger;
    expect(log.eat().ate).toBe(true);
    expect(getLife().hunger).toBeGreaterThan(hungry);
    expect(getHarvested('good:cooked_fish')).toBe(1);
    expect(log.get()!.done).toContain('eat');
  });

  it('a missed meal from the ship is not saved up', () => {
    const log = new ShipDayLog('u1');
    log.sync(T0, day(2));
    expect(shipMealsLeft(log.get()!)).toBe(1);
  });

  it('a ship’s meal brings a ghost back', () => {
    const log = new ShipDayLog('u1');
    log.sync(T0, day(1));
    damageLife(5000, 'shark');
    expect(isGhost()).toBe(true);
    expect(log.eat().ate).toBe(true);
    expect(isGhost()).toBe(false);
  });
});

describe('a cook and life support', () => {
  it('gives a second helping, and mends Health but never a ghost', () => {
    const log = new ShipDayLog('u1');
    log.sync(T0, day(1));
    tickLife({ dt: 2, swimming: false, swimMetres: 0 });
    for (let i = 0; i < 15000; i++) tickLife({ dt: 2, swimming: false, swimMetres: 0 });
    const hungry = getLife().hunger;
    expect(log.eat(true).text).toContain('second helping');
    expect(getLife().hunger - hungry).toBeCloseTo(800, 0);
    damageLife(300, 'shark');
    const hurt = getLife().health;
    mendLife(10);
    expect(getLife().health).toBeCloseTo(hurt + 10, 3);
    damageLife(5000, 'shark');
    mendLife(10);
    expect(isGhost()).toBe(true);
    expect(getLife().health).toBe(0);
  });
});
