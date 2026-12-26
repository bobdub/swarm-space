import { beforeEach, describe, expect, it } from 'vitest';
import { GAME_DAY_SECONDS, GAME_YEAR_DAYS } from '@/lib/brain/earth';
import { villageNoonSeconds, villageSolarHour } from '@/lib/brain/npc/villageSchedule';
import { _resetLifeForTest, bindLifeUser, damageLife, getLife, heldFood, isGhost, mendLife, passLife, setLifeResting, spendFood, tickLife } from '@/lib/brain/life/lifeStore';
import { recordHarvest, getHarvested } from '@/lib/remix/harvestedInventory';
import { getWorldClock } from '@/lib/time/worldClock';
import { daylightIn } from './daylight';
import { SLEEP_S, ShipDayLog, TASKS, dayAboard, liveAboard, shipClock, shipMealsLeft, taskState } from './shipDay';
import { StewPot } from './stewPot';

/** Shared-clock second of an hour on the `n`th day (hours past 24 are after midnight, on the day after). */
const at = (n: number, hour: number) => villageNoonSeconds() + (n + 100 + (hour - 12) / 24) * GAME_DAY_SECONDS;
/** She sets off at eight on the first morning. */
const T0 = at(1, 8);

const starve = () => { for (let i = 0; i < 1000; i++) tickLife({ dt: 2, swimming: false, swimMetres: 0 }); };
const under = (now: number) => {
  const log = new ShipDayLog('u1');
  log.sync(T0, now);
  return log;
};

beforeEach(() => {
  localStorage.clear();
  _resetLifeForTest();
  bindLifeUser('u1');
});

describe('the ship’s clock', () => {
  it('is the village sun, and a ship’s day turns at the village’s midnight', () => {
    for (const h of [0.1, 5.9, 6.1, 11.9, 12.1, 17.9, 18.1, 23.9]) {
      expect(shipClock(at(3, h)).hour).toBeCloseTo(villageSolarHour(at(3, h)), 5);
      expect(dayAboard(T0, at(3, h))).toBe(3);
    }
    expect([5.9, 6.1, 11.9, 12.1, 17.9, 18.1].map((h) => shipClock(at(3, h)).part)).toEqual(['early', 'morning', 'morning', 'afternoon', 'afternoon', 'night']);
    expect(dayAboard(T0, at(1, 23.9))).toBe(1);
    expect(dayAboard(T0, at(1, 24.1))).toBe(2);
    // It is the same day the bridge clock and the crew's calendar show.
    const date = (t: number) => { const c = getWorldClock(t); return c.year * GAME_YEAR_DAYS + c.dayOfYear; };
    for (const h of [23.9, 24.1, 30.1]) expect(shipClock(at(1, h)).day - shipClock(T0).day).toBe(date(at(1, h)) - date(T0));
  });
});

