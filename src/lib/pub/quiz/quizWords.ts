/** The quiz's wording that more than one place needs. */
import type { QuizSubject } from './quizLedger';
import { quizCloses } from './quizTime';

export const SUBJECT_NAMES: Record<QuizSubject, string> = {
  swarm: 'Swarm Space', mintme: 'MintMe', llms: 'Language models', science: 'Science', space: 'Space', geography: 'Places', history: 'History',
  music: 'Music', screen: 'Stage and screen', words: 'Books and words', sport: 'Sport and games', food: 'Food and drink', animals: 'Animals',
};

export const swarm = (amount: number): string => `${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })} SWARM`;

/** "Thursday 7 January, 9 pm in New York". */
export const closingNight = (week: number): string =>
  `Thursday ${new Date(quizCloses(week) - 8 * 60 * 60 * 1000).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' })}, 9 pm in New York`;

/** The same instant on the reader's own clock. */
export const onYourClock = (ms: number): string => new Date(ms).toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' });

const CHEERS = ['Spot on!', 'Brilliant!', 'You knew it!', 'Right you are!', 'Marvellous!'];
const NEVER_MIND = ['Now you know!', 'One more for the collection.', 'Nicely tried.', 'The next one is yours.'];
/** What the quizmaster says after question `n`. */
export const cheer = (right: boolean, n: number): string => (right ? CHEERS[n % CHEERS.length] : NEVER_MIND[n % NEVER_MIND.length]);

export const verdict = (score: number): string =>
  score >= 17 ? 'The whole bar is on its feet.' : score >= 13 ? 'That is a score to sing about.' : score >= 8 ? 'A fine round, well played.' : 'Every question is one you will know next time.';
