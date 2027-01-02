/** The quiz itself: paying in, twenty questions against the clock, and handing in. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@/types';
import { networkNow } from '@/lib/time/networkClock';
import { drawPaper, practicePaper, questionFor } from '@/lib/pub/quiz/quizDraw';
import { KITTY, QUIZ_FEE, QUIZ_LENGTH, scoreOf } from '@/lib/pub/quiz/quizLedger';
import { ANSWER_MS, answer, askNext, enterQuiz, handIn, PRACTICE, quizEntryProblem, readProgress, startPractice, type QuizProgress } from '@/lib/pub/quiz/quizPlay';
import { LAST_ENTRY_MS, quizCloses, quizOpens, quizWeekAt } from '@/lib/pub/quiz/quizTime';
import { cheer, SUBJECT_NAMES, swarm, verdict, worldTime } from '@/lib/pub/quiz/quizWords';
import type { QuizBook } from '@/lib/pub/quiz/useQuiz';
import { FOCUS, Note, WAX, WaxButton } from './stationery';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'That did not work. Try again.');

export function QuizSheet({ book, user }: { book: QuizBook; user: User | null }) {
  const week = quizWeekAt(book.now);
  const mine = user ? book.nights.get(week)?.entrants.get(user.id) : undefined;
  const topic = book.nights.get(week)?.topic;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const me = user?.id ?? 'visitor';
  /** Counts the practice rounds started here; 0 is none. */
  const [practice, setPractice] = useState(0);
  const practise = () => {
    startPractice(me, practicePaper(drawPaper(me, week, (w) => book.nights.get(w)?.topic)));
    setPractice((n) => n + 1);
  };

  if (practice) return <Round key={`practice:${practice}`} book={book} week={PRACTICE} userId={me} marks={null} onPractise={practise} onLeave={() => setPractice(0)} />;
  if (user && mine) return <Round key={`${week}:${user.id}`} book={book} week={week} userId={user.id} marks={mine.marks} onPractise={practise} />;

  const opens = quizOpens(week);
  const notYet = book.now < opens;
  const problem = quizEntryProblem(user);
  const enter = async () => {
    setBusy(true);
    setNote(null);
    try { await enterQuiz(); } catch (error) { setNote(messageOf(error)); } finally { setBusy(false); }
  };
  return (
    <div className="text-[17px] leading-relaxed">
      <p className="text-center text-xl italic">Bring your curiosity. Somebody takes the kitty home!</p>
      <ul className="mx-auto mt-3 max-w-md list-disc space-y-1 pl-5">
        <li>{QUIZ_LENGTH} questions, {ANSWER_MS / 1000} seconds each, at any time until {worldTime(quizCloses(week) - LAST_ENTRY_MS)}.</li>
        <li>Entry is {swarm(QUIZ_FEE)}, and every coin goes into {KITTY}. The villagers play too.</li>
        <li>The best score wins it. Equal scores share it.</li>
        {topic && <li>This quiz asks most about <strong>{SUBJECT_NAMES[topic]}</strong>.</li>}
      </ul>
      <div className="mt-5 text-center">
        {notYet
          ? <><p className="mb-3">You can enter from <strong>{worldTime(opens)}</strong>. Until then, warm up!</p><WaxButton onClick={practise}>Start a practice round</WaxButton></>
          : <WaxButton disabled={busy || !!problem} onClick={() => void enter()}>{busy ? 'Dropping it in…' : `Enter for ${swarm(QUIZ_FEE)}`}</WaxButton>}
      </div>
      {!notYet && (note ?? problem) && <Note>{note ?? problem}</Note>}
      {!notYet && <Practise onClick={practise} />}
      <p className="mt-2 text-center text-[15px] italic">Practice is free. It wins nothing and isn't written down.</p>
    </div>
  );
}

const Practise = ({ onClick, children = 'Start a practice round' }: { onClick: () => void; children?: string }) => (
  <p className="mt-3 text-center"><button type="button" onClick={onClick} className={`min-h-11 px-3 text-[17px] font-bold underline underline-offset-4 ${FOCUS}`}>{children}</button></p>
);

interface RoundProps { book: QuizBook; week: number; userId: string; marks: string | null; onPractise: () => void; /** Out of a practice round, back to the sheet. */ onLeave?: () => void }

