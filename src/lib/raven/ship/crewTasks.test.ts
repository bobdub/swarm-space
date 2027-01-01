import { beforeEach, expect, it } from 'vitest';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { villageNoonSeconds } from '@/lib/brain/npc/villageSchedule';
import { _resetLifeForTest, bindLifeUser } from '@/lib/brain/life/lifeStore';
import { CrewTasks, decodeTasks } from './crewTasks';
import { ShipDayLog, TASKS, allDone, listState, shipClock, taskState, type TaskId } from './shipDay';

/** Nine in the morning of the `n`th day. */
const at = (n: number) => villageNoonSeconds() + (n + 100 - 3 / 24) * GAME_DAY_SECONDS;
const T0 = at(1);

/** One of the crew: their own day, and what they know of everyone's. `look` is what `useSurvival` does twice a second. */
function mate(id: string) {
  const day = new ShipDayLog(id);
  const tasks = new CrewTasks();
  const look = (now: number) => {
    day.sync(T0, now);
    tasks.add([...day.get()!.done, ...day.get()!.crew], T0, now);
    day.share(tasks.done(T0, now));
  };
  look(T0);
  return { day, tasks, look, tell: (to: { tasks: CrewTasks }, now: number) => to.tasks.hear(JSON.parse(JSON.stringify(tasks.wire(T0, now))), T0, now) };
}

beforeEach(() => {
  localStorage.clear();
  _resetLifeForTest();
  bindLifeUser('ann');
});

it('ticks the list for everyone, through a third, and leaves the task open to the others', () => {
  const [ann, bob, cat] = [mate('ann'), mate('bob'), mate('cat')];
  const did: TaskId[] = [];
  bob.day.onDone((t) => did.push(t));
  expect(ann.day.complete('shower', T0)).toBe(true);
  ann.look(T0);
  ann.tell(cat, T0);
  cat.look(T0);
  cat.tell(bob, T0);
  bob.look(T0);
  const d = bob.day.get()!;
  const { part } = shipClock(T0);
  expect(listState(d, 'shower', part)).toBe('done');
  // Not Bob's own work: nothing to pay him for, until he does it.
  expect(d.done).toEqual([]);
  expect(did).toEqual([]);
  expect(taskState(d, 'shower', part)).toBe('open');
  expect(bob.day.complete('shower', T0)).toBe(true);
  expect(did).toEqual(['shower']);
  expect(new ShipDayLog('bob').get()!.crew).toEqual(['shower']);
});

it('finishes the day once for each of them, whoever does the last task', () => {
  const [ann, bob] = [mate('ann'), mate('bob')];
  const last: string[] = [];
  for (const [name, m] of [['ann', ann], ['bob', bob]] as const) {
    m.day.onDone((t, _now, end) => { if (end) last.push(`${name} did ${t}`); });
    m.day.onCrewFinished(() => last.push(`${name} heard`) > 0);
  }
  const both = () => { ann.look(T0); bob.look(T0); ann.tell(bob, T0); bob.tell(ann, T0); ann.look(T0); bob.look(T0); };
  ann.day.eat(T0);
  for (const t of ['water', 'exercise'] as const) ann.day.complete(t, T0);
  for (const t of ['shower', 'engine', 'talk'] as const) bob.day.complete(t, T0);
  both();
  expect(last).toEqual([]);
  bob.day.complete('sleep', T0);
  both();
  expect(allDone(ann.day.get()!)).toBe(true);
  expect(last).toEqual(['bob did sleep', 'ann heard']);
  ann.day.complete('sleep', T0);
  both();
  expect(last).toHaveLength(2);
});

it('keeps the finished day for a story that is still loading, past a reload and midnight', () => {
  const ann = mate('ann');
  const all = TASKS.map((t) => t.id);
  let asked = 0;
  ann.day.onCrewFinished(() => { asked++; return false; });
  ann.day.share(all);
  ann.day.share(all);
  expect(asked).toBe(2);
  const again = new ShipDayLog('ann');
  again.sync(T0, T0 + GAME_DAY_SECONDS);
  let ready = false;
  let moved = 0;
  again.onCrewFinished(() => { if (ready) moved++; return ready; });
  again.share([]);
  expect(moved).toBe(0);
  ready = true;
  again.share([]);
  again.share([]);
  expect(moved).toBe(1);
  new ShipDayLog('ann').share([]);
  expect(new ShipDayLog('ann').get()!.owed).toBe(false);
});

it('is for one voyage and one day, and never shares the check-in', () => {
  const [ann, bob] = [mate('ann'), mate('bob')];
  ann.day.complete('water', T0);
  ann.day.complete('morning', T0);
  ann.look(T0);
  const said = ann.tasks.wire(T0, T0)!;
  expect(said.t).toEqual(['water']);
  bob.tasks.hear({ ...said, s: T0 - 5 }, T0, T0);
  bob.tasks.hear({ ...said, d: said.d - 1 }, T0, T0);
  bob.tasks.hear(said, null, T0);
  expect(bob.tasks.done(T0, T0)).toEqual([]);
  ann.look(at(2));
  expect(ann.day.get()!.crew).toEqual([]);
  expect(ann.tasks.wire(T0, at(2))).toBeNull();
});

it('believes nothing odd from the network', () => {
  for (const raw of [null, 1, 'x', {}, { s: 'a', d: 1, t: [] }, { s: 1, d: 1.5, t: [] }, { s: 1, d: 1, t: 'eat' }, { s: 1, d: 1, t: Array(TASKS.length + 1).fill('eat') }]) expect(decodeTasks(raw)).toBeNull();
  expect(decodeTasks({ s: 1, d: 1, t: ['eat', 'morning', 'gold', 7] })).toEqual({ s: 1, d: 1, t: ['eat'] });
});
