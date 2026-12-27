import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DualLearningFusion } from '@/lib/p2p/dualLearningFusion';
import { INFINITY_CANON } from '@/lib/brain/infinityCorpus';
import type { Npc } from '../../npcTypes';
import { seedFromString } from '../../personalitySeed';
import { npcIdForName } from '../../npcIdentity';
import { _resetRegistryForTest, listNpcs, register } from '../../npcRegistry';
import { villagePlan, villageNoonSeconds, villagerSeconds } from '../../villageSchedule';
import { npcWalkSpeed } from '../../npcTickScheduler';
import {
  acquaintanceWith, familiarityOf, recordExchange, recordGreeting, recordLinger, HIGH_FROM, MID_FROM, SAME_TALK_MS,
} from '../acquaintance';
import { npcActivity, type NpcActivity } from '../activity';
import { holdNpcLine, isNpcEcho, repeatsLine } from '../echo';

const voice = vi.hoisted(() => ({ text: null as string | null, generate: vi.fn(), ingest: vi.fn() }));
const memory = vi.hoisted(() => ({ npc: vi.fn(), human: vi.fn() }));
const consent = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/p2p/entityVoice', () => ({ getEntityVoice: () => ({ generateText: (...a: unknown[]) => { voice.generate(...a); return voice.text; } }) }));
vi.mock('@/lib/p2p/sharedNeuralEngine', () => ({ getSharedNeuralEngine: () => ({ getDualLearning: () => ({ ingestContentEvent: voice.ingest }) }) }));
vi.mock('@/lib/brain/infinityMemory', () => ({ enqueueMemory: memory.human, rememberNpcLine: memory.npc }));
vi.mock('@/lib/brain/agent/learnConsent', () => ({ selfLearnable: () => consent.on }));

import { beginTalk, closeTalk, moodOf, openingLine, openTalk, sayTo, speakerFor, tell } from '../conversation';
import { getTalk, setTalk } from '../talkStore';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 27);
const villager = (name = 'Aria'): Npc => ({
  id: npcIdForName(name), name, sex: 'female', seed: seedFromString(`npc:${name}`), anchorPeerId: 'a',
  tx: 0, tz: 0, body: [], skills: {}, ageYears: 8, bornAt: '2026-01-01T00:00:00Z', currentDrive: 'gather',
});
const wood: NpcActivity = { key: 'gather', doing: 'cutting wood', topics: ['wood', 'tree'] };
const fishing: NpcActivity = { key: 'fish', doing: 'fishing', topics: ['fish', 'sea'] };

beforeEach(() => {
  localStorage.clear();
  window.dispatchEvent(new StorageEvent('storage', { key: null }));
  vi.clearAllMocks();
  voice.text = null;
  consent.on = true;
  _resetRegistryForTest();
});
afterEach(() => { closeTalk(); vi.useRealTimers(); });

describe('acquaintance', () => {
  it('rises smoothly with every exchange and never passes 1', () => {
    const npc = villager();
    let last = 0;
    for (let i = 0; i < 60; i++) {
      recordExchange(npc, 'gather', true, NOW);
      const { npc: known } = acquaintanceWith(npc, NOW);
      expect(known).toBeGreaterThan(last);
      expect(known).toBeLessThanOrEqual(1);
      last = known;
    }
    expect(familiarityOf(last)).toBe('high');
  });

  it('eases back while the player is away', () => {
    const npc = villager();
    for (let i = 0; i < 10; i++) recordExchange(npc, 'gather', true, NOW);
    const values = [0, 1, 5, 20, 90].map((d) => acquaintanceWith(npc, NOW + d * DAY).npc);
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeLessThan(values[i - 1]);
    expect(familiarityOf(values[4])).toBe('cold');
  });

  it('can differ between the two: silence and standing by count for one side only', () => {
    const quiet = villager('Aria');
    for (let i = 0; i < 4; i++) recordExchange(quiet, 'gather', false, NOW);
    const a = acquaintanceWith(quiet, NOW);
    expect(a.npc).toBeGreaterThan(a.player);

    const watched = villager('Beth');
    for (let i = 0; i < 500; i++) recordLinger(watched, 5, NOW);
    const b = acquaintanceWith(watched, NOW);
    expect(b.npc).toBe(0);
    expect(b.player).toBeCloseTo(0.25);
  });

  it('gains nothing from greeting again and again', () => {
    const npc = villager();
    recordGreeting(npc, 'gather', NOW);
    const once = acquaintanceWith(npc, NOW).npc;
    for (let i = 1; i < 20; i++) recordGreeting(npc, 'gather', NOW + i * 1000);
    expect(acquaintanceWith(npc, NOW + 20_000).npc).toBeLessThanOrEqual(once);
  });

  it('belongs to the account, and keeps villagers apart', () => {
    const [aria, beth] = [villager('Aria'), villager('Beth')];
    const signIn = (id: string) => { localStorage.setItem('me', JSON.stringify({ id })); window.dispatchEvent(new Event('user-login')); };
    signIn('one');
    recordExchange(aria, 'gather', true, NOW);
    expect(acquaintanceWith(beth, NOW).npc).toBe(0);
    signIn('two');
    expect(acquaintanceWith(aria, NOW).npc).toBe(0);
    signIn('one');
    expect(acquaintanceWith(aria, NOW).npc).toBeGreaterThan(0);
  });
});

