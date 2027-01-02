/** The quiz's wording that more than one place needs. */
import type { QuizSubject } from './quizLedger';
import { EARTH_EPOCH_MS } from '@/lib/brain/earth';
import { getWorldClock, worldDateLabel } from '@/lib/time/worldClock';

export const SUBJECT_NAMES: Record<QuizSubject, string> = {
  swarm: 'Swarm Space', mintme: 'MintMe', llms: 'Language models', science: 'Science', space: 'Space', geography: 'Places', history: 'History',
  music: 'Music', screen: 'Stage and screen', words: 'Books and words', sport: 'Sport and games', food: 'Food and drink', animals: 'Animals',
};

export const swarm = (amount: number): string => `${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })} SWARM`;

/** An instant as the pub clock will show it: "09:12 on 14 Corsair". Every time in the quiz is told this way (bobdub, 2 January 2027). */
export function worldTime(ms: number): string {
  const c = getWorldClock((ms - EARTH_EPOCH_MS) / 1000);
  return `${c.time} on ${worldDateLabel(c)}`;
}

/** The same instant where the reader lives: what the button under the pub clock is for. */
export const localTime = (ms: number): string =>
  new Date(ms).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });

const CHEERS = ['Spot on!', 'Brilliant!', 'You knew it!', 'Right you are!', 'Marvellous!'];
const NEVER_MIND = ['Now you know!', 'One more for the collection.', 'Nicely tried.', 'The next one is yours.'];
/** What the quizmaster says after question `n`. */
export const cheer = (right: boolean, n: number): string => (right ? CHEERS[n % CHEERS.length] : NEVER_MIND[n % NEVER_MIND.length]);

export const verdict = (score: number): string =>
  score >= 17 ? 'The whole bar is on its feet.' : score >= 13 ? 'That is a score to sing about.' : score >= 8 ? 'A fine round, well played.' : 'Every question is one you will know next time.';
