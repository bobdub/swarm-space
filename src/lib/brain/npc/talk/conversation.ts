/**
 * conversation — a villager's side of a talk with this player.
 *
 * What it says first comes from what it is: its name, what it is doing by the
 * shared routine, and how well the two know each other. Every answer comes
 * from the one shared voice (`EntityVoice`, `DualLearningFusion`), leaned by
 * its personality and its work, and it stays silent when nothing learned fits.
 *
 * It says nothing to the network and moves nobody: where villagers are stays
 * with the shared clock.
 */
import { enqueueMemory, rememberNpcLine } from '@/lib/brain/infinityMemory';
import { selfLearnable } from '@/lib/brain/agent/learnConsent';
import { getEntityVoice } from '@/lib/p2p/entityVoice';
import { getSharedNeuralEngine } from '@/lib/p2p/sharedNeuralEngine';
import type { GenerationIntent, VoiceSpeaker } from '@/lib/p2p/dualLearningFusion';
import type { Npc, NpcDrive, PersonalitySeed } from '../npcTypes';
import { acquaintanceWith, familiarityOf, recordExchange, recordGreeting, stillTalking, type Acquaintance } from './acquaintance';
import { npcActivity, type NpcActivity } from './activity';
import { repeatsLine } from './echo';
import { getTalk, setTalk } from './talkStore';
import { getNpc } from '../npcRegistry';
import { getEarthPoseTime } from '@/lib/brain/earth';

export interface TalkLine {
  id: string;
  /** `npc`: said by the villager. Tagged here, where it is made. */
  from: 'npc' | 'player';
  text: string;
}

/** Longest thing a player can say at once. */
export const MAX_SAID = 500;
/** A villager says a sentence or two, not an essay. */
const MAX_ANSWER = 320;

const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);

/**
 * What the villager says first, or null when it knows the player well enough
 * to go straight into conversation.
 */
export function openingLine(name: string, activity: NpcActivity, a: Acquaintance, now = Date.now()): string | null {
  const level = familiarityOf(a.npc);
  if (level === 'high') return null;
  // Walking off and back in the same ten minutes is not meeting again.
  if (level === 'cold' && !stillTalking(a, now)) return `Hello, I am ${name}, I am just ${activity.doing}.`;
  const doing = a.spokeWhile === activity.key ? `Still ${activity.doing}` : capital(activity.doing);
  // It remembers the player, who may not remember it.
  const who = familiarityOf(a.player) === 'cold' && !stillTalking(a, now) ? ` It's ${name}.` : '';
  return `${doing}—good to see you again.${who}`;
}

/** Words each trait is drawn to. */
const TRAIT_WORDS: Record<keyof PersonalitySeed, readonly string[]> = {
  curiosity: ['why', 'wonder', 'question', 'questions', 'discover', 'learn', 'learning', 'curious', 'explore', 'new'],
  empathy: ['care', 'kind', 'kindness', 'feel', 'feeling', 'listen', 'help', 'gentle', 'heart'],
  riskTolerance: ['dare', 'storm', 'wild', 'dragon', 'dragons', 'danger', 'brave', 'adventure', 'shark'],
  inventiveHarmony: ['make', 'making', 'build', 'create', 'creating', 'craft', 'music', 'song', 'art', 'idea', 'ideas'],
  relationalWarmth: ['together', 'friend', 'friends', 'home', 'love', 'welcome', 'share', 'family', 'people'],
};
const TRAITS = Object.keys(TRAIT_WORDS) as Array<keyof PersonalitySeed>;

/** How a villager speaks: its character, and a lean towards its work and its own interests. */
export function speakerFor(seed: PersonalitySeed, activity: NpcActivity): VoiceSpeaker {
  const half = (v: number) => (v + 1) / 2;
  const topics = new Set(activity.topics);
  return {
    personality: {
      awareness: half(seed.curiosity), empathy: half(seed.empathy),
      coherence: half(seed.inventiveHarmony), intent: half(seed.riskTolerance),
    },
    maxChars: MAX_ANSWER,
    lean: (text) => {
      const words: string[] = text.toLowerCase().match(/\p{L}+/gu) ?? [];
      const atWork = words.some((w) => topics.has(w)) ? 1 : 0;
      const liking = TRAITS.reduce((sum, t) => sum + (words.some((w) => TRAIT_WORDS[t].includes(w)) ? seed[t] : 0), 0);
      return atWork + Math.max(0, Math.tanh(liking));
    },
  };
}

/** What its work puts it in the mood for. */
const WORK_MOOD: Partial<Record<NpcDrive, GenerationIntent>> = {
  explore: 'explore', craft: 'create', build: 'create', grow: 'create', rest: 'reflect', fish: 'reflect', socialise: 'engage', eat: 'engage',
};

