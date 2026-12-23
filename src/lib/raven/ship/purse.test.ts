import { beforeEach, describe, expect, it } from 'vitest';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { villageNoonSeconds } from '@/lib/brain/npc/villageSchedule';
import { DAY_PAY_MAX, Purse } from './purse';
import { CHECK_IN, TASKS } from './shipDay';

const at = (n: number, hour: number) => villageNoonSeconds() + (n + 100 + (hour - 12) / 24) * GAME_DAY_SECONDS;
const ALL = [CHECK_IN.id, ...TASKS.map((t) => t.id)];

beforeEach(() => localStorage.clear());

describe('practice Credits', () => {
  it('are ten a task, eighty for a whole day, and each task pays once', () => {
    const p = new Purse('u1');
    expect(ALL.reduce((n, t) => n + p.pay(t, at(1, 9), 1), 0)).toBe(DAY_PAY_MAX);
    expect(ALL.reduce((n, t) => n + p.pay(t, at(1, 29), 6), 0)).toBe(0); // before the next dawn
    expect(p.today(at(1, 29))).toBe(80);
    expect(p.today(at(2, 7))).toBe(0);
    expect(p.pay('water', at(2, 7), 1)).toBe(10);
    expect(p.get().total).toBe(90);
  });

  it('pay nothing alone', () => {
    const p = new Purse('u1');
    expect(p.pay('engine', at(1, 9), 0)).toBe(0);
    expect(p.get().total).toBe(0);
  });

  it('are kept per account, and never for a guest', () => {
    new Purse('u1').pay('talk', at(1, 9), 1);
    expect(new Purse('u1').get().total).toBe(10);
    expect(new Purse('u2').get().total).toBe(0);
    const guest = new Purse(null);
    guest.pay('talk', at(1, 9), 1);
    expect(guest.get().total).toBe(10);
    expect(new Purse(null).get().total).toBe(0);
    localStorage.setItem('raven-practice-credits-v1:u3', '{"total":"lots"}');
    expect(new Purse('u3').get().total).toBe(0);
  });
});
