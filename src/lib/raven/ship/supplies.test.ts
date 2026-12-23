import { describe, expect, it } from 'vitest';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { villageNoonSeconds } from '@/lib/brain/npc/villageSchedule';
import { daylightAt, isNight, timeOfDaylight } from './daylight';
import type { PostId } from './shipLayout';
import { POST_FILLS_S, SUPPLIES, SUPPLY_LASTS_S, Supplies, decodeSupplies } from './supplies';

const T0 = 50_000;
const HOUR = GAME_DAY_SECONDS / 24;
/** When so much more daylight has gone by. */
const after = (t: number, light: number) => timeOfDaylight(daylightAt(t) + light);
/** An hour of the village sun; from 24 on, the next day. */
const at = (hour: number) => villageNoonSeconds() + 10 * GAME_DAY_SECONDS + (hour - 12) * HOUR;

describe('air, power and heat', () => {
  it('are full when she sets off, run down with the clock, and are never less than empty', () => {
    const s = new Supplies();
    for (const { id } of SUPPLIES) {
      expect(s.level(id, T0, T0)).toBe(1);
      expect(s.level(id, T0, after(T0, SUPPLY_LASTS_S / 2))).toBeCloseTo(0.5);
      expect(s.level(id, T0, after(T0, SUPPLY_LASTS_S * 3))).toBe(0);
    }
    // What was filled on an earlier voyage is no help, and no harm, on this one.
    s.done('engine', T0 - 5000);
    expect(s.level('power', T0, T0)).toBe(1);
  });

  it('are each filled by one of the day’s tasks', () => {
    const now = after(T0, SUPPLY_LASTS_S * 0.9);
    for (const [task, id] of [['shower', 'air'], ['engine', 'power'], ['exercise', 'heat']] as const) {
      const s = new Supplies();
      s.done(task, now);
      for (const x of SUPPLIES) expect(s.level(x.id, T0, now)).toBeCloseTo(x.id === id ? 1 : 0.1);
    }
    const s = new Supplies();
    for (const task of ['eat', 'water', 'talk', 'sleep', 'morning'] as const) s.done(task, now);
    expect(s.level('air', T0, now)).toBeCloseTo(0.1);
  });

  it('hold still from 18:00 to 6:00, so nobody need get up for them', () => {
    const s = new Supplies();
    s.done('engine', at(8));
    const dusk = s.level('power', at(0), at(18));
    expect(dusk).toBeCloseTo(1 - 10 / 36);
    for (const h of [18.1, 23, 25, 29.9]) {
      expect(isNight(at(h))).toBe(true);
      expect(s.level('power', at(0), at(h))).toBeCloseTo(dusk, 6);
    }
    expect(isNight(at(12))).toBe(false);
    expect(s.level('power', at(0), at(31))).toBeCloseTo(dusk - 1 / 36);
    // A post still fills them in the night.
    s.tick(at(0), at(26), 60, false, 'engineer');
    expect(s.level('power', at(0), at(26))).toBeCloseTo(dusk + 60 / POST_FILLS_S);
    for (const h of [6.5, 12, 17.9, 40]) expect(timeOfDaylight(daylightAt(at(h)))).toBeCloseTo(at(h), 4);
  });

  it('last from the earliest a task can be done one day to the latest the next', () => {
    expect(SUPPLY_LASTS_S).toBeGreaterThanOrEqual((24 + 12) * HOUR - 1e-6); // exercise: 6:00 to 18:00
  });

  it('come back slowly from a post, and at once at an open door', () => {
    const s = new Supplies();
    let now = after(T0, SUPPLY_LASTS_S * 2);
    const run = (seconds: number, open: boolean, post: PostId | null) => {
      for (let i = 0; i < seconds * 10; i++) s.tick(T0, now += 0.1, 0.1, open, post);
    };
    run(POST_FILLS_S / 2, false, 'life');
    expect(s.level('air', T0, now)).toBeCloseTo(0.5, 1);
    expect(s.level('heat', T0, now)).toBeCloseTo(0.5, 1);
    expect(s.level('power', T0, now)).toBe(0);
    run(POST_FILLS_S + 5, false, 'engineer');
    expect(s.level('power', T0, now)).toBeGreaterThan(0.95);
    run(1, true, null);
    expect(s.level('air', T0, now)).toBeCloseTo(1, 3);
    s.tick(T0, now, 0.1, false, null);
    expect(s.level('power', T0, now)).toBeCloseTo(1, 1);
  });

  it('read the same on every device, whatever order the news comes in', () => {
    const [ann, bob, cat] = [new Supplies(), new Supplies(), new Supplies()];
    const now = T0 + 4000;
    ann.done('shower', now);
    const old = JSON.parse(JSON.stringify(ann.wire()));
    bob.done('exercise', now + 100);
    ann.done('shower', now + 200);
    const news = [old, ann.wire(), bob.wire()];
    for (const s of [ann, bob]) for (const n of news) s.hear(n, now + 300);
    for (const n of news.reverse()) cat.hear(n, now + 300);
    expect(ann.wire()).toEqual(bob.wire());
    expect(cat.wire()).toEqual(bob.wire());
  });

  it('believe nothing impossible from the network', () => {
    expect(decodeSupplies({ air: 5, power: 6, heat: 7, tea: 9 }, 10)).toEqual({ air: 5, power: 6, heat: 7 });
    for (const bad of [null, 'x', { air: 99 }, { air: -1 }, { heat: 'warm' }, { power: NaN }]) expect(decodeSupplies(bad, 10)).toBeNull();
  });
});
