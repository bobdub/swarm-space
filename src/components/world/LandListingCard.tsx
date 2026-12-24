/**
 * One piece of land for sale, as the Market tab and the For Sale signs in the
 * world both show it: price, market price, what makes it up, and Buy.
 */
import { useCallback, useEffect, useState } from 'react';
import { Building2, ChevronDown, Shovel } from 'lucide-react';
import { toast } from 'sonner';
import { QuoteLines } from '@/components/world/LandQuoteLines';
import { landWorldName, landWorldOfBlock } from '@/lib/world/landGrid';
import type { LandListing } from '@/lib/world/landListings';
import { useLandOwnerName } from '@/lib/world/landOwnerName';
import { appraiseLand } from '@/lib/world/realEstateAppraisal';
import { buyListing, cancelListing, creditsPerSwarm, inCredits, type LandCurrency } from '@/lib/world/realEstateMarket';
import { tierLabel, type LandQuote } from '@/lib/world/realEstatePricing';

export const blocksText = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'block' : 'blocks'}`;
export const metresText = (m: number) => (m < 10 ? 'here' : m < 1000 ? `${Math.round(m / 10) * 10} m away` : `${(m / 1000).toFixed(1)} km away`);
/** How far away land is, or which world it is on when that is another. */
export const whereText = (m: number, blocks: readonly { cx: number }[]) =>
  (Number.isFinite(m) ? metresText(m) : `on ${landWorldName(landWorldOfBlock(blocks[0].cx))}`);
export const swarmText = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} SWARM`;

export const CARD = 'rounded-xl border border-border/50 bg-muted/25 p-3 text-[12px]';
export const PRIMARY = 'min-h-9 rounded-lg bg-primary px-3 py-1.5 text-[12px] font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50';
export const SECONDARY = 'min-h-9 rounded-lg border border-border/60 px-3 py-1.5 text-[12px] hover:bg-muted/50 disabled:opacity-50';

export function Badges({ quote }: { quote: LandQuote }) {
  return (
    <>
      <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary" data-testid="land-tier">
        <Building2 className="h-3 w-3" aria-hidden="true" /> {tierLabel(quote.tier)}
      </span>
      {quote.dirtToFill > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-medium text-amber-300" data-testid="land-holes">
          <Shovel className="h-3 w-3" aria-hidden="true" /> Fill with {quote.dirtToFill} Dirt
        </span>
      )}
    </>
  );
}

/** A price's make-up, folded away until asked for. */
export function Breakdown({ quote }: { quote: LandQuote }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 py-1 text-[11px] text-muted-foreground hover:text-foreground"
      >
        How the price is made <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && <QuoteLines quote={quote} className="max-w-[260px] text-[11px]" />}
    </div>
  );
}

/** Credits for one SWARM, kept fresh; null until it is known. */
export function useCreditsRate(): number | null {
  const [rate, setRate] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const look = () => { void creditsPerSwarm().then((r) => { if (live) setRate(r); }); };
    look();
    const t = setInterval(look, 30_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return rate;
}

/** Runs one market action at a time and says how it went. */
export function useLandActions(rate: number | null, after?: () => void) {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (act: () => Promise<unknown>, done: string, failed: string): Promise<boolean> => {
    setBusy(true);
    try {
      await act();
      toast.success(done);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : failed);
      return false;
    } finally {
      setBusy(false);
      after?.();
    }
  }, [after]);
  const buy = (l: LandListing, currency: LandCurrency) => run(
    () => buyListing(l, currency, rate ? inCredits(l.priceSwarm, rate) : undefined),
    `${blocksText(l.blocks.length)} bought. The land is yours.`, 'Could not buy this land.',
  );
  const cancel = (l: LandListing) => run(() => cancelListing(l), 'Your land is no longer for sale.', 'Could not take this down.');
  return { busy, run, buy, cancel };
}

export function PayWith({ currency, onChange }: { currency: LandCurrency; onChange: (c: LandCurrency) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-full border border-border/60 text-[11px]" role="group" aria-label="Pay with">
      {(['SWARM', 'CREDITS'] as const).map((c) => (
        <button
          key={c}
          type="button"
          aria-pressed={currency === c}
          onClick={() => onChange(c)}
          data-testid={`land-pay-${c.toLowerCase()}`}
          className={`px-3 py-1 ${currency === c ? 'bg-primary text-primary-foreground' : 'text-foreground/70'}`}
        >
          {c === 'SWARM' ? 'SWARM' : 'Credits'}
        </button>
      ))}
    </div>
  );
}

export function ListingCard({ listing, distance, currency, rate, mine, busy, onBuy, onCancel, as: Tag = 'li' }: {
  listing: LandListing;
  /** Metres away, Infinity on another world; left out when the land is right here. */
  distance?: number; currency: LandCurrency; rate: number | null; mine: boolean; busy: boolean;
  onBuy: () => void; onCancel: () => void; as?: 'li' | 'div';
}) {
  const seller = useLandOwnerName(listing.sellerId);
  const quote = appraiseLand(listing.blocks);
  const against = Math.round((listing.priceSwarm / quote.price - 1) * 100);
  const price = currency === 'SWARM' ? swarmText(listing.priceSwarm)
    : rate ? `${inCredits(listing.priceSwarm, rate).toLocaleString()} Credits` : '…';
  return (
    <Tag className={CARD} data-testid="land-listing">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold">{blocksText(listing.blocks.length)}</span>
        {distance !== undefined && <span className="text-muted-foreground">{whereText(distance, listing.blocks)}</span>}
        <Badges quote={quote} />
      </div>
      <div className="mt-1 text-[11px] text-muted-foreground">
        {mine ? 'Your listing' : `Sold by ${seller ?? 'a player'}`} · Market price {swarmText(quote.price)}
        {against !== 0 && (
          <span className={against > 0 ? 'text-amber-300' : 'text-emerald-400'}> · {Math.abs(against)}% {against > 0 ? 'above' : 'below'}</span>
        )}
      </div>
      <Breakdown quote={quote} />
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {mine ? (
          <>
            <span className="font-semibold tabular-nums">{swarmText(listing.priceSwarm)}</span>
            <button type="button" disabled={busy} onClick={onCancel} data-testid="land-cancel" className={SECONDARY}>Stop selling</button>
          </>
        ) : (
          <button type="button" disabled={busy || (currency === 'CREDITS' && !rate)} onClick={onBuy} data-testid="land-buy" className={PRIMARY}>
            Buy · {price}
          </button>
        )}
      </div>
    </Tag>
  );
}