describe('first words', () => {
  const at = (npc: number, player: number, spokeAt = NOW - DAY, spokeWhile = 'gather') => ({ npc, player, at: NOW, spokeAt, spokeWhile });

  it('introduces itself to a stranger with its name and its work', () => {
    expect(openingLine('Aria', wood, at(0, 0, 0, ''), NOW)).toBe('Hello, I am Aria, I am just cutting wood.');
  });
  it('drops the introduction once it knows the player', () => {
    expect(openingLine('Aria', wood, at(MID_FROM, 0.5), NOW)).toBe('Still cutting wood—good to see you again.');
    expect(openingLine('Aria', fishing, at(0.5, 0.5), NOW)).toBe('Fishing—good to see you again.');
  });
  it('gives its name again to a player who may have forgotten it', () => {
    expect(openingLine('Aria', wood, at(0.5, 0.1), NOW)).toContain("It's Aria.");
  });
  it('goes straight into conversation with a friend', () => {
    expect(openingLine('Aria', wood, at(HIGH_FROM, 0.9), NOW)).toBeNull();
  });
  it('does not introduce itself twice in one talk', () => {
    expect(openingLine('Aria', wood, at(0.08, 0.12, NOW - 1000), NOW)).not.toContain('Hello');
    expect(openingLine('Aria', wood, at(0.08, 0.12, NOW - SAME_TALK_MS), NOW)).toContain('Hello');
  });
});

describe('what it is doing', () => {
  it('says something for every hour of the day, the same each time it is asked', () => {
    const npc = villager();
    const start = villageNoonSeconds();
    const heard = new Set<string>();
    for (let h = 0; h < 72; h += 0.5) {
      const t = start + villagerSeconds(npc.name, h);
      const plan = villagePlan(npc, t, npcWalkSpeed(npc));
      const here = { ...npc, tx: plan.tx, tz: plan.tz, currentDrive: plan.drive };
      const a = npcActivity(here, t);
      expect(a).toEqual(npcActivity(here, t));
      expect(a.doing).toMatch(/^[a-z]/);
      if (!plan.arrived && plan.drive !== 'explore') expect(a.doing).toMatch(/^on my way to/);
      heard.add(a.key);
    }
    expect(heard.size).toBeGreaterThan(4);
  });
});