describe('the ship’s day', () => {
  it('has seven tasks, each done once a day, and begins again at midnight', () => {
    const log = new ShipDayLog('u1');
    expect(log.complete('shower', T0)).toBe(false); // not under way
    expect(log.sync(T0, T0)).toBe('voyage');
    expect(TASKS.map((t) => t.id)).toEqual(['eat', 'water', 'shower', 'exercise', 'engine', 'talk', 'sleep']);
    expect(log.complete('shower', T0)).toBe(true);
    expect(log.complete('shower', T0)).toBe(false);
    expect(log.sync(T0, at(1, 23.9))).toBeNull();
    expect(log.sync(T0, at(1, 24.5))).toBe('day');
    expect(log.get()).toMatchObject({ day: 2, done: [], slept: 0 });
  });

  it('keeps each task to its hours', () => {
    const states = (hour: number, eaten: boolean) => {
      localStorage.clear();
      const log = under(at(1, 8));
      if (eaten) log.eat(at(1, 8));
      const d = log.get()!;
      return TASKS.map((t) => `${t.id}:${taskState(d, t.id, shipClock(at(1, hour)).part)}`).join(' ');
    };
    expect(states(9, false)).toBe('eat:open water:open shower:open exercise:later engine:open talk:open sleep:open');
    expect(states(9, true)).toBe('eat:done water:open shower:open exercise:open engine:open talk:open sleep:open');
    expect(states(14, true)).toBe('eat:done water:open shower:missed exercise:open engine:open talk:open sleep:open');
    expect(states(14, false)).toBe('eat:missed water:open shower:missed exercise:missed engine:open talk:open sleep:open');
    expect(states(20, true)).toBe('eat:done water:open shower:missed exercise:missed engine:open talk:missed sleep:open');
    // Half past midnight: a new list, with nothing missed yet.
    expect(states(0.5, false)).toBe('eat:later water:open shower:later exercise:later engine:open talk:later sleep:open');
    localStorage.clear();
    const log = under(at(1, 8));
    expect(log.complete('exercise', at(1, 9))).toBe(false); // not before breakfast
    expect(log.complete('shower', at(1, 13))).toBe(false);
    expect(log.complete('talk', at(1, 19))).toBe(false);
    expect(log.complete('engine', at(1, 23))).toBe(true);
  });

  it('is kept over a reload, and a new voyage starts at day one', () => {
    const log = under(at(2, 8));
    log.complete('talk', at(2, 8));
    const again = new ShipDayLog('u1');
    expect(again.sync(T0, at(2, 9))).toBeNull();
    expect(again.get()!.done).toEqual(['talk']);
    expect(new ShipDayLog('u2').get()).toBeNull();
    expect(again.sync(at(5, 8), at(5, 8))).toBe('voyage');
    expect(again.get()).toMatchObject({ day: 1, done: [], served: 0, meals: 0 });
  });
});

describe('food aboard', () => {
  it('gives you two breakfasts, one a day, then you eat your own', () => {
    const log = under(at(1, 8));
    expect(shipMealsLeft(log.get()!)).toBe(2);
    // Even with a full stomach: the ship's meal is there to be enjoyed.
    expect(log.eat(at(1, 8)).ate).toBe(true);
    expect(log.get()!.done).toContain('eat');
    expect(log.eat(at(1, 9)).ate).toBe(false);
    log.sync(T0, at(2, 8));
    expect(log.eat(at(2, 8)).ate).toBe(true);
    expect(shipMealsLeft(log.get()!)).toBe(0);
    log.sync(T0, at(3, 8));
    expect(log.eat(at(3, 8)).ate).toBe(false);
    recordHarvest('good:cooked_fish', 2);
    starve();
    const hungry = getLife().hunger;
    expect(log.eat(at(3, 8)).ate).toBe(true);
    expect(getLife().hunger).toBeGreaterThan(hungry);
    expect(getHarvested('good:cooked_fish')).toBe(1);
    expect(log.get()!.done).toContain('eat');
  });

  it('serves only in the morning, but a late start still has both breakfasts to come', () => {
    const log = new ShipDayLog('u1');
    log.sync(at(1, 15), at(1, 15));
    expect(log.eat(at(1, 15)).ate).toBe(false);
    log.sync(at(1, 15), at(2, 7));
    expect(shipMealsLeft(log.get()!)).toBe(2);
  });

  it('feeds a ghost at any hour, though that is not breakfast', () => {
    const log = under(at(1, 20));
    damageLife(5000, 'shark');
    expect(isGhost()).toBe(true);
    expect(log.eat(at(1, 20)).ate).toBe(true);
    expect(isGhost()).toBe(false);
    expect(log.get()!.done).toEqual([]);
  });

  it('feeds a ghost before dawn, and still serves them that morning’s breakfast', () => {
    const log = under(at(2, 1));
    damageLife(5000, 'shark');
    expect(log.eat(at(2, 1)).ate).toBe(true);
    expect(log.get()!.done).toEqual([]);
    log.sync(T0, at(2, 8));
    expect(log.eat(at(2, 8)).ate).toBe(true);
    expect(log.get()!.done).toEqual(['eat']);
  });

  it('serves from the shared pot when the ship’s breakfast is gone', () => {
    const log = under(at(1, 8));
    const pot = new StewPot();
    recordHarvest('good:fish', 1);
    pot.share('fish', at(1, 8));
    log.eat(at(1, 8), false, pot);
    expect(pot.bowls()).toBe(1);
    expect(log.eat(at(1, 9), false, pot)).toMatchObject({ ate: false }); // full
    expect(pot.bowls()).toBe(1);
    starve();
    expect(log.eat(at(1, 9), false, pot).text).toContain('The pot is empty');
    expect(pot.bowls()).toBe(0);
  });

  it('feeds nobody from a pot that went off while it was left', () => {
    const log = under(at(1, 8));
    const pot = new StewPot();
    recordHarvest('good:fish', 1);
    pot.share('fish', at(1, 8));
    for (const day of [1, 2]) {
      log.sync(T0, at(day, 9));
      starve();
      expect(log.eat(at(day, 9), false, pot).ate).toBe(true);
    }
    // More than a real day later the bowl is still on the books until someone looks.
    log.sync(T0, at(12, 8));
    starve();
    expect(pot.bowls()).toBe(1);
    spendFood('cooked_fish', heldFood('cooked_fish')); // nothing of your own either
    const before = getLife();
    expect(log.eat(at(12, 8), false, pot)).toMatchObject({ ate: false, text: expect.stringContaining('the pot is empty') });
    expect(getLife()).toEqual(before);
    expect(log.get()!.done).not.toContain('eat');
    expect(pot.bowls()).toBe(0);
  });
});