function Round({ book, week, userId, marks, onPractise, onLeave }: RoundProps) {
  const practice = week === PRACTICE;
  const [progress, setProgress] = useState<QuizProgress>(() => readProgress(week, userId));
  const [now, setNow] = useState(networkNow);
  const [note, setNote] = useState<string | null>(null);
  const handing = useRef(false);
  const fresh = useMemo(() => (week === PRACTICE ? [] : drawPaper(userId, week, (w) => book.nights.get(w)?.topic)), [userId, week, book.nights]);
  const paper = progress.paper ?? fresh;
  const done = progress.marks.length >= QUIZ_LENGTH;
  const open = progress.askedAt !== null;

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      setNow(networkNow());
      setProgress((p) => { const kept = readProgress(week, userId); return kept.marks === p.marks && kept.askedAt === p.askedAt ? p : kept; });
    }, 250);
    return () => window.clearInterval(timer);
  }, [open, week, userId]);

  const give = useCallback(async () => {
    if (handing.current) return;
    handing.current = true;
    setNote(null);
    try { await handIn(week); } catch (error) { setNote(messageOf(error)); } finally { handing.current = false; }
  }, [week]);
  useEffect(() => { if (done && marks === null && !practice) void give(); }, [done, marks, give, practice]);

  if (marks !== null || done) {
    const score = scoreOf(marks ?? progress.marks);
    return (
      <div className="py-3 text-center">
        <p className="text-lg italic">Your score</p>
        <p className="text-6xl font-bold" style={{ color: WAX }}>{score}<span className="text-3xl"> / {QUIZ_LENGTH}</span></p>
        <p className="mt-2 text-lg">{verdict(score)}</p>
        {practice ? <><WaxButton className="mt-5" onClick={onPractise}>Another practice round</WaxButton><Practise onClick={onLeave!}>Back to the quiz</Practise></> : <><p className="mt-2 text-[15px]" role="status">{marks !== null
          ? `Handed in. ${KITTY} is shared out at ${worldTime(quizCloses(week))}, and your name goes on the record.`
          : note ? '' : 'Handing your sheet to the quizmaster…'}</p>
        {note && marks === null && <><Note>{note}</Note><WaxButton className="mt-3" onClick={() => void give()}>Hand it in</WaxButton></>}
        {marks !== null && <Practise onClick={onPractise} />}</>}
      </div>
    );
  }

  const ask = () => { setNow(networkNow()); setProgress(askNext(week, userId, paper)); };
  const n = progress.marks.length;
  const asked = n > 0 && !open ? { q: questionFor(paper[n - 1], userId, week), mark: progress.marks[n - 1] } : null;

  if (!open) {
    return (
      <div className="text-center text-[17px]">
        {asked ? (
          <div role="status">
            <p className="text-2xl font-bold" style={{ color: asked.mark === '0' ? '#2b6636' : WAX }}>{asked.mark === '0' ? '✓ ' : ''}{cheer(asked.mark === '0', n)}</p>
            <p className="mt-2">{asked.q.question}</p>
            <p className="mt-1 text-xl"><strong>{asked.q.answers[0]}</strong></p>
            <p className="mt-3 italic">{scoreOf(progress.marks)} right out of {n}</p>
          </div>
        ) : (
          <>
            <p className="text-xl font-bold">You are in. Good luck!</p>
            <p className="mt-2">Each question has its own {ANSWER_MS / 1000} seconds, which start when you turn it over and don't stop if you put the sheet down. Rest as long as you like between two of them.</p>
          </>
        )}
        <WaxButton className="mt-5" autoFocus onClick={ask}>{n === 0 ? 'Turn over the first question' : 'Next question'}</WaxButton>
      </div>
    );
  }

  const q = questionFor(paper[n], userId, week);
  const left = Math.max(0, ANSWER_MS - (now - progress.askedAt!));
  return (
    <div>
      <div className="flex items-baseline justify-between text-[15px] italic">
        <span>{practice ? 'Practice, question' : 'Question'} {n + 1} of {QUIZ_LENGTH}, {SUBJECT_NAMES[q.subject]}</span>
        <span role="timer" className="text-lg font-bold not-italic tabular-nums" style={left < 6000 ? { color: WAX } : undefined}>{Math.ceil(left / 1000)} s</span>
      </div>
      <div aria-hidden className="mt-1 h-1.5 rounded-full bg-[#33200f]/15"><div className="h-full rounded-full" style={{ width: `${(left / ANSWER_MS) * 100}%`, background: WAX }} /></div>
      <h3 className="mt-4 text-xl font-bold normal-case leading-snug tracking-normal" style={{ fontFamily: 'inherit' }} aria-live="polite">{q.question}</h3>
      <div className="mt-4 space-y-2">
        {q.order.map((choice, i) => (
          <button
            key={`${n}:${choice}`} type="button"
            onClick={() => setProgress(answer(week, userId, choice))}
            className={`flex min-h-12 w-full items-baseline gap-3 border-b border-dashed border-[#33200f]/50 px-2 py-2.5 text-left text-lg hover:bg-[#33200f]/10 active:bg-[#33200f]/20 ${FOCUS}`}
          >
            <span className="font-bold italic" style={{ color: WAX }}>{'abcd'[i]}.</span><span>{q.answers[choice]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
