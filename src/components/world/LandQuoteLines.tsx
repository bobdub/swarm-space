import { quoteLines, type LandQuote } from '@/lib/world/realEstatePricing';

/** What makes up a land price: the plain blocks, then each factor that moved it, biggest first. */
export function QuoteLines({ quote, max = 8, className = '' }: { quote: LandQuote; max?: number; className?: string }) {
  const rows = [{ id: 'base', label: 'Plain land', swarm: quote.base }, ...quoteLines(quote).slice(0, max)];
  return (
    <dl className={`leading-snug text-muted-foreground ${className}`} data-testid="land-quote-lines">
      {rows.map((r) => (
        <div key={r.id} className="flex justify-between gap-2">
          <dt className="truncate">{r.label}</dt>
          <dd className={`shrink-0 tabular-nums ${r.swarm < 0 ? 'text-amber-300' : 'text-foreground/90'}`}>
            {r.id === 'base' ? '' : r.swarm < 0 ? '−' : '+'}{Math.abs(r.swarm).toFixed(2)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
