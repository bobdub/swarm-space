/**
 * Playing the Quantum Quiz on this device: paying the fee, the answers so far,
 * and handing them in. A question's clock starts when it is first shown and
 * doesn't stop for a closed window or a reload.
 */
import { assertMayAct } from '@/lib/agents/citizenship/mayAct';
import { getCurrentUser } from '@/lib/auth';
import { networkScoped } from '@/lib/blockchain/network';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { networkNow } from '@/lib/time/networkClock';
import { offlineSpendProblem } from '@/lib/world/playMode';
import { isQuestionId } from './quizDraw';
import { entryId, freeId, kittyAddress, KITTY, QUIZ_FEE, QUIZ_LENGTH, quizNights, SHEET_AMOUNT, sheetId, TOPIC_FEE, topicId, type QuizSubject } from './quizLedger';
import { worldTime } from './quizWords';
import { HAND_IN_MS, LAST_ENTRY_MS, quizCloses, quizOpens, quizWeekAt } from './quizTime';

export const ANSWER_MS = 20_000;

export interface QuizProgress {
  /** One mark for every question that is over. */
  marks: string;
  /** When the question now open was shown (network clock), or null between questions. */
  askedAt: number | null;
  /** The questions as drawn when play began, so news from the ledger can't change them halfway. */
  paper?: string[];
}

const START: QuizProgress = { marks: '', askedAt: null };
const key = (week: number, userId: string) => networkScoped(`quantum-quiz:${week}:${userId}`);

/** The answers so far, with a question whose time ran out marked as not answered. */
export function readProgress(week: number, userId: string, now = networkNow()): QuizProgress {
  let p = START;
  try {
    const raw = JSON.parse(localStorage.getItem(key(week, userId)) ?? 'null') as QuizProgress | null;
    if (raw && typeof raw.marks === 'string' && /^[0-3-]*$/.test(raw.marks) && raw.marks.length <= QUIZ_LENGTH) {
      p = { marks: raw.marks, askedAt: typeof raw.askedAt === 'number' && raw.marks.length < QUIZ_LENGTH ? raw.askedAt : null };
      if (Array.isArray(raw.paper) && raw.paper.length === QUIZ_LENGTH && raw.paper.every(isQuestionId)) p.paper = raw.paper;
    }
  } catch { /* nothing kept */ }
  return p.askedAt !== null && now - p.askedAt > ANSWER_MS ? save(week, userId, { ...p, marks: `${p.marks}-`, askedAt: null }) : p;
}

function save(week: number, userId: string, p: QuizProgress): QuizProgress {
  try { localStorage.setItem(key(week, userId), JSON.stringify(p)); } catch { /* storage unavailable: kept on screen only */ }
  return p;
}

/**
 * Practice: free, at any time, for guests too. It wins nothing and goes on no
 * record. It is kept as a quiz with a number no real one has, and is never
 * handed in.
 */
export const PRACTICE = 0;
export function startPractice(userId: string, paper: string[]): QuizProgress {
  return save(PRACTICE, userId, { marks: '', askedAt: networkNow(), paper });
}

/** Show the next question, of the `paper` drawn for the player: its clock starts. */
export function askNext(week: number, userId: string, paper: string[], now = networkNow()): QuizProgress {
  const p = readProgress(week, userId, now);
  return p.askedAt !== null || p.marks.length >= QUIZ_LENGTH ? p : save(week, userId, { ...p, paper: p.paper ?? paper, askedAt: now });
}

/** Answer the open question with `choice` (0 is right). Too late counts as no answer. */
export function answer(week: number, userId: string, choice: number, now = networkNow()): QuizProgress {
  const p = readProgress(week, userId, now);
  return p.askedAt === null ? p : save(week, userId, { ...p, marks: p.marks + String(choice), askedAt: null });
}

/** Why nobody can start a quiz at this moment, or null. */
export function quizDoorsProblem(now = networkNow()): string | null {
  const week = quizWeekAt(now);
  if (now < quizOpens(week)) return 'The first Quantum Quiz has not opened yet.';
  if (now > quizCloses(week) - LAST_ENTRY_MS) return `Entries are closed. The next quiz opens at ${worldTime(quizCloses(week))}.`;
  return null;
}

const memberProblem = (user: Parameters<typeof isGuestUser>[0], what: string): string | null =>
  !user ? `Sign in to ${what}.` : isGuestUser(user) ? `Guests can look at the record. Sign in as a member to ${what}.` : null;