describe('sleeping', () => {
  it('counts at any hour, adds up over one day, and takes one game hour', () => {
    const log = under(at(1, 17));
    expect(log.sleep(SLEEP_S * 0.2, at(1, 17))).toBe(false);
    expect(log.sleep(SLEEP_S * 0.4, at(1, 23))).toBe(false);
    expect(log.sleep(SLEEP_S * 0.3, at(1, 23.8))).toBe(false);
    expect(log.get()!.done).toEqual([]);
    // Midnight does not cut an unfinished hour in two.
    expect(log.sync(T0, at(1, 24.1))).toBe('day');
    expect(log.sleep(SLEEP_S * 0.1 + 1, at(1, 24.1))).toBe(true);
    expect(log.get()!.done).toEqual(['sleep']);
    expect(log.sleep(60, at(1, 24.5))).toBe(false);
    // A finished one is not carried over.
    log.sync(T0, at(2, 24.1));
    expect(log.get()).toMatchObject({ day: 3, done: [], slept: 0 });
    expect(SLEEP_S).toBeCloseTo(GAME_DAY_SECONDS / 24, 6);
  });

  it('mends Health, but slower than hunger or an empty ship takes it', () => {
    damageLife(500, 'shark');
    /** Ten minutes asleep, looked in on every `step` seconds. */
    const night = (gone: number, step: number) => {
      const before = getLife().health;
      for (let t = 0; t < 600; t += step) liveAboard(step, gone, true, true);
      return getLife().health - before;
    };
    expect(night(0, 0.5)).toBeCloseTo(120, 0);
    expect(night(1, 0.5)).toBeCloseTo(-120, 0);
    expect(night(1, 60)).toBeCloseTo(-120, 0);
    // Close to the end, one long look kills nobody that short ones would not.
    damageLife(getLife().health - 20, 'shark');
    liveAboard(60, 1, true, true);
    expect(getLife().health).toBeCloseTo(8, 0);
    // By night the ship takes nothing, and a sleeper does not hunger.
    const fed = getLife().hunger;
    liveAboard(60, 3, true, true, 0);
    expect(getLife().health).toBeCloseTo(20, 0);
    setLifeResting(true);
    tickLife({ dt: 2, swimming: false, swimMetres: 0 });
    setLifeResting(false);
    expect(getLife().hunger).toBe(fed);
    // One long look across dawn counts only the light: here its last ten seconds.
    const dawn = at(9, 6);
    expect(daylightIn(90, dawn + 10)).toBeCloseTo(10, 3);
    expect(daylightIn(90, dawn)).toBeCloseTo(0, 3);
    expect(daylightIn(90, at(9, 18) + 80)).toBeCloseTo(10, 3);
    expect(daylightIn(90, at(9, 12))).toBeCloseTo(90, 3);
    const rested = getLife().health;
    liveAboard(90, 3, true, true, daylightIn(90, dawn + 10));
    expect(getLife().health - rested).toBeCloseTo(90 * 0.2 - 10 * 1.2, 1);
    expect(fed - getLife().hunger).toBeLessThan(1);
    passLife(60_000); // days without a meal
    expect(isGhost()).toBe(true);
  });
});

