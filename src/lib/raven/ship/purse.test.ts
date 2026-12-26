import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { villageNoonSeconds } from '@/lib/brain/npc/villageSchedule';
import { awardTaskCredits, getCreditBalance, getCreditTransactions } from '@/lib/credits';
import { DAY_PAY_MAX, Purse, TASK_PAY } from './purse';
import { CHECK_IN, TASKS } from './shipDay';

const at = (n: number, hour: number) => villageNoonSeconds() + (n + 100 + (hour - 12) / 24) * GAME_DAY_SECONDS;
const ALL = [CHECK_IN.id, ...TASKS.map((t) => t.id)];

let n = 0;
let u = '';
beforeEach(() => { localStorage.clear(); window.__p2pStatus = 'online'; u = `u${++n}`; });

describe('Credits for a day aboard', () => {
  it('are ten a task, eighty for a whole day, paid into the player\'s own Credits', async () => {
    const p = new Purse(u);
    let sum = 0;
    for (const t of ALL) sum += await p.pay(t, at(1, 9), true);
    expect(sum).toBe(DAY_PAY_MAX);
    expect(await getCreditBalance(u)).toBe(80);
    expect(p.today(at(1, 23.9))).toBe(80); // until midnight
    expect(p.today(at(1, 24.1))).toBe(0);
    expect(p.today(at(2, 7))).toBe(0);
    expect(await p.pay('water', at(2, 7), true)).toBe(TASK_PAY);
    expect(await getCreditBalance(u)).toBe(90);
    const [tx] = await getCreditTransactions(u);
    expect(tx).toMatchObject({ type: 'earned_task', amount: TASK_PAY, toUserId: u });
  });

  it('pay each task once a day, even at the same moment, in another tab, or after the browser forgot', async () => {
    const [p, tab] = [new Purse(u), new Purse(u)];
    const paid = await Promise.all([p.pay('water', at(1, 9), true), p.pay('water', at(1, 9), true), tab.pay('water', at(1, 9), true)]);
    expect(paid.reduce((a, b) => a + b)).toBe(TASK_PAY);
    localStorage.clear();
    expect(await new Purse(u).pay('water', at(1, 20), true)).toBe(0);
    expect(await getCreditBalance(u)).toBe(TASK_PAY);
  });

  it('pay a task once when two tabs do it at the same moment', async () => {
    const last = new Map<string, Promise<unknown>>();
    const request = (name: string, task: () => Promise<unknown>) => {
      const run = (last.get(name) ?? Promise.resolve()).then(task);
      last.set(name, run.catch(() => undefined));
      return run;
    };
    Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
    try {
      // A tab has the modules to itself, and shares only storage and the browser's locks.
      vi.resetModules();
      const other = await import('@/lib/credits');
      expect(other.awardTaskCredits).not.toBe(awardTaskCredits);
      const paid = await Promise.all([awardTaskCredits(u, 10, 'k', 'x'), other.awardTaskCredits(u, 10, 'k', 'x')]);
      expect(paid.filter(Boolean)).toHaveLength(1);
      expect(await getCreditBalance(u)).toBe(10);
    } finally {
      delete (navigator as { locks?: unknown }).locks;
    }
  });

  it('pay nothing without company', async () => {
    expect(await new Purse(u).pay('engine', at(1, 9), false)).toBe(0);
    expect(await getCreditBalance(u)).toBe(0);
  });

  it('pay once for each day checked off on the calendar, beside the tasks', async () => {
    const p = new Purse(u);
    expect(await p.payCalendar(300, at(1, 9))).toBe(TASK_PAY);
    expect(await p.payCalendar(300, at(2, 9))).toBe(0);
    expect(await p.pay('water', at(1, 9), true)).toBe(TASK_PAY);
    expect(new Purse(u).today(at(1, 20))).toBe(2 * TASK_PAY);
  });

  it('are never for a guest, and practice ones are not carried over', async () => {
    expect(await new Purse(null).pay('talk', at(1, 9), true)).toBe(0);
    localStorage.setItem(`raven-practice-credits-v1:${u}`, '{"dawn":1,"paid":["talk"],"total":500}');
    localStorage.setItem(`raven-credits-v1:${u}`, '{"paid":"lots"}');
    const p = new Purse(u);
    expect([p.today(at(1, 9)), await getCreditBalance(u)]).toEqual([0, 0]);
    expect(localStorage.getItem(`raven-practice-credits-v1:${u}`)).toBeNull();
  });
});