/** Why `user` can't enter now, or null. */
export const quizEntryProblem = (user: Parameters<typeof isGuestUser>[0], now = networkNow()): string | null =>
  memberProblem(user, 'enter') ?? quizDoorsProblem(now) ?? offlineSpendProblem('enter the quiz');

/** Why `user` can't choose the next quiz's topic now, or null. */
export const topicProblem = (user: Parameters<typeof isGuestUser>[0], now = networkNow()): string | null =>
  memberProblem(user, 'choose the topic') ?? quizDoorsProblem(now) ?? offlineSpendProblem('choose the topic');

/** Pay a signed amount into this quiz's kitty, once per account however many devices ask. `toCome` must be there too, for what has to follow. */
async function pay(userId: string, week: number, amount: number, onceId: string, meta: Record<string, unknown>, toCome = 0): Promise<void> {
  await assertMayAct();
  const { swarmSpendProblem, transferSwarm } = await import('@/lib/blockchain/token');
  const { getSwarmChain } = await import('@/lib/blockchain/chain');
  const chain = getSwarmChain();
  await chain.whenReady();
  const id = freeId(() => [...chain.getChain().flatMap((b) => b.transactions ?? []), ...chain.getPendingTransactions()], { id: onceId, from: userId, to: kittyAddress(week), amount });
  if (!id) return;
  const short = await swarmSpendProblem(userId, amount + toCome, 'charged');
  if (short) throw new Error(toCome ? `Entering takes ${amount} SWARM, and ${toCome.toFixed(6)} more to hand in your answers. ${short}` : short);
  await transferSwarm({ from: userId, to: kittyAddress(week), amount, meta, onceId: id });
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('blockchain-transaction'));
}

let entering = false;

/** Put the fee in Bob's Kitty. Returns the number of the quiz entered. */
export async function enterQuiz(): Promise<number> {
  const user = getCurrentUser();
  const problem = quizEntryProblem(user);
  if (problem || !user) throw new Error(problem ?? 'Sign in to enter the quiz.');
  if (entering) throw new Error(`Your fee is already on its way to ${KITTY}.`);
  entering = true;
  try {
    const week = quizWeekAt(networkNow());
    await pay(user.id, week, QUIZ_FEE, entryId(week, user.id), { quiz: 'entry', week }, SHEET_AMOUNT);
    return week;
  } finally {
    entering = false;
  }
}

let choosing = false;

/** Pay for the next quiz to ask most about `topic`. Returns that quiz's number. */
export async function chooseTopic(topic: QuizSubject): Promise<number> {
  const user = getCurrentUser();
  const problem = topicProblem(user);
  if (problem || !user) throw new Error(problem ?? 'Sign in to choose the topic.');
  if (choosing) throw new Error('Your topic is already on its way.');
  choosing = true;
  try {
    const week = quizWeekAt(networkNow()) + 1;
    const { getSwarmChain } = await import('@/lib/blockchain/chain');
    const chain = getSwarmChain();
    await chain.whenReady();
    if (quizNights([...chain.getChain().flatMap((b) => b.transactions ?? []), ...chain.getPendingTransactions()]).get(week)?.topic) {
      throw new Error('Somebody has just chosen the topic. Nothing was charged.');
    }
    await pay(user.id, week, TOPIC_FEE, topicId(week, user.id), { quiz: 'topic', week, topic });
    return week;
  } finally {
    choosing = false;
  }
}

/** Hand the answers in. What was never answered counts as wrong. */
export async function handIn(week: number): Promise<void> {
  const user = getCurrentUser();
  if (!user) throw new Error('Sign in to hand in your answers.');
  if (networkNow() >= quizCloses(week)) throw new Error('This quiz is over.');
  const offline = offlineSpendProblem('hand in your answers');
  if (offline) throw new Error(offline);
  const marks = readProgress(week, user.id).marks.padEnd(QUIZ_LENGTH, '-');
  await pay(user.id, week, SHEET_AMOUNT, sheetId(week, user.id), { quiz: 'sheet', week, marks });
}

/** Whether this device holds answers that should go in now: all done, or out of time. */
export function shouldHandIn(week: number, userId: string, now = networkNow()): boolean {
  const { marks } = readProgress(week, userId, now);
  return marks.length === QUIZ_LENGTH || (marks.length > 0 && now > quizCloses(week) - HAND_IN_MS);
}
