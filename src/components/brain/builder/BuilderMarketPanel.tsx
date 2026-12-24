/**
 * BuilderMarketPanel — the Builder's Market tab: what the land underfoot is
 * worth, land for sale (nearest first), and the player's own land to sell.
 * Project rules: `role="form"` (no native <form>), every button `type="button"`.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badges, Breakdown, CARD, ListingCard, PRIMARY, PayWith, blocksText, metresText, swarmText, useCreditsRate, useLandActions,
} from '@/components/world/LandListingCard';
import type { Vec3 } from '@/lib/brain/earth';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { blockStatus } from '@/lib/world/boundaryMarker';
import { subscribeLandClaims } from '@/lib/world/landClaimsStore';
import { subscribeListings } from '@/lib/world/landListings';
import { worldPointToTangent } from '@/lib/world/landPermissions';
import { tangentToCell } from '@/lib/world/landPlots';
import { titleAt } from '@/lib/world/landSales';
import { appraiseLand, blockDirection, type Block } from '@/lib/world/realEstateAppraisal';
import { listLand, openListings, ownLand, startRealEstateMarket, type LandCurrency } from '@/lib/world/realEstateMarket';
import { arcMetres } from '@/lib/world/structureRules';

/** Distances and prices are read again this often while the tab is open. */
const REFRESH_MS = 5000;
const MAX_SHOWN = 30;

function standingOn(selfId?: string): Block | null {
  const body = selfId ? getBrainPhysics().getBody(selfId) : undefined;
  const t = body ? worldPointToTangent(body.pos as Vec3) : null;
  return t ? tangentToCell(t.tx, t.tz) : null;
}

const nearestM = (from: Block | null, blocks: readonly Block[]) => {
  if (!from) return Infinity;
  const here = blockDirection(from);
  return blocks.reduce((best, b) => Math.min(best, arcMetres(here, blockDirection(b))), Infinity);
};

const STANDING: Record<ReturnType<typeof blockStatus>['status'], string> = {
  free: 'Free to claim with the Boundary Marker',
  own: 'Your land',
  foreign: "Another player's land",
  commons: 'Public land, not for sale',
  water: "Water can't be claimed",
};

const HEADING = 'mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground';

