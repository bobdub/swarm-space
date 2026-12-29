/**
 * villagerNaming — finds a name for each villager born here among the words
 * the network has learned, and settles it with other players.
 *
 * The words are the things people talk about: in the sentences the language
 * learner keeps (`getExpressions`), the word that ends "the rusty lantern" or
 * "my garden". Which one a villager gets leans to sentences its own character
 * is drawn to and to words heard more often, and words from people come before
 * those Infinity starts out with. There is no list of names.
 *
 * Before naming anybody, connected players are asked what they call them, so
 * a name is normally picked once and then passed on. Names given apart are
 * settled by `mergeVillagerName`. The mesh is attached by `p2pPlacementBridge.ts`.
 */
import { networkNow } from '@/lib/time/networkClock';
import { isOnlinePlay, subscribePlayMode } from '@/lib/world/playMode';
import { getSharedNeuralEngine } from '@/lib/p2p/sharedNeuralEngine';
import { isBlockedToken } from '@/lib/p2p/tokenBlocklist';
import { SEMANTIC_STOP_WORDS } from '@/lib/uqrc/semanticBasins';
import type { LearnedExpression } from '@/lib/brain/infinityPersonality';
import { NPC_CAP, type PersonalitySeed } from './npcTypes';
import { hash01 } from './npcIdentity';
import { INITIAL_NPCS } from './seedCommunity';
import { likingFor, wordsIn } from './talk/traitWords';
import { bornHere, isVillagerName, MAX_PER_VILLAGER, livingNames, mergeVillagerName, nameRecords, type VillagerName } from './villagerNames';

/** What the sender calls the villagers. `ask`: tell me if you know more. */
export interface VillagerNamesMessage { type: 'villager-names'; names: VillagerName[]; ask: boolean }

/** How often it is checked whether somebody needs a name. */
export const CHECK_MS = 30_000;
/** After starting, time for the mesh to connect and the learner to read its memory. */
export const FIRST_CHECK_MS = 45_000;
/** How long other players get to say what they call a villager. */
export const ANSWER_WAIT_MS = 4_000;
/** Names are compared with other players' this often. */
const COMPARE_MS = 5 * 60_000;
/** The most records one message is read for: as many as can be kept. */
const MAX_NAMES = NPC_CAP * MAX_PER_VILLAGER;

/** "the", "my"…: what comes after is somebody's or something. */
const BEFORE_A_THING = new Set('the a an my your our their his her its this that every each'.split(' '));
/** Describing and doing words that can end such a phrase all the same. */
const NOT_A_THING = /(?:ed|ing|ly|ous|ful|ive|able|ible|less|est|[^s]s)$/;
/** What follows a thing rather than a doing word: "the dragon of", not "the dragon flew over". */
const AFTER_A_THING = new Set('of is was are were has had have will would can could that which who'.split(' '));
/** Things too plain to tell anybody apart by. */
const PLAIN = new Set('way thing person people someone time day week month year lot bit part kind sort type case fact reason answer question number amount user guy man woman model operator'.split(' '));
/** Joining words the shared stop words leave out. */
const JOINS = new Set('by near while because through without during between among beside behind after before until since along around across against within beyond toward towards where whose'.split(' '));
/** From the determiner to its thing, at most this many words. */
const PHRASE_WORDS = 4;

export interface LearnedThing {
  word: string;
  weight: number;
  sentences: string[];
  /** People talked about it, not only the lines Infinity starts out with. */
  heard: boolean;
}

