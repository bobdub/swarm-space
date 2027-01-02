/** Choosing what the next quiz asks most about, for a fee that goes into its kitty. */
import { useState } from 'react';
import type { User } from '@/types';
import { KITTY, QUIZ_SUBJECTS, TOPIC_FEE, type QuizSubject } from '@/lib/pub/quiz/quizLedger';
import { chooseTopic, topicProblem } from '@/lib/pub/quiz/quizPlay';
import { quizCloses, quizOpens, quizWeekAt } from '@/lib/pub/quiz/quizTime';
import { SUBJECT_NAMES, swarm, worldTime } from '@/lib/pub/quiz/quizWords';
import type { QuizBook } from '@/lib/pub/quiz/useQuiz';
import { FOCUS, Note, WaxButton } from './stationery';

export function QuizTopic({ book, user }: { book: QuizBook; user: User | null }) {
  const next = quizWeekAt(book.now) + 1;
  const night = book.nights.get(next);
  const [pick, setPick] = useState<QuizSubject | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (night?.topic) {
    return (
      <div className="py-4 text-center text-[17px]">
        <p>Quiz no. {next}, won at {worldTime(quizCloses(next))}, asks most about</p>
        <p className="my-2 text-3xl font-bold">{SUBJECT_NAMES[night.topic]}</p>
        <p className="italic">Chosen by {book.names[night.topicBy ?? ''] ?? 'a guest of the house'}, with {swarm(TOPIC_FEE)} in {KITTY}.</p>
      </div>
    );
  }
  const problem = book.now < quizOpens(next - 1) ? `You can choose once the first quiz opens, at ${worldTime(quizOpens(1))}.` : topicProblem(user);
  const choose = async () => {
    if (!pick) return;
    setBusy(true);
    setNote(null);
    try { await chooseTopic(pick); } catch (error) { setNote(error instanceof Error ? error.message : 'That did not work. Try again.'); } finally { setBusy(false); }
  };
  return (
    <div className="text-[17px]">
      <p className="text-center">Choose what quiz no. {next} asks most about. The first to put {swarm(TOPIC_FEE)} in its kitty decides, and it gets 8 of the 20 questions.</p>
      <div role="radiogroup" aria-label="Topic" className="mt-4 grid grid-cols-2 gap-x-4">
        {QUIZ_SUBJECTS.map((s) => (
          <label key={s} className={`flex min-h-11 cursor-pointer items-center gap-2 border-b border-dashed border-[#33200f]/40 px-1 hover:bg-[#33200f]/10 ${pick === s ? 'font-bold' : ''}`}>
            <input type="radio" name="quiz-topic" value={s} checked={pick === s} onChange={() => setPick(s)} className={`h-4 w-4 shrink-0 accent-[#8e1f1a] ${FOCUS}`} />
            {SUBJECT_NAMES[s]}
          </label>
        ))}
      </div>
      <div className="mt-5 text-center">
        <WaxButton disabled={!pick || busy || !!problem} onClick={() => void choose()}>{busy ? 'Writing it down…' : `Choose it for ${swarm(TOPIC_FEE)}`}</WaxButton>
      </div>
      {(note ?? problem) && <Note>{note ?? problem}</Note>}
    </div>
  );
}
