/**
 * Which questions a player gets. Everybody has the same subjects, but the
 * questions are drawn for each alone, so nobody can pass the answers round the
 * bar. The draw is the same on all of a player's devices, and walks through a
 * subject before it repeats.
 */
import { hash01 } from '@/lib/brain/npc/npcIdentity';
import { QUESTIONS, type QuizQuestion } from './questions';
import { isSubject, paperOf, QUIZ_SUBJECTS, type QuizSubject } from './quizLedger';

export interface AskedQuestion extends QuizQuestion {
  /** The order the answers are shown in: places in `answers`, where 0 is right. */
  order: number[];
}

/** The numbers below `n` in an order that depends on `seed` alone. */
const shuffled = (n: number, seed: string): number[] =>
  Array.from({ length: n }, (_, i) => ({ i, at: hash01(`${seed}:${i}`) })).sort((a, b) => a.at - b.at || a.i - b.i).map(({ i }) => i);

const ID = /^([a-z]+):(\d+)$/;
const find = (id: unknown): QuizQuestion | undefined => {
  const [, subject, n] = (typeof id === 'string' && ID.exec(id)) || [];
  return isSubject(subject) ? QUESTIONS[subject][Number(n)] : undefined;
};
export const isQuestionId = (id: unknown): id is string => !!find(id);

/** The ids of a player's twenty questions. `topicOf`: what a member chose for a quiz, if anybody did. */
export function drawPaper(playerId: string, week: number, topicOf: (week: number) => QuizSubject | undefined): string[] {
  // How many of a subject the quizzes before this one took.
  const taken = new Map<QuizSubject, number>();
  const take = (subject: QuizSubject) => { const n = taken.get(subject) ?? 0; taken.set(subject, n + 1); return n; };
  for (let w = 1; w < week; w++) paperOf(w, topicOf(w)).forEach(take);
  return paperOf(week, topicOf(week)).map((subject) => {
    const { length } = QUESTIONS[subject];
    return `${subject}:${shuffled(length, `quiz:${playerId}:${subject}`)[take(subject) % length]}`;
  });
}

/** Twenty questions for practice, one or two from every subject, and none of `keep`: those the player is paying to be asked. */
export function practicePaper(keep: readonly string[]): string[] {
  const used = new Set(keep);
  return paperOf(1 + Math.floor(Math.random() * QUIZ_SUBJECTS.length)).map((subject) => {
    const free = QUESTIONS[subject].map((_, i) => `${subject}:${i}`).filter((id) => !used.has(id));
    const id = free[Math.floor(Math.random() * free.length)];
    used.add(id);
    return id;
  });
}

/** One question, with its answers in this player's order. */
export function questionFor(id: string, playerId: string, week: number): AskedQuestion {
  const q = find(id)!;
  return { ...q, order: shuffled(q.answers.length, `quiz:${playerId}:${week}:${id}`) };
}
