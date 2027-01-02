import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureSaves } from '../save';
import { CREW_ROSTER, type CrewId } from '../talk';
import { MAX_GOALS, applyAction, startVoyage, type Voyage, type VoyageAction } from '../voyage';
import { ASKS, greet, knowNothing, learn, newsFrom, reply, subjectOf, type ChatContext, type ChatLine, type Known } from './crewChat';
import { CrewChatLog } from './crewChatLog';
import type { ShipNews } from './shipNews';
import { TASKS } from './shipDay';
import { goalOfDay, recordCrewDay, recordTask, storySoFar } from './shipStory';

const news: ShipNews = {
  underWay: true, place: 'We are out in space, 3.2 km from the Earth', ways: ['The Moon: 2.1 km, dead ahead'], course: null, time: '14:20', part: 'afternoon', day: 3,
  tasks: TASKS.map((t) => ({ ...t, state: t.id === 'eat' ? 'done' : t.id === 'shower' ? 'missed' : 'open' })), checkIn: null,
  supplies: [{ name: 'Air', left: 80, low: false }, { name: 'Power', left: 20, low: true }], food: 2, others: ['Ana'], pilot: 'you',
};
const nameOf = (id: CrewId) => CREW_ROSTER.find((c) => c.id === id)!.name;
const context = (known: Known = knowNothing(), over: Partial<ChatContext> = {}): ChatContext => ({
  news, voyage: startVoyage('2026-12-24'), known, before: [], shy: false, at: 1, talk: () => [], nameOf, ...over,
});
const text = (lines: ChatLine[]) => lines.map((l) => l.text).join(' ');
const taught = (k: Known, who: CrewId, said: string, before: ChatLine[] = []) => reply(who, said, context(k, { before })).lessons.reduce(learn, k);

describe('writing to the crew', () => {
  it('everyone answers every button, with the facts of the moment', () => {
    for (const { id } of CREW_ROSTER) {
      const say = (ask: string) => text(reply(id, ask, context()).lines);
      expect(say(ASKS[0].ask)).toContain('3.2 km from the Earth');
      expect(say(ASKS[1].ask)).toMatch(/1 of 7 done.*Too late today: take a shower/);
      expect(say(ASKS[2].ask)).toContain('wallet');
      expect(say(ASKS[3].ask)).toBeTruthy();
    }
  });

  it('tells when the whole day is done, and when no voyage has begun', () => {
    const done = { ...news, tasks: news.tasks.map((t) => ({ ...t, state: 'done' as const })) };
    expect(text(reply('otto', 'what is left today', context(undefined, { news: done })).lines)).toContain('all 7 tasks are done');
    expect(text(reply('otto', 'any jobs?', context(undefined, { news: { ...news, day: 0, tasks: [] } })).lines)).toContain('begin when someone takes her up');
  });

  it('only Dan knows about book.fate', () => {
    expect(text(reply('dan', 'do you have book.fate?', context()).lines)).toContain('I carry it with me');
    expect(text(reply('mike', 'do you have book.fate?', context()).lines)).not.toContain('I carry it');
  });

  it('learns your own words from what you ask next', () => {
    let k = knowNothing();
    const odd = 'gimme the lowdown bruv';
    const first = reply('mike', odd, context(k));
    expect(first.lines.at(-1)?.unsure).toBe(true);
    expect(first.lessons).toEqual([]);
    k = taught(k, 'mike', ASKS[1].ask, [{ me: true, text: odd, at: 1 }, ...first.lines]);
    expect(subjectOf('lowdown?', k.words)).toEqual({ subject: 'tasks', learned: true });
    expect(text(reply('dan', 'lowdown bruv', context(k)).lines)).toContain('1 of 7 done');
  });

  it('leads with what you ask that one for most', () => {
    let k = knowNothing();
    expect(newsFrom('mike', k)).toBe('story');
    for (let i = 0; i < 2; i++) k = taught(k, 'mike', ASKS[0].ask);
    expect(newsFrom('mike', k)).toBe('where');
    expect(newsFrom('dan', k)).toBe('story');
    expect(text(greet('mike', context(k)))).toContain('3.2 km');
  });

  it('remembers your name, what you like and what you ask it to, and says who told it', () => {
    let k = knowNothing();
    k = taught(k, 'bob', 'my name is Rob');
    k = taught(k, 'bob', 'I really like fishing at night.');
    k = taught(k, 'mike', 'remember that the pot is empty');
    const said = text(reply('mike', 'what do you know about me?', context(k)).lines);
    expect(said).toContain('You are Rob.');
    expect(said).toContain('fishing at night (Bob the Green Cat told me)');
    expect(said).toContain('the pot is empty.');
    expect(taught(k, 'otto', 'forget everything')).toEqual(knowNothing());
  });

  it('keeps nothing for a Shy Node, and says so', () => {
    const r = reply('bob', 'my name is Rob', context(undefined, { shy: true }));
    expect(r.lessons).toEqual([]);
    expect(text(r.lines)).toContain('won’t keep');
  });

  it('steps out of the game for someone in distress', () => {
    for (const said of ['I want to die', 'thinking about suicide today', 'i want to kill myself']) {
      const r = reply('bob', said, context());
      expect(r.lines[0].help).toBe(true);
      expect(r.lessons).toEqual([]);
    }
    expect(reply('bob', 'I died laughing at the hens', context()).lines[0].help).toBeUndefined();
  });

  it('is not thrown by odd words', () => {
    for (const said of ['constructor', '__proto__ toString', '???', '🦄']) expect(reply('roger', said, context()).lines.length).toBeGreaterThan(0);
  });
});