function SellCard({ blocks, here, busy, onSell }: {
  blocks: Block[]; here: Block | null; busy: boolean; onSell: (blocks: Block[], price: number) => void;
}) {
  const under = here && blocks.find((b) => b.cx === here.cx && b.cz === here.cz);
  const [oneOnly, setOneOnly] = useState(false);
  const selling = oneOnly && under ? [under] : blocks;
  const quote = appraiseLand(selling);
  /** What the seller typed; empty means the market price. */
  const [asked, setAsked] = useState('');
  const price = asked.trim() === '' ? quote.price : Number(asked);
  const valid = Number.isFinite(price) && price > 0;
  return (
    <li className={CARD} data-testid="land-own">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold">{blocksText(selling.length)}</span>
        {here && <span className="text-muted-foreground">{metresText(nearestM(here, selling))}</span>}
        <Badges quote={quote} />
      </div>
      {under && blocks.length > 1 && (
        <div className="mt-2 inline-flex overflow-hidden rounded-full border border-border/60 text-[11px]" role="group" aria-label="How much to sell">
          {[false, true].map((one) => (
            <button
              key={String(one)}
              type="button"
              aria-pressed={oneOnly === one}
              onClick={() => { setOneOnly(one); setAsked(''); }}
              className={`px-2.5 py-1 ${oneOnly === one ? 'bg-primary text-primary-foreground' : 'text-foreground/70'}`}
            >
              {one ? 'Only this block' : 'All of it'}
            </button>
          ))}
        </div>
      )}
      <Breakdown quote={quote} />
      <div role="form" aria-label="Sell this land" className="mt-1 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          <span className="sr-only">Price in SWARM</span>
          <input
            type="number"
            inputMode="decimal"
            min={0.01}
            step={0.01}
            value={asked}
            placeholder={String(quote.price)}
            onChange={(e) => setAsked(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            data-testid="land-price"
            className="h-9 w-28 rounded-lg border border-border/60 bg-background/60 px-2 text-base tabular-nums sm:text-[13px]"
          />
          SWARM
        </label>
        <button type="button" disabled={busy || !valid} onClick={() => onSell(selling, price)} data-testid="land-sell" className={PRIMARY}>
          Sell
        </button>
        <span className="text-[11px] text-muted-foreground">Recommended: {swarmText(quote.price)}</span>
      </div>
    </li>
  );
}

export function BuilderMarketPanel({ selfId, className = '' }: { selfId?: string; className?: string }) {
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    startRealEstateMarket(); // the world's own start may still be on its way
    const offClaims = subscribeLandClaims(refresh);
    const offListings = subscribeListings(refresh);
    const t = setInterval(refresh, REFRESH_MS);
    return () => { offClaims(); offListings(); clearInterval(t); };
  }, [refresh]);
  const [currency, setCurrency] = useState<LandCurrency>('SWARM');
  const rate = useCreditsRate();
  const { busy, run, buy, cancel } = useLandActions(rate, refresh);

  const view = useMemo(() => {
    void tick;
    const here = standingOn(selfId);
    const listings = openListings();
    const forSale = new Set(listings.flatMap((l) => l.blocks.map((b) => `${b.cx}:${b.cz}`)));
    const standing = here && selfId ? blockStatus(here.cx, here.cz, selfId).status : null;
    return {
      here,
      standing,
      quote: here && standing !== 'commons' && standing !== 'water' ? appraiseLand([here]) : null,
      listings: listings.map((l) => ({ l, m: nearestM(here, l.blocks) })).sort((a, b) => a.m - b.m).slice(0, MAX_SHOWN),
      own: selfId
        ? ownLand(selfId)
          .map((o) => ({ ...o, blocks: o.blocks.filter((b) => !forSale.has(`${b.cx}:${b.cz}`) && titleAt(b.cx, b.cz)) }))
          .filter((o) => o.blocks.length > 0)
        : [],
    };
  }, [tick, selfId]);

  const { here, standing, quote, listings, own } = view;
  return (
    <div className={`space-y-4 ${className}`} data-testid="builder-market">
      {standing && (
        <section aria-label="Where you stand" className={CARD}>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">Where you stand</span>
            {quote && <Badges quote={quote} />}
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground">{STANDING[standing]}</div>
          {quote && (
            <>
              <div className="mt-1 text-[15px] font-semibold tabular-nums" data-testid="land-here-price">{swarmText(quote.price)}</div>
              <Breakdown quote={quote} />
            </>
          )}
        </section>
      )}

      <section aria-label="Land for sale">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className={`${HEADING} mb-0`}>For sale</h3>
          <PayWith currency={currency} onChange={setCurrency} />
        </div>
        {listings.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">No land is for sale right now.</p>
        ) : (
          <ul className="space-y-2">
            {listings.map(({ l, m }) => (
              <ListingCard
                key={l.id}
                listing={l}
                distance={m}
                currency={currency}
                rate={rate}
                mine={l.sellerId === selfId}
                busy={busy}
                onBuy={() => void buy(l, currency)}
                onCancel={() => void cancel(l)}
              />
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Your land">
        <h3 className={HEADING}>Your land</h3>
        {own.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">
            {listings.some(({ l }) => l.sellerId === selfId) ? 'All your land is for sale.' : 'You own no land yet. Claim some with the Boundary Marker, or buy some here.'}
          </p>
        ) : (
          <ul className="space-y-2">
            {own.map((o) => (
              <SellCard
                key={o.key}
                blocks={o.blocks}
                here={here}
                busy={busy}
                onSell={(blocks, price) => void run(
                  () => listLand(blocks, price), `${blocksText(blocks.length)} for sale at ${swarmText(price)}.`, 'Could not list this land.',
                )}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
