/**
 * What is kept of a book: which words it uses more than once, and how often two
 * of them stand near each other in a sentence. Both lists are in alphabetical
 * order and pairs met only once are left out, so no sentence is kept and none
 * can be put together again from it.
 */
import { contentWords, splitSentences, type LessonTies } from '../../uqrc/semanticBasins';

export interface Lesson {
  v: 1;
  /** word, how many sentences use it */
  words: Array<[string, number]>;
  /** index of a word, index of a later word, how many sentences hold both close together */
  pairs: Array<[number, number, number]>;
}

const NEAR = 4;
const MIN_TIMES = 2;
const ONE_WORD = /^[\p{L}\p{N}_]{3,40}$/u;

/** "don't" and "dragon's" would otherwise leave "don" and a loose "s" behind. */
const withoutContractions = (text: string) => text
  .replace(/[\p{L}]+n['’]t\b/gu, ' ')
  .replace(/(\p{L})['’]\p{L}{1,2}\b/gu, '$1');

const add = (counts: Map<string, number>, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);

export function makeLesson(texts: string[]): Lesson {
  const words = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const sentence of texts.flatMap((text) => splitSentences(withoutContractions(text)))) {
    const said = [...new Set(contentWords(sentence))];
    said.forEach((word, i) => {
      add(words, word);
      for (const other of said.slice(i + 1, i + 1 + NEAR)) add(pairs, [word, other].sort().join('|'));
    });
  }
  const kept = [...pairs].filter(([, times]) => times >= MIN_TIMES).map(([key, times]) => [...key.split('|'), times] as [string, string, number]);
  const used = [...new Set(kept.flatMap(([a, b]) => [a, b]))].sort();
  const at = new Map(used.map((word, i) => [word, i]));
  return {
    v: 1,
    words: used.map((word) => [word, words.get(word) ?? 0]),
    pairs: kept
      .map(([a, b, times]): [number, number, number] => [at.get(a) ?? 0, at.get(b) ?? 0, times])
      .sort((x, y) => x[0] - y[0] || x[1] - y[1]),
  };
}

/**
 * How strongly each pair is tied: near 1 for two words seldom apart and often
 * met, near 0 for two common words that met by chance.
 */
export function tiesOf(lesson: Lesson): LessonTies {
  const ties = new Map<string, Map<string, number>>();
  const tie = (a: string, b: string, strength: number) => {
    const near = ties.get(a) ?? new Map<string, number>();
    near.set(b, strength);
    ties.set(a, near);
  };
  if (lesson.v !== 1) return ties;
  for (const [a, b, times] of lesson.pairs) {
    const [one, other] = [lesson.words[a], lesson.words[b]];
    if (!one || !other || !ONE_WORD.test(one[0]) || !ONE_WORD.test(other[0]) || times < MIN_TIMES) continue;
    const strength = (times / Math.sqrt(one[1] * other[1])) * (times / (times + 1));
    if (!(strength > 0 && strength <= 1)) continue;
    tie(one[0], other[0], strength);
    tie(other[0], one[0], strength);
  }
  return ties;
}
