/** The record: everybody's scores and winnings, and what Bob's Kitty has earned since the first quiz. */
import { KITTY, kittyOf, kittyTotals, prizesOf, quizRecord, scoreOf } from '@/lib/pub/quiz/quizLedger';
import { quizCloses, quizWeekAt } from '@/lib/pub/quiz/quizTime';
import { SUBJECT_NAMES, swarm } from '@/lib/pub/quiz/quizWords';
import type { QuizBook } from '@/lib/pub/quiz/useQuiz';
import { Flourish, WAX } from './stationery';

const H = ({ children }: { children: string }) => <h3 className="mb-1 mt-5 text-center text-xl font-bold normal-case tracking-normal" style={{ fontFamily: 'inherit' }}>{children}</h3>;
const ROW = 'border-b border-dashed border-[#33200f]/40';
const NUM = 'py-1.5 pl-2 text-right tabular-nums';

export function QuizRecord({ book, me }: { book: QuizBook; me?: string }) {
  const { nights, names, now } = book;
  const week = quizWeekAt(now);
  const { raised, given } = kittyTotals(nights);
  const tonight = [...(nights.get(week)?.entrants.values() ?? [])].sort((a, b) => scoreOf(b.marks) - scoreOf(a.marks));
  const record = quizRecord(nights, now);
  let sum = 0;
  const past = [...nights.values()].filter((n) => now >= quizCloses(n.week)).sort((a, b) => a.week - b.week)
    .map((n) => ({ ...n, ...prizesOf(n), total: (sum += kittyOf(n)) })).reverse();
  const nameOf = (key: string) => `${names[key] ?? '…'}${key === me ? ' (you)' : ''}`;
  return (
    <div className="text-base">
      <dl className="grid grid-cols-2 rounded-md border-2 border-[#33200f]/50 py-2 text-center">
        <div><dt className="text-sm italic">{KITTY}, all time</dt><dd className="text-2xl font-bold" style={{ color: WAX }}>{swarm(raised)}</dd></div>
        <div><dt className="text-sm italic">Given to the swarm</dt><dd className="text-2xl font-bold" style={{ color: WAX }}>{swarm(given)}</dd></div>
      </dl>

      <H>The record</H>
      {record.length === 0 ? <p className="text-center italic">A clean page. Yours could be the first name on it.</p> : (
        <table className="w-full">
          <thead><tr className="text-sm italic"><th className="text-left font-normal">Name</th><th className={`${NUM} font-normal`}>Best</th><th className={`${NUM} font-normal`}>Last</th><th className={`${NUM} font-normal`}>Wins</th><th className={`${NUM} font-normal`}>SWARM won</th></tr></thead>
          <tbody>
            {record.map((l) => (
              <tr key={l.key} className={`${ROW} ${l.key === me ? 'font-bold' : ''}`}>
                <td className="max-w-0 truncate py-1.5" style={{ width: '45%' }}>{nameOf(l.key)}</td>
                <td className={NUM}>{l.best}</td><td className={NUM}>{l.last}</td><td className={NUM}>{l.wins}</td><td className={NUM}>{l.winnings.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <H>{`In quiz no. ${week}`}</H>
      {tonight.length === 0 ? <p className="text-center italic">Nobody yet. The first coin makes the loudest clink.</p> : (
        <ul>{tonight.map((e) => (
          <li key={e.key} className={`flex justify-between gap-3 py-1.5 ${ROW} ${e.key === me ? 'font-bold' : ''}`}>
            <span className="min-w-0 truncate">{nameOf(e.key)}</span><span className="shrink-0">{e.marks === null ? 'still writing' : `${scoreOf(e.marks)} right`}</span>
          </li>
        ))}</ul>
      )}

      {past.length > 0 && (
        <>
          <Flourish />
          <H>{`${KITTY}, quiz by quiz`}</H>
          <ul>{past.map((n) => (
            <li key={n.week} className={`py-1.5 ${ROW}`}>
              <span className="flex justify-between gap-3"><strong>No. {n.week}: {swarm(kittyOf(n))}</strong><span className="shrink-0">{swarm(n.total)} so far</span></span>
              <span className="text-[15px] italic">
                {n.winners.length ? `${n.winners.map((w) => nameOf(w.key)).join(' and ')}, with ${n.best} right` : 'All of it went to the swarm'}{n.topic ? `. Topic: ${SUBJECT_NAMES[n.topic]}` : ''}
              </span>
            </li>
          ))}</ul>
        </>
      )}
    </div>
  );
}