/** The strongest side of its character, nudged by what it is doing. */
export function moodOf(seed: PersonalitySeed, drive: NpcDrive | undefined): GenerationIntent {
  const mood: Record<GenerationIntent, number> = {
    engage: seed.relationalWarmth, explore: seed.curiosity, create: seed.inventiveHarmony, reflect: seed.empathy,
  };
  const now = drive && WORK_MOOD[drive];
  if (now) mood[now] += 0.4;
  return (Object.keys(mood) as GenerationIntent[]).reduce((best, k) => (mood[k] > mood[best] ? k : best));
}

/** A villager's line, tagged as its own before anything else can see it. */
function npcLine(npc: Npc, text: string): TalkLine {
  const id = crypto.randomUUID();
  rememberNpcLine({ id, npcId: npc.id, text });
  return { id, from: 'npc', text };
}

/** Walk up to a villager: its first line, if it needs one. */
export function beginTalk(npc: Npc, activity: NpcActivity): TalkLine | null {
  const text = openingLine(npc.name, activity, acquaintanceWith(npc));
  recordGreeting(npc, activity.key);
  return text ? npcLine(npc, text) : null;
}

/**
 * Say something to a villager. Returns its answer, or null when the network
 * has learned nothing that fits. `playerId` is only for this device's learner.
 */
export function sayTo(npc: Npc, activity: NpcActivity, said: string, lines: readonly TalkLine[], playerId: string): TalkLine | null {
  const text = said.trim().slice(0, MAX_SAID);
  if (!text) return null;
  let answer = '';
  try {
    answer = getEntityVoice().generateText(text, getSharedNeuralEngine(), moodOf(npc.seed, npc.currentDrive), speakerFor(npc.seed, activity))?.trim() ?? '';
  } catch { /* silence when the learner is unavailable */ }
  // The same sentence twice in one talk is not an answer.
  if (lines.some((l) => l.from === 'npc' && l.text === answer)) answer = '';
  recordExchange(npc, activity.key, !!answer);
  learnFrom(text, lines, playerId);
  return answer ? npcLine(npc, answer) : null;
}

/**
 * The player's words teach Infinity as Brain chat does, after the answer, so
 * it can't be answered with its own words. A line said back is not learned,
 * and words shared with the villager's last line count for less.
 */
function learnFrom(text: string, lines: readonly TalkLine[], playerId: string): void {
  if (!selfLearnable()) return;
  const heard = lines.filter((l) => l.from === 'npc').map((l) => l.text);
  if (heard.some((line) => repeatsLine(text, line))) return;
  enqueueMemory({ id: `chat:${crypto.randomUUID()}`, kind: 'chat', text, author: playerId, learned: true, consented: true });
  try {
    getSharedNeuralEngine().getDualLearning().ingestContentEvent({
      text, reactions: 0, comments: 1, shares: 0, trustScore: 95, peerId: playerId, timestamp: Date.now(),
      recentForOverlap: heard.at(-1),
    });
  } catch { /* learner optional */ }
}

/** A breath before the answer (ms), so the player's own line is seen first. */
const ANSWER_AFTER_MS = 500;

/** Begin talking to `npc`, once the player has held on to it. */
export function openTalk(npc: Npc): void {
  if (getTalk().npcId === npc.id) { setTalk({ hold: null }); return; }
  const first = beginTalk(npc, npcActivity(npc, getEarthPoseTime()));
  setTalk({ hold: null, npcId: npc.id, near: true, lines: first ? [first] : [], mood: 'listening' });
}

export function closeTalk(): void {
  setTalk({ hold: null, npcId: null, lines: [], mood: 'listening' });
}

/** The player says something in the open talk. False when it can't be said now. */
export function tell(said: string, playerId: string): boolean {
  const { npcId, near, mood, lines } = getTalk();
  const text = said.trim().slice(0, MAX_SAID);
  if (!npcId || !near || mood === 'thinking' || !text) return false;
  setTalk({ mood: 'thinking', lines: [...lines, { id: crypto.randomUUID(), from: 'player', text }] });
  setTimeout(() => {
    const npc = getNpc(npcId);
    const answer = npc ? sayTo(npc, npcActivity(npc, getEarthPoseTime()), text, lines, playerId) : null;
    // Closed, or talking to somebody else by now.
    if (getTalk().npcId !== npcId) return;
    setTalk({ mood: answer ? 'listening' : 'quiet', lines: answer ? [...getTalk().lines, answer] : getTalk().lines });
  }, ANSWER_AFTER_MS);
  return true;
}
