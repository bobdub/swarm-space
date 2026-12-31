import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARTH_EPOCH_MS } from '../earth';
import { EMBER_FOLK } from '../emberIsle/emberFolk';
import { EMBER_BIRTH_EVERY_H, EMBER_FIRST_BIRTH_MS, emberChildrenAt, emberPeopleAt } from '../emberIsle/emberLife';
import { bookAnswer, emberVoiceOf, soundsLike } from '../emberIsle/emberVoices';
import spoken from '../emberIsle/voices/embersBrew.json';
import { npcActivity } from '../npc/talk/activity';
import { sayTo, speakerFor, type TalkLine } from '../npc/talk/conversation';
import { listNpcs } from '../npc/npcRegistry';

const T = (Date.UTC(2027, 1, 2) - EARTH_EPOCH_MS) / 1000;
const who = (name: string) => EMBER_FOLK.find((f) => f.npc.name === name)!;
const voice = (name: string) => emberVoiceOf(who(name).npc.id, T)!;
beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("how the people of Ember's Brew speak", () => {
  it('gives lines only to people who live there, each its own', () => {
    for (const [name, lines] of Object.entries(spoken)) {
      expect(who(name), name).toBeDefined();
      expect(voice(name).lines).toHaveLength(lines.length);
      for (const [chapter, text] of lines) { expect(chapter.length).toBeGreaterThan(3); expect(text.length).toBeLessThanOrEqual(320); }
    }
  });

  it('is smoother the more the book lets somebody say, and leans on its own words', () => {
    expect(voice('The Traveler').smooth).toBeGreaterThan(voice('Jill').smooth);
    expect(voice('Jill').smooth).toBeGreaterThanOrEqual(voice('Dew').smooth);
    expect(voice('Dew').smooth).toBeGreaterThan(0);
    const [nate, jill] = [voice('Nate'), voice('Jill')], line = 'Take some free blueberry pipe tobacco';
    expect(soundsLike(nate, line) / nate.smooth).toBeGreaterThan(soundsLike(jill, line) / jill.smooth);
    const lean = speakerFor(who('Nate').npc.seed, npcActivity(who('Nate').npc, T), nate).lean;
    expect(lean(line)).toBeGreaterThan(speakerFor(who('Nate').npc.seed, npcActivity(who('Nate').npc, T)).lean(line));
  });

  it('answers with what it says in the book when that fits, once in a talk, and credits it', () => {
    const jill = voice('Jill'), first = bookAnswer(jill, 'Can I have some grilled cheese?', new Set())!;
    expect(first.text).toContain('grilled cheese');
    expect(first.chapter).toBe('The Lost Chapter');
    expect(bookAnswer(jill, 'Can I have some grilled cheese?', new Set([first.text]))?.text).not.toBe(first.text);
    expect(bookAnswer(jill, 'quantum chromodynamics', new Set())).toBeNull();
    expect(bookAnswer(voice('Nate'), 'Hello!', new Set())?.text).toMatch(/^(Here, here|Always great)/);
    const npc = who('Nate').npc, lines: TalkLine[] = [];
    const said = sayTo(npc, npcActivity(npc, T), 'What tobacco do you have?', lines, 'me')!;
    expect(said.chapter).toBeDefined();
    expect(voice('Nate').lines.some((l) => l.text === said.text)).toBe(true);
  });

  it("gives a child something of both its parents, and no line of theirs to say", () => {
    const people = emberPeopleAt((EMBER_FIRST_BIRTH_MS + 1000 - EARTH_EPOCH_MS) / 1000), child = people[people.length - 1];
    const v = emberVoiceOf(child.npc.id, (EMBER_FIRST_BIRTH_MS + 1000 - EARTH_EPOCH_MS) / 1000)!;
    expect(v.lines).toEqual([]);
    expect(v.smooth).toBeGreaterThan(0);
  });

  it('hands a voice on through the generations, whoever is spoken to first', async () => {
    const births = Array.from({ length: 60 }, (_, i) => EMBER_FIRST_BIRTH_MS + i * EMBER_BIRTH_EVERY_H * 3_600_000 + 1000);
    const born = births.map((ms) => emberChildrenAt(ms).find((c) => c.bornMs === ms - 1000)!);
    const bornNamed = (name: string) => born.find((c) => c.name === name);
    // A grandchild of somebody with lines of their own (Nate), through a parent born here.
    const grandchild = born.find((c) => c.parents.some((p) => bornNamed(p)?.parents.includes('Nate')))!;
    const parent = born.find((c) => grandchild.parents.includes(c.name) && c.parents.includes('Nate'))!;
    const heard = async (order: typeof born) => {
      vi.resetModules();
      const { emberVoiceOf: voiceOf } = await import('../emberIsle/emberVoices');
      const out: Record<string, unknown> = {};
      for (const c of order) {
        const s = (c.bornMs + 1000 - EARTH_EPOCH_MS) / 1000;
        const v = voiceOf(emberPeopleAt(s).find((f) => f.npc.name === c.name)!.npc.id, s)!;
        out[c.name] = [v.smooth, v.words.get('tobacco')];
      }
      return out;
    };
    const childFirst = await heard([grandchild, parent]);
    expect(childFirst).toEqual(await heard([parent, grandchild]));
    expect((childFirst[parent.name] as number[])[0]).toBeGreaterThan(0.25);
  });

  it('leaves everybody else alone, and is gone when the book is switched off', () => {
    for (const n of listNpcs()) expect(emberVoiceOf(n.id, T)).toBeNull();
    localStorage.setItem('infinity-forgotten-books', JSON.stringify(['embers-brew']));
    expect(emberVoiceOf(who('Jill').npc.id, T)).toBeNull();
  });
});
