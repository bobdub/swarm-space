/**
 * villagerNaming — finds a name for each villager born here among the words
 * the network has learned, and settles it with other players.
 *
 * Best are the names people mention, such as "Rowan" in "a letter from Rowan".
 * Then come the things people talk about and what they call them, those that
 * sound like a name first: "Rusty" before "Lantern" in "the rusty lantern".
 * All are read from the sentences the language learner keeps
 * (`getExpressions`). Which one a villager gets leans to sentences its own character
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
import type { PersonalitySeed } from './npcTypes';
import { hash01 } from './npcIdentity';
import { likingFor, wordsIn } from './talk/traitWords';
import {
  bornHere, isVillagerName, livingNames, mergeVillagerName, namesAround, nameRecords, type VillagerName,
} from './villagerNames';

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
/** A capitalised word straight after an ordinary one, and not the start of a sentence. Of "Rowan Hill" only the first. */
const A_NAME = /(?<=(?<!\p{L})\p{Ll}[\p{L}'’]*[,;:]? )\p{Lu}\p{Ll}{2,8}(?![\p{L}\p{M}\d_-])/gu;
/** Capitalised, but nobody's name. */
const DAYS = new Set('Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March July September October November December Christmas Easter English Internet'.split(' '));
/** From the determiner to its thing, at most this many words. */
const PHRASE_WORDS = 4;

export interface LearnedThing {
  word: string;
  weight: number;
  sentences: string[];
  /** People talked about it, not only the lines Infinity starts out with. */
  heard: boolean;
  /** Somebody's name, or like one: it is only ever written with a capital. */
  person: boolean;
}

/** The names and things talked about in what was learned, with how strongly and where. */
export function learnedThings(learned: ReadonlyArray<Pick<LearnedExpression, 'text' | 'weight' | 'source'>>): LearnedThing[] {
  const things = new Map<string, LearnedThing>();
  const add = (word: string, { text, weight, source }: (typeof learned)[number], person: boolean) => {
    if (isBlockedToken(word) || !isVillagerName(nameOf(word))) return;
    const thing = things.get(word) ?? { word, weight: 0, sentences: [], heard: false, person };
    thing.weight += Math.max(0, weight);
    thing.sentences.push(text);
    thing.heard ||= source !== 'personality';
    things.set(word, thing);
  };
  const ordinary = new Set(learned.flatMap(({ text }) => text.match(/(?<!\p{L})\p{Ll}+/gu) ?? []));
  for (const line of learned) {
    // Addresses, handles and tags are neither names nor things.
    const text = line.text.replace(/\S*(?:[@/#_\d]|\w\.\w)\S*/g, ' , ');
    const all = text.match(/\p{L}+/gu) ?? [];
    // In A Title Every Word Has A Capital, which says nothing.
    if (line.source !== 'personality' && all.filter((w) => /^\p{Ll}/u.test(w)).length > all.length / 3) {
      for (const [name] of text.matchAll(A_NAME)) {
        if (!DAYS.has(name) && !ordinary.has(name.toLowerCase())) add(name, line, true);
      }
    }
    for (const phrase of text.split(/[^\p{L}\p{M}\s'’-]+/u)) {
      const words = phrase.split(/\s+/).filter(Boolean);
      for (let i = 0; i < words.length; i++) {
        if (!BEFORE_A_THING.has(words[i].toLowerCase())) continue;
        let end = i;
        const ends = (w: string) => SEMANTIC_STOP_WORDS.has(w) || JOINS.has(w);
        while (end + 1 < words.length && !ends(words[end + 1].toLowerCase())) end++;
        const word = words[end];
        const next = words[end + 1]?.toLowerCase();
        if (end - i > PHRASE_WORDS || (next !== undefined && !AFTER_A_THING.has(next))) continue;
        if (end === i || word !== word.toLowerCase() || NOT_A_THING.test(word) || PLAIN.has(word)) continue;
        add(word, line, false);
        // What it is like can be a better name still: "Rusty".
        for (const like of words.slice(i + 1, end)) if (like === like.toLowerCase() && !NOT_A_THING.test(like) && !PLAIN.has(like)) add(like, line, false);
      }
    }
  }
  return [...things.values()];
}

const nameOf = (word: string): string => word[0].toUpperCase() + word.slice(1);

/** How much a word sounds like a first name, 0 to 1.5: short, with a soft ending as in Rusty, Willa, Amber or Robin. */
export function soundsLikeAName(word: string): number {
  if (word.length > 7) return 0;
  const ending = /(?:y|ie|a|o)$/.test(word) ? 1 : /(?:[aeio][nlrt]|ow|is|le)$/.test(word) ? 0.5 : 0;
  return ending && ending + (word.length <= 6 ? 0.5 : 0);
}

/** The best learned word for a villager that nobody in `taken` goes by, or null. */
export function pickName(villager: { name: string; seed: PersonalitySeed }, things: readonly LearnedThing[], taken: ReadonlySet<string>): string | null {
  let best: { name: string; score: number } | null = null;
  for (const { word, weight, sentences, heard, person } of things) {
    const name = nameOf(word);
    if (taken.has(name)) continue;
    const liked = Math.max(...sentences.map((s) => likingFor(villager.seed, wordsIn(s))));
    // More than all the rest together: a name is a name.
    const score = (person ? 7 : 0) + (heard ? 1 : 0) + 2 * soundsLikeAName(word) + liked + 0.5 * Math.tanh(weight / 3) + hash01(`${villager.name}:called:${word}`);
    if (!best || score > best.score) best = { name, score };
  }
  return best?.name ?? null;
}

let broadcast: ((msg: VillagerNamesMessage) => void) | null = null;
let comparedAt = -Infinity;

/** Records in one message, which stays under the mesh's message limit. All but always one message holds them all. */
export const PAGE = 400;

/** Send every record, in as many messages as it takes. Only the last one asks. */
function send(names: readonly VillagerName[], ask: boolean, out: (msg: VillagerNamesMessage) => void): void {
  let from = 0;
  do {
    const last = from + PAGE >= names.length;
    out({ type: 'villager-names', names: names.slice(from, from + PAGE), ask: ask && last });
    from += PAGE;
  } while (from < names.length);
}

function tell(now: number): void {
  comparedAt = Date.now();
  if (broadcast) send(nameRecords(now), true, broadcast);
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
  let given = false;
  for (const villager of waiting) {
    const name = pickName(villager, things, namesAround(villager.name));
    if (!name || !mergeVillagerName({ villager: villager.name, name, namedAt: now }, now)) continue;
    given = true;
  }
  if (given && isOnlinePlay()) tell(now);
}

/** A message from a peer. Answered through `reply` when more is known here. */
export function acceptVillagerNames(payload: unknown, reply: (msg: VillagerNamesMessage) => void): void {
  const msg = payload as VillagerNamesMessage | null;
  if (!msg || msg.type !== 'villager-names' || !Array.isArray(msg.names)) return;
  const now = networkNow();
  const theirs = msg.names.slice(0, PAGE);
  for (const record of theirs) mergeVillagerName(record, now);
  if (msg.ask !== true) return;
  const news = nameRecords(now).filter((ours) =>
    !theirs.some((r) => r?.villager === ours.villager && r.name === ours.name && r.namedAt <= ours.namedAt));
  if (news.length) send(news, false, reply);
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