describe('the goal and the story', () => {
  function sail() {
    let v: Voyage = startVoyage('2026-12-24');
    const dispatch = (a: VoyageAction) => { v = applyAction(v, a); };
    const day = () => TASKS.map((t, i) => recordTask(() => v, dispatch, t.label, i === TASKS.length - 1)).at(-1)!;
    return { read: () => v, dispatch, day, task: (label: string) => recordTask(() => v, dispatch, label, false) };
  }

  it('is a new goal each ship’s day, for ever', () => {
    expect(new Set([1, 2, 3, 4, 5, 6, 7].map((d) => goalOfDay(d).says)).size).toBe(7);
    expect(goalOfDay(8)).toBe(goalOfDay(1));
    expect(goalOfDay(2)).not.toBe(goalOfDay(1));
  });

  it('lights one star a task and leaves nothing on the old list', () => {
    const s = sail();
    const before = s.read().goals;
    s.task('Eat breakfast');
    s.task('Eat breakfast');
    expect(s.read().stars.filter((x) => x.colour === 'green')).toHaveLength(2);
    expect(s.read().goals).toEqual(before);
  });

  it('goes on for an old save whose list is full', () => {
    const s = sail();
    for (let i = 0; i < 30; i++) s.dispatch({ type: 'add', label: `My own ${i}` });
    expect(s.read().goals).toHaveLength(MAX_GOALS);
    s.day();
    storySoFar(s.read()).choices[0].does.forEach(s.dispatch);
    const stars = s.read().stars.length;
    expect(s.day().clue).toBeTruthy();
    expect(s.read().stars.length).toBeGreaterThanOrEqual(stars + TASKS.length);
    expect(s.read().goals.filter((g) => g.label?.startsWith('My own'))).toHaveLength(MAX_GOALS - 5);
  });

  it('goes on for you when a crewmate finishes the day’s work', () => {
    const s = sail();
    s.day();
    storySoFar(s.read()).choices[0].does.forEach(s.dispatch);
    const goals = s.read().goals.length;
    expect(recordCrewDay(s.read, s.dispatch)?.clue).toBeTruthy();
    expect(s.read().goals).toHaveLength(goals);
    expect(recordCrewDay(() => null, s.dispatch)).toBeNull();
  });

  it('goes from the first tasks to a heading, a clue a day, the finale and the chest', () => {
    const s = sail();
    let offers = 0;
    for (const t of TASKS) if (s.task(t.label).offer) offers++;
    expect(offers).toBe(1);
    const choice = storySoFar(s.read()).choices.find((c) => c.label === 'Follow the paw prints')!;
    choice.does.forEach(s.dispatch);
    const days = [s.day(), s.day(), s.day()];
    expect(days.map((d) => !!d.clue)).toEqual([true, true, true]);
    expect(days.map((d) => !!d.finale)).toEqual([false, false, true]);
    const labels = storySoFar(s.read()).choices.map((c) => c.label);
    expect(labels).toEqual(['Ask Dan to plant the flower', 'Open Botty’s chest with the brass key']);
    for (const c of storySoFar(s.read()).choices) c.does.forEach(s.dispatch);
    expect(s.read().chestOpen).toBe(true);
    expect(storySoFar(s.read()).told.join()).not.toContain('end of the second voyage');
    for (let i = 0; i < 9; i++) expect(s.day().clue).toBeTruthy();
    expect(s.day().clue).toBeNull();
    const end = storySoFar(s.read());
    expect(end.told.at(-1)).toContain('That’s the end of the second voyage.');
    expect(end.choices).toEqual([]);
    expect(end.next).toBe('You have found everything the crew know of. The wallet is with a friend.');
  });
});

describe('the record of the chats', () => {
  beforeEach(() => configureSaves({ indexedDB: new IDBFactory() }));
  afterEach(() => configureSaves());
  const line = (t: string): ChatLine => ({ me: true, text: t, at: 1 });

  it('comes back for the same account only, and a guest’s is never kept', async () => {
    const a = new CrewChatLog('ana');
    a.say('bob', [line('hello')], [{ kind: 'name', name: 'Ana' }]);
    await a.settled();
    const again = new CrewChatLog('ana');
    await again.settled();
    expect(again.get().lines.bob).toEqual([line('hello')]);
    expect(again.get().known.name).toBe('Ana');
    const other = new CrewChatLog('ben');
    await other.settled();
    expect(other.get().lines).toEqual({});
    new CrewChatLog(null).say('bob', [line('hi')]);
    expect(new CrewChatLog(null).get().lines).toEqual({});
  });

  it('keeps what two tabs said', async () => {
    const [a, b] = [new CrewChatLog('ana'), new CrewChatLog('ana')];
    await Promise.all([a.settled(), b.settled()]);
    a.say('bob', [line('one')]);
    await a.settled();
    b.say('bob', [line('two')]);
    await b.settled();
    const c = new CrewChatLog('ana');
    await c.settled();
    expect(c.get().lines.bob?.map((l) => l.text)).toEqual(['one', 'two']);
  });

  it('forgets everything, whatever was still being written', async () => {
    const a = new CrewChatLog('ana');
    a.say('bob', [line('one')], [{ kind: 'name', name: 'Ana' }]);
    await a.forget();
    expect(a.get().lines).toEqual({});
    a.say('mike', [line('fresh')]);
    await a.settled();
    const c = new CrewChatLog('ana');
    await c.settled();
    expect(c.get().lines).toEqual({ mike: [line('fresh')] });
    expect(c.get().known.name).toBeNull();
  });
});