describe('talking', () => {
  it('tags its lines as a villager\'s, and never as somebody\'s words', () => {
    const npc = villager();
    voice.text = 'The old tree gives good wood.';
    const first = beginTalk(npc, wood)!;
    const answer = sayTo(npc, wood, 'Tell me about the tree', [first], 'me')!;
    expect(memory.npc.mock.calls.map(([l]) => [l.npcId, l.text])).toEqual([[npc.id, first.text], [npc.id, answer.text]]);
    expect(memory.human).toHaveBeenCalledTimes(1);
    expect(memory.human.mock.calls[0][0]).toMatchObject({ kind: 'chat', text: 'Tell me about the tree', author: 'me' });
    expect(voice.ingest.mock.calls.map(([e]) => e.text)).toEqual(['Tell me about the tree']);
    expect(voice.ingest.mock.calls[0][0].recentForOverlap).toBe(first.text);
  });

  it('answers before it learns, through the shared voice', () => {
    voice.text = 'Yes.';
    sayTo(villager(), wood, 'Is the sea calm', [], 'me');
    expect(voice.generate.mock.invocationCallOrder[0]).toBeLessThan(voice.ingest.mock.invocationCallOrder[0]);
    expect(voice.generate.mock.calls[0][0]).toBe('Is the sea calm');
  });

  it('stays silent when nothing learned fits, and still gets to know the player', () => {
    const npc = villager();
    expect(sayTo(npc, wood, 'Is the sea calm', [], 'me')).toBeNull();
    expect(memory.npc).not.toHaveBeenCalled();
    expect(acquaintanceWith(npc).npc).toBeGreaterThan(0);
  });

  it('teaches Infinity nothing from a shy player or from a line said back', () => {
    consent.on = false;
    sayTo(villager(), wood, 'Is the sea calm', [], 'me');
    consent.on = true;
    holdNpcLine('The old tree gives good wood.');
    sayTo(villager(), wood, 'the old tree gives good wood!', [{ id: '1', from: 'npc', text: 'The old tree gives good wood.' }], 'me');
    expect(memory.human).not.toHaveBeenCalled();
    expect(voice.ingest).not.toHaveBeenCalled();
  });

  it('leaves the villager where it is and doing what it was', () => {
    vi.useFakeTimers();
    const npc = villager();
    register(npc);
    const before = JSON.stringify(listNpcs());
    voice.text = 'The old tree gives good wood.';
    openTalk(npc);
    expect(tell('Tell me about the tree', 'me')).toBe(true);
    expect(tell('and again', 'me')).toBe(false); // still thinking
    vi.runAllTimers();
    expect(getTalk().lines.map((l) => l.from)).toEqual(['npc', 'player', 'npc']);
    expect(JSON.stringify(listNpcs())).toBe(before);
    setTalk({ near: false });
    expect(tell('come back', 'me')).toBe(false);
  });

  it('knows a line said back from a coincidence', () => {
    expect(repeatsLine('The old TREE gives', 'the old tree gives good wood.')).toBe(true);
    expect(repeatsLine('good wood', 'the old tree gives good wood.')).toBe(false);
    expect(repeatsLine('the old tree is tall today', 'the old tree gives good wood.')).toBe(false);
  });
});

describe('a villager\'s line copied somewhere else', () => {
  it('never reaches the learner, while other words do', () => {
    holdNpcLine('Every villager sleeps when the lanterns go out.');
    const fusion = new DualLearningFusion();
    const post = (text: string) => fusion.ingestContentEvent({ text, reactions: 3, comments: 1, shares: 0, trustScore: 60, timestamp: NOW });
    post('Every villager sleeps when the lanterns go out.');
    expect(fusion.languageLearner.getExpressions()).toEqual([]);
    expect(fusion.getSnapshot().totalContentEvents).toBe(0);
    post('My own lanterns burn all through the night.');
    expect(fusion.languageLearner.getExpressions()).toHaveLength(1);
  });
  it('holds only the newest lines', () => {
    holdNpcLine('The very first thing anybody said.');
    for (let i = 0; i < 200; i++) holdNpcLine(`Line number ${i} about the weather.`);
    expect(isNpcEcho('The very first thing anybody said.')).toBe(false);
  });
});

describe('the shared voice, spoken by a villager', () => {
  const seed = { curiosity: 0, empathy: 0, riskTolerance: 0, inventiveHarmony: 0, relationalWarmth: 0 };
  const learned = (...lines: string[]) => {
    const fusion = new DualLearningFusion();
    for (const line of lines) fusion.languageLearner.rememberExpressions(line, 1);
    return fusion;
  };
  const ask = (fusion: DualLearningFusion, prompt: string, activity: NpcActivity) => fusion.generateText(['post_created'], {
    recentPosts: [prompt], currentEnergy: 0.5, creativityActive: 1, massScore: 1, intent: 'engage', speaker: speakerFor(seed, activity),
  });

  it('leans towards its work among lines that answer', () => {
    const fusion = learned('Morning light falls over every tall tree and its wood.', 'Morning light makes the fish rise in the sea.');
    expect(ask(fusion, 'What of morning light', wood)).toContain('tree');
    expect(ask(fusion, 'What of morning light', fishing)).toContain('fish');
  });

  it('never lets its work bring in a line that does not answer', () => {
    expect(ask(learned('Every tall tree gives good wood.'), 'What about dragons', wood)).toBe('');
  });

  it('never speaks as Infinity', () => {
    const fusion = new DualLearningFusion();
    for (const line of INFINITY_CANON) fusion.languageLearner.rememberExpressions(line, 1, 'personality');
    expect(ask(fusion, 'What is imagination and personality', wood)).toBe('');
  });

  it('takes its mood from its character, nudged by its work', () => {
    expect(moodOf({ ...seed, curiosity: 0.9 }, 'eat')).toBe('explore');
    expect(moodOf(seed, 'build')).toBe('create');
  });
});
