/**
 * LocalTimeButton — under the clock in the pub. The clock, like the whole
 * world, keeps Swarm Space time; this tells what that is where you live, now
 * and for the next moments of the Quantum Quiz. A plain DOM button, as the
 * light switch is.
 */
import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { Flourish, FOCUS, PAPER, WAX } from '@/components/pub/quiz/stationery';
import { LAST_ENTRY_MS, quizCloses, quizOpens, quizWeekAt } from '@/lib/pub/quiz/quizTime';
import { localTime, worldTime } from '@/lib/pub/quiz/quizWords';
import { networkNow } from '@/lib/time/networkClock';

export function LocalTimeButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        data-testid="local-time-button"
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        className="pointer-events-auto select-none whitespace-nowrap rounded-full border-2 border-[#c9a24a] bg-[#24150c] px-3 py-1.5 font-serif text-[13px] font-bold text-[#f4c46a]"
      >
        Your local time
      </button>
      {open && <LocalTime onClose={() => setOpen(false)} />}
    </>
  );
}

function LocalTime({ onClose }: { onClose: () => void }) {
  const [now, setNow] = useState(networkNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(networkNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const week = quizWeekAt(now);
  const moments: Array<[string, number]> = [
    ...(now < quizOpens(week) ? [['Entries open', quizOpens(week)] as [string, number]] : []),
    ['Last entries', quizCloses(week) - LAST_ENTRY_MS],
    ["Bob's Kitty is won", quizCloses(week)],
  ];
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/60" />
        <Dialog.Content
          aria-describedby={undefined}
          data-owns-keys=""
          data-testid="local-time"
          onKeyDown={(event) => event.stopPropagation()}
          onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}
          className="fixed left-1/2 top-1/2 z-[100] max-h-[92dvh] w-[min(26rem,calc(100vw-1rem))] -translate-x-1/2 -translate-y-1/2 outline-none"
          style={{ filter: 'drop-shadow(0 14px 24px rgba(0,0,0,.6))' }}
        >
          <div className="max-h-[92dvh] overflow-y-auto px-7 pb-8 pt-7 text-center text-[17px]" style={PAPER}>
            <Dialog.Close className={`absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full hover:bg-[#33200f]/10 ${FOCUS}`} aria-label="Close">
              <X className="h-5 w-5" aria-hidden />
            </Dialog.Close>
            <Dialog.Title className="px-8 text-2xl font-bold normal-case tracking-normal" style={{ color: WAX, fontFamily: 'inherit' }}>Your local time</Dialog.Title>
            <p className="mt-2 text-xl font-bold">{localTime(now)}</p>
            <p className="mt-1 text-[15px] italic">In Swarm Space it is {worldTime(now)}.</p>
            <Flourish />
            <h3 className="text-lg font-bold normal-case tracking-normal" style={{ fontFamily: 'inherit' }}>Quantum Quiz no. {week}</h3>
            <dl className="mt-1 space-y-2">
              {moments.map(([what, at]) => (
                <div key={what}>
                  <dt className="text-[15px] italic">{what}, {worldTime(at)}</dt>
                  <dd className="font-bold">{localTime(at)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
