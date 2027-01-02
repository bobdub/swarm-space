/**
 * emberVoices — how the people of Ember's Brew speak: by name, from the book
 * itself (bobdub, 1 January 2027).
 *
 * `voices/embersBrew.json` holds the lines the book gives each of them,
 * copied word for word from MindsGaming's own text (commit a3aed38), with
 * the chapter. Never change a word of them, and never give a line to anybody
 * but who says it there. The learner never sees them: a villager's line is
 * kept apart from what people say (`npc/talk/conversation.ts`).
 *
 * The more the book lets somebody say, the smoother its voice (0 to 1): it
 * weighs how much its own words count when it chooses among what the network
 * has learned. Somebody the book gives no line here leans on the words of the
 * whole book, and a child on those of both its parents.
 *
 * Switching the book off (`sources/teachSources.ts`) takes the voices away.
 */
import { contentWords } from '../../uqrc/semanticBasins';
import { APPROVED_SOURCES } from '../sources/approvedSources';
import lesson from '../sources/lessons/embers-brew.json';
import { isBookOn } from '../sources/teachSources';
import { EARTH_EPOCH_MS, getEarthPoseTime } from '../earth';
import { emberChildrenAt, emberFolkOf } from './emberLife';
import spoken from './voices/embersBrew.json';

export const VOICE_BOOK = APPROVED_SOURCES.find((s) => s.id === 'embers-brew')!;
export interface BookLine { chapter: string; text: string }
export interface EmberVoice {
  lines: readonly BookLine[];
  /** Word → how much it is this one's own, 0 to 1. */
  words: ReadonlyMap<string, number>;
  /** How well the book lets us know how it speaks, 0 to 1. */
  smooth: number;
}

/** So many of its own words make a voice half smooth. */
const HALF_SMOOTH_WORDS = 60;
/** What everybody there has of the book as a whole. */
const SHARED_SMOOTH = 0.25;

const linesOf = (name: string): BookLine[] => ((spoken as unknown as Record<string, [string, string][]>)[name] ?? []).map(([chapter, text]) => ({ chapter, text }));

const voices = new Map<string, EmberVoice>();
/** The voice of somebody living at epoch `ms`, with all it has from those before it. */
function voiceNamed(name: string, ms: number): EmberVoice {
  const held = voices.get(name);
  if (held) return held;
  const lines = linesOf(name), counts = new Map<string, number>();
  let said = 0;
  for (const l of lines) for (const w of contentWords(l.text)) { counts.set(w, (counts.get(w) ?? 0) + 1); said++; }
  const words = new Map<string, number>();
  // The words of the whole book lie under everybody's own.
  const most = Math.max(...(lesson.words as [string, number][]).map(([, n]) => n));
  for (const [w, n] of lesson.words as [string, number][]) words.set(w, 0.3 * Math.sqrt(n / most));
  // Its parents are looked up at its birth, when both lived: they may be gone by now.
  const child = emberChildrenAt(ms).find((c) => c.name === name);
  const from = child ? child.parents.map((p) => voiceNamed(p, child.bornMs)) : [];
  for (const v of from) for (const [w, k] of v.words) words.set(w, Math.max(words.get(w) ?? 0, k * 0.8));
  for (const [w, n] of counts) words.set(w, Math.max(words.get(w) ?? 0, n / (n + 1) + 0.2));
  const inherited = from.reduce((sum, v) => sum + v.smooth, 0) / (from.length || 1);
  const voice = { lines, words, smooth: Math.max(SHARED_SMOOTH, inherited, said / (said + HALF_SMOOTH_WORDS)) };
  voices.set(name, voice);
  return voice;
}

/** How somebody of the island speaks, or null for anybody else, or when the book is off. */
export function emberVoiceOf(npcId: string, seconds = getEarthPoseTime()): EmberVoice | null {
  const islander = emberFolkOf(npcId, seconds);
  if (!islander || !isBookOn(VOICE_BOOK.id)) return null;
  return voiceNamed(islander.npc.name, EARTH_EPOCH_MS + seconds * 1000);
}

/** How much a sentence sounds like it, 0 to 1. */
export function soundsLike(voice: EmberVoice, text: string): number {
  const words = contentWords(text);
  if (!words.length) return 0;
  return voice.smooth * Math.min(1, words.reduce((sum, w) => sum + (voice.words.get(w) ?? 0), 0) / Math.sqrt(words.length * 2));
}

/** Greetings, trade and thanks, which have few words of their own to go by. */
const COURTESY: readonly [asked: RegExp, answers: RegExp][] = [
  [/^\s*(hello|hi|hey|good (day|morning|evening)|greetings|welcome|how (are|do) you)\b/i, /^(good (day|morning)|a good day|welcome|always great|here, here|how do you do)/i],
  [/\b(sell|buy|trade|menu|offer)\b/i, /(get your chew|trading fee|like a meal|what can i get|like a beer)/i],
  [/\b(thanks|thank you|bye|goodbye|see you|farewell)\b/i, /(thank you|come back|i'll be back|be back again|safe|stay dry)/i],
];
/** Two words that are one but for their ending: egg and eggs, walk and walking. */
const stem = (w: string) => w.replace(/(ing|ies|es|ed|s|y)$/, '');

/**
 * What it said in the book that answers this, or null. A line is only given
 * when it shares a word with what was said to it, and not twice in one talk.
 */
export function bookAnswer(voice: EmberVoice, said: string, used: ReadonlySet<string>): BookLine | null {
  const free = voice.lines.filter((l) => !used.has(l.text));
  const asked = [...new Set(contentWords(said).map(stem))].filter((w) => w.length > 2);
  let best: BookLine | null = null, most = 0;
  for (const l of free) {
    const words = new Set(contentWords(l.text).map(stem));
    const shared = asked.filter((w) => words.has(w));
    // A rare word shared says more than a common one, and a short line keeps to the point.
    const score = shared.reduce((sum, w) => sum + 1 / Math.sqrt(voice.lines.filter((o) => contentWords(o.text).some((x) => stem(x) === w)).length), 0) / Math.sqrt(4 + words.size);
    if (score > most) { most = score; best = l; }
  }
  if (best) return best;
  for (const [ask, answer] of COURTESY) if (ask.test(said)) return free.find((l) => answer.test(l.text)) ?? null;
  return null;
}
