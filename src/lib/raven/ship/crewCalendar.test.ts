import { beforeEach, describe, expect, it } from 'vitest';
import { GAME_DAY_SECONDS, GAME_YEAR_DAYS } from '@/lib/brain/earth';
import { villageNoonSeconds } from '@/lib/brain/npc/villageSchedule';
import { CrewCalendar, SETTLE_S, decodeCalendar } from './crewCalendar';

/** `hour` on day `day` (1 = the first of Year 1). */
const at = (day: number, hour = 12) => villageNoonSeconds() + (day - 1) * GAME_DAY_SECONDS + ((hour - 12) / 24) * GAME_DAY_SECONDS;
const send = (from: CrewCalendar, to: CrewCalendar, now: number) => to.hear(JSON.parse(JSON.stringify(from.wire(now) ?? undefined) ?? 'null') ?? undefined, now);

beforeEach(() => localStorage.clear());

describe('the crew calendar', () => {
  it('lets one person a day check it off, for everyone', () => {
    const [ann, bob] = [new CrewCalendar(), new CrewCalendar()];
    const now = at(40);
    expect(ann.today(now)).toBe('open');
    expect(ann.check(now, true)).toBe(true);
    expect(ann.check(now + 1, true)).toBe(false);
    send(ann, bob, now + 1);
    expect([ann.today(now + 1), bob.today(now + 1)]).toEqual(['you', 'crew']);
    expect(bob.check(now + 2, true)).toBe(false);
    expect(ann.due(now + SETTLE_S - 1)).toBeNull();
    expect(ann.due(now + SETTLE_S + 0.1)).toBe(40);
    expect(ann.due(now + SETTLE_S + 1)).toBeNull();
    expect(bob.due(now + 100)).toBeNull();
  });

  it('opens again at midnight and remembers the days before', () => {
    const [ann, bob] = [new CrewCalendar(), new CrewCalendar()];
    ann.check(at(3, 23.9), true);
    expect(ann.today(at(4, 0.1))).toBe('open');
    send(ann, bob, at(4, 0.1));
    expect(bob.check(at(4, 0.2), true)).toBe(true);
    send(bob, ann, at(4, 1));
    expect([...ann.checked(at(4, 1))].sort()).toEqual([3, 4]);
    expect(ann.today(at(4, 1))).toBe('crew');
  });

  it('rewards only the first of two who checked at the same moment, whichever news comes first', () => {
    const [ann, bob] = [new CrewCalendar(), new CrewCalendar()];
    const now = at(9);
    ann.check(now, true);
    bob.check(now + 0.5, true);
    const fromAnn = ann.wire(now + 1);
    send(bob, ann, now + 1);
    bob.hear(fromAnn, now + 1);
    expect([ann.today(now + 1), bob.today(now + 1)]).toEqual(['you', 'crew']);
    expect([ann.due(now + 10), bob.due(now + 10)]).toEqual([9, null]);
  });

  it('settles two check-offs made just before midnight, also at the turn of a year', () => {
    for (const day of [9, GAME_YEAR_DAYS]) {
      const [ann, bob] = [new CrewCalendar(), new CrewCalendar()];
      const midnight = at(day + 1, 0);
      ann.check(midnight - 2, true);
      bob.check(midnight - 1, true);
      const [fromAnn, fromBob] = [ann.wire(midnight + 0.1), bob.wire(midnight + 0.1)];
      ann.hear(fromBob, midnight + 0.1);
      bob.hear(fromAnn, midnight + 0.1);
      expect([ann.due(midnight + 10), bob.due(midnight + 10)]).toEqual([day, null]);
      expect(ann.today(midnight + 10)).toBe('open');
      // Said on the old year's page, heard on the new one.
      const [cat, dan] = [new CrewCalendar(), new CrewCalendar()];
      cat.check(midnight - 2, true);
      dan.check(midnight - 1, true);
      dan.hear(cat.wire(midnight - 0.5), midnight + 0.1);
      expect(dan.due(midnight + 10)).toBeNull();
    }
  });

  it('keeps yesterday’s reward when the next day is checked before it is paid', () => {
    const midnight = at(10, 0);
    for (const paid of [true, false]) {
      const ann = new CrewCalendar();
      ann.check(midnight - 2, true);
      ann.check(midnight + 1, paid);
      const again = new CrewCalendar();
      again.recall(midnight + 2);
      expect([again.due(midnight + 10), again.due(midnight + 11)]).toEqual([9, paid ? 10 : null]);
    }
  });

  it('pays nothing for a check-off made alone', () => {
    const ann = new CrewCalendar();
    expect(ann.check(at(5), false)).toBe(true);
    expect(ann.due(at(5) + 100)).toBeNull();
  });

  it('starts a clean page each year, and keeps Year Day', () => {
    const ann = new CrewCalendar();
    ann.check(at(GAME_YEAR_DAYS), true);
    expect([...ann.checked(at(GAME_YEAR_DAYS, 20))]).toEqual([GAME_YEAR_DAYS]);
    expect(ann.checked(at(GAME_YEAR_DAYS + 1)).size).toBe(0);
    expect(ann.due(at(GAME_YEAR_DAYS + 1))).toBe(GAME_YEAR_DAYS);
  });

  it('is kept over a reload, reward and all', () => {
    const now = at(77);
    new CrewCalendar().check(now, true);
    const again = new CrewCalendar();
    again.recall(now + 2);
    expect(again.today(now + 2)).toBe('you');
    expect(again.due(now + SETTLE_S + 0.1)).toBe(77);
    const third = new CrewCalendar();
    third.recall(now + 20);
    expect(third.due(now + 20)).toBeNull();
  });

  it('takes no nonsense, no other year and no day still to come', () => {
    const now = at(10);
    const all = 'f'.repeat(92);
    for (const bad of [null, 3, {}, { y: 1 }, { y: 2, d: all }, { y: 1, d: 'f' }, { y: 1, d: 'z'.repeat(92) }]) expect(decodeCalendar(bad, now)).toBeNull();
    expect(decodeCalendar({ y: 1, d: all }, now)!.days).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const c of [[11, now, 'abcd'], [8, at(8), 'abcd'], [10, now + 60, 'abcd'], [10, at(9), 'abcd'], [10, now, '<b>'], 'x']) {
      expect(decodeCalendar({ y: 1, d: all, c: [c] }, now)!.claims).toEqual([]);
    }
  });
});
