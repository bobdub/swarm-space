/** Friendlier names for villagers born here: which words qualify, who gets which, and how players settle on one. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedInfinityCanon } from '@/lib/brain/infinityCorpus';
import { LanguageLearner } from '@/lib/p2p/languageLearner';
import { _resetPlayModeForTest, setMeshOnline } from '@/lib/world/playMode';
import { npcIdForName } from '../npcIdentity';
import { VILLAGE_FOUNDED_MS } from '../villageArrival';
import { NPC_CAP } from '../npcTypes';
import { INITIAL_NPCS } from '../seedCommunity';

const mind = vi.hoisted(() => ({ learner: null as unknown }));
vi.mock('@/lib/p2p/sharedNeuralEngine', () => ({ getSharedNeuralEngine: () => ({ getDualLearning: () => ({ languageLearner: mind.learner }) }) }));

import { _resetVillagerNamesForTest, bornHere, isVillagerName, livingNames, MAX_PER_VILLAGER, mergeVillagerName, nameRecords, villagerLabel } from '../villagerNames';
import {
  _resetVillagerNamingForTest, acceptVillagerNames, ANSWER_WAIT_MS, attachVillagerNames, CHECK_MS, FIRST_CHECK_MS, learnedThings, nameTheUnnamed,
  pickName, soundsLikeAName, startVillagerNaming, type VillagerNamesMessage,
} from '../villagerNaming';

const NOW = VILLAGE_FOUNDED_MS + 9.5 * 86_400_000;
const child = () => bornHere(NOW)[0].name;
const words = (...texts: string[]) => learnedThings(texts.map((text) => ({ text, weight: 1, source: 'memory' as const }))).map((t) => t.word);
const sent: VillagerNamesMessage[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  sent.length = 0;
  _resetVillagerNamesForTest();
  _resetVillagerNamingForTest();
  _resetPlayModeForTest({ online: true });
  const learner = new LanguageLearner();
  seedInfinityCanon(learner, 'network-entity');
  mind.learner = learner;
});
afterEach(() => { _resetVillagerNamingForTest(); vi.useRealTimers(); });

describe('words fit for a name', () => {
  it('are the things talked about and what they are like', () => {
    expect(words('We lit the rusty lantern, by the river.', 'My garden is a quiet green meadow!')).toEqual(['lantern', 'rusty', 'river', 'garden', 'meadow', 'green']);
    expect(words('She was the best and a very kind and patient one, in the evening.', 'The dragon flew over the hills.')).toEqual([]);
  });

  it('are people\'s names above all, by the first name', () => {
    expect(words('I had a letter from Rowan Hill, and then Alice came by.', 'We met Juniper near London on Monday.')).toEqual(['Rowan', 'Alice', 'Juniper', 'London']);
    // Only at the start of a sentence, in a title, or an ordinary word elsewhere: no name.
    expect(words('Lanterns glow here at night.', 'How To Build Your House', 'It was a New idea, a new one.')).toEqual([]);
    const things = learnedThings([{ text: 'I had a letter from Rowan.', weight: 0.1, source: 'memory' }, ...Array.from({ length: 9 }, () => ({ text: 'Look at the river.', weight: 5, source: 'memory' as const }))]);
    for (let i = 0; i < 50; i++) expect(pickName({ name: `AB-${i}`, seed: bornHere(NOW)[0].seed }, things, new Set())).toBe('Rowan');
  });

  it('are never an address or unkind', () => {
    expect(words('Ask my @marigold about the marigold.example.com page and the #willow tag.')).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/marigold|willow|example/i)]));
    expect(words('What a bastard.', 'You are an idiot.')).toEqual([]);
    for (const bad of ['ember', 'EMBER', 'Em', 'Em ber', 'Ember2', 'Emberemberember', 'Bitch', '<b>', 4, null]) expect(isVillagerName(bad)).toBe(false);
    expect(isVillagerName('Ember')).toBe(true);
  });
});

describe('naming', () => {
  it('takes what people talk about before what Infinity starts out with', () => {
    const learner = mind.learner as LanguageLearner;
    const talked = ['lantern', 'river', 'meadow', 'window', 'mountain', 'harbour', 'candle', 'pebble', 'willow', 'feather', 'thunder', 'marble'];
    for (const word of talked) learner.ingestText(`I went to look at the ${word}.`, 0.5, 60, 'ann');
    nameTheUnnamed(NOW);
    const people = livingNames(NOW).filter((r) => talked.includes(r.name.toLowerCase()));
    expect(people.length).toBeGreaterThan(livingNames(NOW).length / 2);
  });

  it('finds enough words in what Infinity starts out with for a full village', () => {
    const things = learnedThings((mind.learner as LanguageLearner).getExpressions());
    expect(things.length).toBeGreaterThanOrEqual(NPC_CAP - INITIAL_NPCS.length);
  });

  it('gives everybody born here their own word, and leaves founders and birth names alone', () => {
    nameTheUnnamed(NOW);
    const named = livingNames(NOW);
    expect(named.map((r) => r.villager)).toEqual(bornHere(NOW).map((v) => v.name));
    expect(new Set(named.map((r) => r.name)).size).toBe(named.length);
    expect(villagerLabel(child())).toBe(named[0].name);
    expect(npcIdForName(bornHere(NOW)[0].name)).toBe(npcIdForName(named[0].villager));
    for (const { name } of INITIAL_NPCS) expect(villagerLabel(name)).toBe(name);
  });

  it('sounds like a name where it can: Rusty before Lantern', () => {
    const things = learnedThings([{ text: 'We lit the rusty lantern.', weight: 1, source: 'memory' }]);
    expect(things.map((t) => t.word)).toEqual(['lantern', 'rusty']);
    for (const v of bornHere(NOW)) expect(pickName(v, things, new Set())).toBe('Rusty');
    expect(['rusty', 'willow', 'river', 'lantern'].map(soundsLikeAName)).toEqual([1.5, 1, 1, 0]);
  });

  it('keeps the name through a reload and later learning', () => {
    nameTheUnnamed(NOW);
    const before = livingNames(NOW);
    (mind.learner as LanguageLearner).ingestText('The lantern is by the river.', 1, 100);
    _resetVillagerNamesForTest(false);
    nameTheUnnamed(NOW);
    expect(livingNames(NOW)).toEqual(before);
  });

  it('leaves the birth name while nothing has been learned', () => {
    mind.learner = new LanguageLearner();
    nameTheUnnamed(NOW);
    expect(villagerLabel(child())).toBe(child());
  });

  it('leans to what the villager is drawn to', () => {
    const things = learnedThings([{ text: 'The mountain is home to a brave dragon.', weight: 1, source: 'memory' }, { text: 'We sat down by the window.', weight: 1, source: 'memory' }]);
    const seed = { curiosity: 0, empathy: 0, riskTolerance: 1, inventiveHarmony: 0, relationalWarmth: 0 };
    const picks = (risk: number) => Array.from({ length: 200 }, (_, i) => pickName({ name: `AB-${i}`, seed: { ...seed, riskTolerance: risk } }, things, new Set())).filter((n) => n === 'Window').length;
    expect(picks(1)).toBeLessThan(picks(-1));
    expect(pickName({ name: 'AB-1', seed }, things, new Set(things.map((t) => t.word[0].toUpperCase() + t.word.slice(1))))).toBeNull();
  });
});

describe('between players', () => {
  const rec = (name: string, namedAt: number) => ({ villager: child(), name, namedAt });

  it('the earliest name wins in either order', () => {
    const all = [rec('Ember', NOW - 50), rec('River', NOW), rec('Cedar', NOW - 50)];
    for (const order of [all, [...all].reverse()]) {
      _resetVillagerNamesForTest();
      for (const r of order) mergeVillagerName(r, NOW);
      expect(villagerLabel(child())).toBe('Cedar');
    }
  });

  it('two villagers given one name apart: the earlier keeps it and the other gets a new one, alike everywhere', () => {
    const [a, b] = bornHere(NOW).map((v) => v.name);
    const all = [{ villager: a, name: 'River', namedAt: NOW - 90 }, { villager: a, name: 'Lantern', namedAt: NOW - 50 }, { villager: b, name: 'River', namedAt: NOW - 50 }];
    for (const order of [all, [...all].reverse()]) {
      _resetVillagerNamesForTest();
      for (const r of order) mergeVillagerName(r, NOW);
      expect([villagerLabel(a), villagerLabel(b)]).toEqual(['River', b]);
      nameTheUnnamed(NOW);
      expect(villagerLabel(a)).toBe('River');
      expect([b, 'River']).not.toContain(villagerLabel(b));
      const called = livingNames(NOW).map((r) => r.name);
      expect(new Set(called).size).toBe(bornHere(NOW).length);
    }
  });

  it('a death changes nobody else\'s name, also for a player who comes later', () => {
    const [first, second] = bornHere(NOW);
    const records = [{ villager: first.name, name: 'River', namedAt: NOW - 90 }, { villager: second.name, name: 'River', namedAt: NOW - 50 }, { villager: second.name, name: 'Lantern', namedAt: NOW - 20 }];
    for (const r of records) mergeVillagerName(r, NOW);
    const later = Math.min(first.diesMs, second.diesMs) + 1000;
    expect(bornHere(later).length).toBeGreaterThan(0);
    const told = nameRecords(later);
    expect(villagerLabel(second.name)).toBe('Lantern');
    _resetVillagerNamesForTest();
    for (const r of told) mergeVillagerName(r, later);
    expect(villagerLabel(second.name)).toBe('Lantern');
  });

  it('a chain of lost names holds together after its first link is long gone', () => {
    const born = (day: number) => bornHere(NOW + day * 86_400_000).at(-1)!;
    const a = born(0), b = born(12), c = born(24);
    expect([a.diesMs > b.bornMs, b.diesMs > c.bornMs, a.diesMs > c.bornMs]).toEqual([true, true, false]);
    const at = c.bornMs;
    const records = [
      { villager: a.name, name: 'River', namedAt: a.bornMs }, { villager: b.name, name: 'River', namedAt: b.bornMs },
      { villager: b.name, name: 'Lantern', namedAt: b.bornMs + 1 }, { villager: c.name, name: 'Lantern', namedAt: at }, { villager: c.name, name: 'Willow', namedAt: at + 1 },
    ];
    for (const r of records) mergeVillagerName(r, at + 2);
    const later = a.bornMs + 36 * 86_400_000;
    expect(c.diesMs).toBeGreaterThan(later);
    const told = nameRecords(later);
    for (const order of [told, [...told].reverse()]) {
      expect(villagerLabel(c.name)).toBe('Willow');
      _resetVillagerNamesForTest();
      for (const r of order) mergeVillagerName(r, later);
    }
    expect(villagerLabel(c.name)).toBe('Willow');
    _resetVillagerNamesForTest(false);
    expect(villagerLabel(c.name)).toBe('Willow');
  });

  it('a name is free again for one born after everybody who knew it', () => {
    const first = bornHere(NOW)[0];
    mergeVillagerName({ villager: first.name, name: 'River', namedAt: NOW }, NOW);
    const later = first.diesMs + 86_400_000 * 2;
    const young = bornHere(later).at(-1)!;
    expect(mergeVillagerName({ villager: young.name, name: 'River', namedAt: later }, later)).toBe(true);
    expect(villagerLabel(young.name)).toBe('River');
  });

  it('a villager whose names all went to others still gets one of its own', () => {
    const [target, ...others] = bornHere(NOW).map((v) => v.name);
    const lost = others.map((_, i) => `Lost${'abcdefghijklmnop'[i]}`);
    others.forEach((villager, i) => mergeVillagerName({ villager, name: lost[i], namedAt: NOW - 100 }, NOW));
    lost.forEach((name, i) => mergeVillagerName({ villager: target, name, namedAt: NOW - 50 + i }, NOW));
    expect(villagerLabel(target)).toBe(target);
    nameTheUnnamed(NOW);
    expect([target, ...lost]).not.toContain(villagerLabel(target));
    // However many are claimed for it, one is left: the others can't hold them all.
    for (let i = 0; i < 26 * 4; i++) mergeVillagerName({ villager: target, name: `More${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'abcd'[Math.floor(i / 26)]}`, namedAt: NOW - 90 }, NOW);
    expect(villagerLabel(target)).not.toBe(target);
    expect(nameRecords(NOW).filter((r) => r.villager === target)).toHaveLength(MAX_PER_VILLAGER);
  });

  it('refuses names for founders, strangers and the unborn, and times that cannot be true', () => {
    for (const bad of [{ ...rec('Ember', NOW), villager: 'Aria' }, { ...rec('Ember', NOW), villager: 'ZZ-apc0' }, rec('Ember', 0), rec('Ember', NOW + 3_600_000), rec('two words', NOW), rec('Aria', NOW), null, 'x']) {
      expect(mergeVillagerName(bad, NOW)).toBe(false);
    }
  });

  it('answers only what the asker lacks or holds later', () => {
    const reply = vi.fn();
    mergeVillagerName(rec('Ember', NOW - 50), NOW);
    acceptVillagerNames({ type: 'villager-names', names: [rec('Ember', NOW - 50)], ask: true }, reply);
    expect(reply).not.toHaveBeenCalled();
    acceptVillagerNames({ type: 'villager-names', names: [null, rec('River', NOW)], ask: true }, reply);
    expect(reply).toHaveBeenCalledWith({ type: 'villager-names', names: [rec('Ember', NOW - 50)], ask: false });
    acceptVillagerNames({ type: 'villager-names', names: [rec('Cedar', NOW - 90)], ask: false }, reply);
    expect(villagerLabel(child())).toBe('Cedar');
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('tells every record, however many there are', () => {
    const villagers = bornHere(NOW + 8 * 86_400_000).map((v) => v.name).slice(0, 15);
    const at = NOW + 8 * 86_400_000;
    const abc = 'abcdefghijklmnopqrstuvwxyz';
    // Everybody is claimed to go by the same few names: all but the last are lost to somebody.
    villagers.forEach((villager, i) => {
      for (let k = 0; k < MAX_PER_VILLAGER; k++) mergeVillagerName({ villager, name: `Many${abc[k % 26]}${abc[Math.floor(k / 26)]}`, namedAt: at + i * 100 + k }, at);
    });
    const called = livingNames(at);
    expect(called.length).toBe(villagers.length);
    vi.setSystemTime(at);
    const told: VillagerNamesMessage[] = [];
    acceptVillagerNames({ type: 'villager-names', names: [], ask: true }, (m) => told.push(m));
    expect(told.length).toBeGreaterThan(1);
    for (const m of told) expect(JSON.stringify(m).length).toBeLessThan(48 * 1024);
    _resetVillagerNamesForTest();
    for (const m of told) acceptVillagerNames(m, () => {});
    expect(livingNames(at)).toEqual(called);
  });

  it('asks before it names, and takes the answer', () => {
    attachVillagerNames((m) => sent.push(m));
    startVillagerNaming();
    vi.advanceTimersByTime(FIRST_CHECK_MS);
    expect(sent).toEqual([{ type: 'villager-names', names: [], ask: true }]);
    acceptVillagerNames({ type: 'villager-names', names: [rec('Ember', NOW)], ask: false }, () => {});
    vi.advanceTimersByTime(ANSWER_WAIT_MS);
    expect(villagerLabel(child())).toBe('Ember');
    expect(livingNames(NOW)).toHaveLength(bornHere(NOW).length);
    // It tells what it named, and then has no reason to go on.
    expect(sent).toHaveLength(2);
    vi.advanceTimersByTime(2 * CHECK_MS);
    expect(sent).toHaveLength(2);
  });

  it('names alone when nobody is connected, and compares once somebody is', () => {
    setMeshOnline(false);
    attachVillagerNames((m) => sent.push(m));
    startVillagerNaming();
    vi.advanceTimersByTime(FIRST_CHECK_MS + 1);
    expect(villagerLabel(child())).not.toBe(child());
    expect(sent).toEqual([]);
    setMeshOnline(true);
    vi.advanceTimersByTime(CHECK_MS);
    expect(sent).toHaveLength(1);
    expect(sent[0].names).toHaveLength(bornHere(NOW).length);
  });
});
