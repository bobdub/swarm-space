/** Reserving the lounge screen: whose it is, and paying for a quarter of an hour or more of your own. */
import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import type { VaultCurrency, VaultPrice } from '@/lib/blockchain/vaultSale';
import { getCurrentUser } from '@/lib/auth';
import { reservePubScreen } from '@/lib/pub/pubScreenStore';
import { clockTime, QUARTER_PACKS, reservationPrice, reserveProblem, useScreenHolder, waitingSlot } from '@/lib/pub/screenReservations';
import { canUseMemberFeatures, guestSignupHref } from '@/lib/preview/guestAccess';

const PRICE_MS = 60_000;
const PAY = 'flex-1 rounded-lg bg-amber-400 px-3 py-2 text-sm font-semibold text-black hover:bg-amber-300 disabled:opacity-50';

export function ScreenReserve({ username }: { username: string }) {
  const holder = useScreenHolder();
  const me = getCurrentUser();
  const mine = !!holder && holder.ownerId === me?.id;
  const waiting = mine ? null : waitingSlot(me?.id);
  const [quarters, setQuarters] = useState<number>(QUARTER_PACKS[0]);
  const [price, setPrice] = useState<{ quarters: number; is: VaultPrice } | null>(null);
  const [paying, setPaying] = useState<VaultCurrency | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const open = canUseMemberFeatures(me) && (!holder || mine);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const ask = () => void reservationPrice(quarters).then((is) => { if (live) setPrice({ quarters, is }); }, () => { if (live) setRefused('The price could not be read. Try again in a moment.'); });
    ask();
    // The price in Credits follows the Market.
    const timer = window.setInterval(ask, PRICE_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [open, quarters]);

  const shown = price?.quarters === quarters ? price.is : null;
  const pay = async (currency: VaultCurrency) => {
    if (!shown) return;
    setPaying(currency);
    setRefused(null);
    try { await reservePubScreen(quarters, currency, shown, username); } catch (error) { setRefused(error instanceof Error ? error.message : 'The payment was not made.'); } finally { setPaying(null); }
  };
  const tooLong = open ? reserveProblem(quarters) : null;
  const said = refused ?? tooLong;

  return (
    <section aria-label="Reserve the screen" className="flex flex-col gap-2 border-t border-foreground/15 pt-3">
      {holder && (
        <p role="status" className="flex items-center gap-1.5 text-sm font-semibold text-amber-200">
          <Lock className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{mine ? `The screen is yours until ${clockTime(holder.until)}` : `Reserved by ${holder.name} until ${clockTime(holder.until)}`}</span>
        </p>
      )}
      {waiting && <p className="text-xs">Somebody paid a moment before you. Your time is {clockTime(waiting.from)} to {clockTime(waiting.until)}.</p>}
      {open && (
        <>
          <p className="text-xs font-semibold">{mine ? 'Add more time' : 'Reserve the screen, so only you can change it'}</p>
          <div className="flex gap-1.5">
            {QUARTER_PACKS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={n === quarters}
                disabled={!!paying}
                onClick={() => { setQuarters(n); setRefused(null); }}
                className={`flex-1 rounded-lg border px-1 py-2 text-xs ${n === quarters ? 'border-amber-400 bg-amber-400/20 font-semibold' : 'border-foreground/25 hover:bg-foreground/10'}`}
              >
                {n * 15} min
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={!shown || !!paying || !!tooLong} onClick={() => void pay('SWARM')} className={PAY}>{paying === 'SWARM' ? 'Paying…' : `${shown ? shown.swarm.toLocaleString() : '…'} SWARM`}</button>
            <button type="button" disabled={!shown || !!paying || !!tooLong} onClick={() => void pay('CREDITS')} className={PAY}>{paying === 'CREDITS' ? 'Paying…' : `${shown ? shown.credits.toLocaleString() : '…'} Credits`}</button>
          </div>
          <p className="text-xs text-muted-foreground">What you pay goes into the Market Vault and can't be turned back.</p>
        </>
      )}
      {!holder && !open && <p className="text-xs"><a className="text-amber-200 underline underline-offset-4" href={guestSignupHref('/brain')}>Sign up or sign in</a> to reserve the screen.</p>}
      {said && <p role="alert" className="text-xs text-rose-300">{said}</p>}
    </section>
  );
}