/** The things talked about in what was learned, with how strongly and where. */
export function learnedThings(learned: ReadonlyArray<Pick<LearnedExpression, 'text' | 'weight' | 'source'>>): LearnedThing[] {
  const things = new Map<string, LearnedThing>();
  for (const { text, weight, source } of learned) {
    // Addresses and people called on are nobody's words for a thing.
    for (const phrase of text.replace(/\S*(?:[@/#_\d]|\w\.\w)\S*/g, ' , ').split(/[^\p{L}\p{M}\s'’-]+/u)) {
      const words = phrase.split(/\s+/).filter(Boolean);
      for (let i = 0; i < words.length; i++) {
        if (!BEFORE_A_THING.has(words[i].toLowerCase())) continue;
        let end = i;
        const ends = (w: string) => SEMANTIC_STOP_WORDS.has(w) || JOINS.has(w);
        while (end + 1 < words.length && !ends(words[end + 1].toLowerCase())) end++;
        const word = words[end];
        const next = words[end + 1]?.toLowerCase();
        if (end - i > PHRASE_WORDS || (next !== undefined && !AFTER_A_THING.has(next))) continue;
        // Capitals inside a sentence are mostly people's own names: leave those be.
        if (end === i || word !== word.toLowerCase() || NOT_A_THING.test(word) || isBlockedToken(word) || PLAIN.has(word)) continue;
        if (!isVillagerName(nameOf(word))) continue;
        const thing = things.get(word) ?? { word, weight: 0, sentences: [], heard: false };
        thing.weight += Math.max(0, weight);
        thing.sentences.push(text);
        thing.heard ||= source !== 'personality';
        things.set(word, thing);
      }
    }
  }
  return [...things.values()];
}

const nameOf = (word: string): string => word[0].toUpperCase() + word.slice(1);

/** The best learned word for a villager that nobody in `taken` goes by, or null. */
export function pickName(villager: { name: string; seed: PersonalitySeed }, things: readonly LearnedThing[], taken: ReadonlySet<string>): string | null {
  let best: { name: string; score: number } | null = null;
  for (const { word, weight, sentences, heard } of things) {
    const name = nameOf(word);
    if (taken.has(name)) continue;
    const liked = Math.max(...sentences.map((s) => likingFor(villager.seed, wordsIn(s))));
    const score = (heard ? 1 : 0) + liked + 0.5 * Math.tanh(weight / 3) + hash01(`${villager.name}:called:${word}`);
    if (!best || score > best.score) best = { name, score };
  }
  return best?.name ?? null;
}

let broadcast: ((msg: VillagerNamesMessage) => void) | null = null;
let comparedAt = -Infinity;

function tell(now: number): void {
  comparedAt = Date.now();
  broadcast?.({ type: 'villager-names', names: nameRecords(now), ask: true });
}

function unnamed(now: number) {
  const named = new Set(livingNames(now).map((r) => r.villager));
  return bornHere(now).filter((v) => !named.has(v.name));
}

/** Name every villager that has none. They stay as they are while nothing fitting has been learned. */
export function nameTheUnnamed(now = networkNow()): void {
  const waiting = unnamed(now);
  if (!waiting.length) return;
  const things = learnedThings(getSharedNeuralEngine().getDualLearning().languageLearner.getExpressions());
  const taken = new Set([...INITIAL_NPCS.map((n) => n.name), ...livingNames(now).map((r) => r.name)]);
  let given = false;
  for (const villager of waiting) {
    const name = pickName(villager, things, taken);
    if (!name || !mergeVillagerName({ villager: villager.name, name, namedAt: now }, now)) continue;
    taken.add(name);
    given = true;
  }
  if (given && isOnlinePlay()) tell(now);
}

/** A message from a peer. Answered through `reply` when more is known here. */
export function acceptVillagerNames(payload: unknown, reply: (msg: VillagerNamesMessage) => void): void {
  const msg = payload as VillagerNamesMessage | null;
  if (!msg || msg.type !== 'villager-names' || !Array.isArray(msg.names)) return;
  const now = networkNow();
  const theirs = msg.names.slice(0, MAX_NAMES);
  for (const record of theirs) mergeVillagerName(record, now);
  if (msg.ask !== true) return;
  const news = nameRecords(now).filter((ours) =>
    !theirs.some((r) => r?.villager === ours.villager && r.name === ours.name && r.namedAt <= ours.namedAt));
  if (news.length) reply({ type: 'villager-names', names: news, ask: false });
}

/** Attach the mesh; null detaches it. */
export function attachVillagerNames(fn: ((msg: VillagerNamesMessage) => void) | null): void {
  broadcast = fn;
}

let stop: (() => void) | null = null;

/** Keep every villager named while the world runs. Safe to call again. */
export function startVillagerNaming(): void {
  if (stop) return;
  let answers: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    try {
      const now = networkNow();
      const waiting = unnamed(now).length > 0;
      const online = isOnlinePlay() && broadcast !== null;
      if (online && (waiting || Date.now() - comparedAt >= COMPARE_MS)) tell(now);
      if (!waiting) return;
      clearTimeout(answers);
      answers = setTimeout(() => {
        try { nameTheUnnamed(); } catch (err) { console.warn('[villagerNaming] could not name', err); }
      }, online ? ANSWER_WAIT_MS : 0);
    } catch (err) { console.warn('[villagerNaming] check failed', err); }
  };
  let every: ReturnType<typeof setInterval> | undefined;
  const first = setTimeout(() => { check(); every = setInterval(check, CHECK_MS); }, FIRST_CHECK_MS);
  // Somebody new to compare with: at the next check.
  const unsubscribe = subscribePlayMode(() => { if (!isOnlinePlay()) comparedAt = -Infinity; });
  stop = () => { clearTimeout(first); clearTimeout(answers); clearInterval(every); unsubscribe(); stop = null; };
}

export function _resetVillagerNamingForTest(): void {
  stop?.();
  broadcast = null;
  comparedAt = -Infinity;
}
