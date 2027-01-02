/**
 * QuizOverlay — the quiz sheet, picked up from the bar: the tavern's own
 * paper, with the quiz itself, the choice of the next topic, and the record.
 */
import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import sign from '@/assets/bar/green-cat-red-dragon-sign.webp';
import { useAuth } from '@/hooks/useAuth';
import { KITTY, kittyOf, SWARM_SHARE } from '@/lib/pub/quiz/quizLedger';
import { quizCloses, quizWeekAt } from '@/lib/pub/quiz/quizTime';
import { swarm, worldTime } from '@/lib/pub/quiz/quizWords';
import { useQuiz } from '@/lib/pub/quiz/useQuiz';
import { QuizRecord } from './QuizRecord';
import { QuizSheet } from './QuizSheet';
import { QuizTopic } from './QuizTopic';
import { Flourish, FOCUS, PAPER, WAX } from './stationery';

const PAGES = { sheet: 'The quiz', topic: 'Next topic', record: 'The record' } as const;
type Page = keyof typeof PAGES;

export default function QuizOverlay({ onClose }: { onClose: () => void }) {
  const [page, setPage] = useState<Page>('sheet');
  const { user } = useAuth();
  const book = useQuiz();
  const week = quizWeekAt(book.now);
  const night = book.nights.get(week);
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/70" />
        <Dialog.Content
          aria-describedby={undefined}
          // Keys meant for the sheet must not walk your avatar about behind it.
          data-owns-keys=""
          onKeyDown={(event) => event.stopPropagation()}
          onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}
          // A stray touch beside the paper must not cost you the question you are on.
          onInteractOutside={(event) => event.preventDefault()}
          data-testid="quiz-sheet"
          className="fixed inset-x-2 inset-y-3 z-[100] mx-auto flex max-w-xl flex-col outline-none sm:inset-y-8"
          style={{ filter: 'drop-shadow(0 14px 24px rgba(0,0,0,.6))' }}
        >
          <div className="flex min-h-0 flex-1 flex-col" style={PAPER}>
            <Dialog.Close className={`absolute right-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full hover:bg-[#33200f]/10 ${FOCUS}`} aria-label="Put the quiz back on the bar">
              <X className="h-5 w-5" aria-hidden />
            </Dialog.Close>
            <div data-scrolls className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-8 pt-5 sm:px-10">
              <header className="text-center">
                <img src={sign} alt="The Green Cat & Red Dragon" className="mx-auto h-20 w-auto sm:h-24" />
                <Dialog.Title className="mt-1 text-[2rem] font-bold normal-case leading-tight tracking-normal" style={{ color: WAX, fontFamily: 'inherit' }}>Quantum Quiz</Dialog.Title>
                <p className="text-[15px] italic">No. {week}, won at {worldTime(quizCloses(week))}</p>
                <p className="mt-1 text-lg">In {KITTY}: <strong>{swarm(night ? kittyOf(night) : 0)}</strong></p>
              </header>
              <div role="tablist" aria-label="Pages" className="mt-3 flex justify-center gap-1 text-[15px]">
                {(Object.keys(PAGES) as Page[]).map((p) => (
                  <button
                    key={p} type="button" role="tab" id={`quiz-tab-${p}`} aria-selected={p === page} aria-controls="quiz-page"
                    onClick={() => setPage(p)}
                    className={`min-h-11 flex-1 border-b-2 px-1 ${FOCUS} ${p === page ? 'border-[#8e1f1a] font-bold' : 'border-[#33200f]/25'}`}
                  >
                    {PAGES[p]}
                  </button>
                ))}
              </div>
              <div role="tabpanel" id="quiz-page" aria-labelledby={`quiz-tab-${page}`} className="pt-4">
                {!book.ready ? <p className="py-8 text-center italic">Unrolling the paper…</p>
                  : page === 'sheet' ? <QuizSheet book={book} user={user} />
                    : page === 'topic' ? <QuizTopic book={book} user={user} />
                      : <QuizRecord book={book} me={user?.id} />}
              </div>
              <Flourish />
              <p className="text-center text-sm italic opacity-80">{SWARM_SHARE * 100}% of every kitty goes to the swarm. Times are Swarm Space time, as on the pub clock; the button under it tells you yours.</p>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