describe('a cook and life support', () => {
  it('gives a second helping, and mends Health but never a ghost', () => {
    const log = under(at(1, 8));
    for (let i = 0; i < 15000; i++) tickLife({ dt: 2, swimming: false, swimMetres: 0 });
    const hungry = getLife().hunger;
    expect(log.eat(at(1, 8), true).text).toContain('second helping');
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

describe('a ghost aboard', () => {
  /** Look in every minute, as the page does, from one time to another. */
  const stay = (log: ShipDayLog, from: number, to: number) => { for (let t = from; t <= to; t += 60) log.sync(T0, t); };

  it('goes home at the end of the day after, not before', () => {
    const log = under(at(1, 20));
    damageLife(1000, 'ship');
    stay(log, at(1, 20), at(2, 29.8));
    expect(log.ghostMustLeave()).toBe(false);
    stay(log, at(2, 29.8), at(3, 6.2));
    expect(log.ghostMustLeave()).toBe(true);
  });

  it('is saved by a meal, at any hour', () => {
    const log = under(at(1, 20));
    damageLife(1000, 'ship');
    stay(log, at(1, 20), at(2, 20));
    expect(log.eat(at(2, 20)).ate).toBe(true);
    expect(isGhost()).toBe(false);
    stay(log, at(2, 20), at(3, 8));
    expect(log.ghostMustLeave()).toBe(false);
    expect(log.get()!.dawns).toBe(0);
  });

  it('loses no time while the page is out of view', () => {
    const log = under(at(1, 20));
    damageLife(1000, 'ship');
    for (let t = at(1, 20); t <= at(3, 8); t += 60) log.sync(T0, t, false);
    log.sync(T0, at(3, 8) + 1);
    expect(log.get()!.dawns).toBe(0);
  });

  it('loses no time while they are away', () => {
    const log = under(at(1, 20));
    damageLife(1000, 'ship');
    log.sync(T0, at(1, 20));
    log.sync(T0, at(4, 8)); // back after three dawns
    expect(log.ghostMustLeave()).toBe(false);
    expect(log.get()!.dawns).toBe(0);
  });

  it('does none of the tasks', () => {
    const log = under(at(1, 9));
    damageLife(1000, 'ship');
    expect(log.complete('engine', at(1, 9))).toBe(false);
  });
});

describe('the morning check-in', () => {
  it('is for the morning, once, and tells whoever listens', () => {
    const log = under(at(1, 9));
    const heard: string[] = [];
    log.onDone((task) => heard.push(task));
    expect(log.complete('morning', at(1, 9))).toBe(true);
    expect(log.complete('morning', at(1, 9))).toBe(false);
    log.eat(at(1, 9));
    log.sync(T0, at(2, 13));
    expect(log.complete('morning', at(2, 13))).toBe(false);
    expect(heard).toEqual(['morning', 'eat']);
  });
});
