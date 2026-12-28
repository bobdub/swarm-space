import { cn } from '@/lib/utils';

export interface Boost { id: string; label: string; plus: number }

/** One row of boosts, of which one may be picked for the next roll. */
export function BoostPicker({ label, boosts, picked, onPick }: {
  label: string;
  boosts: readonly Boost[];
  picked: string | null;
  onPick: (id: string | null) => void;
}) {
  if (!boosts.length) return null;
  return (
    <div role="group" aria-label={label} className="flex shrink-0 gap-1.5 md:shrink md:flex-wrap md:justify-center md:short:shrink-0 md:short:flex-nowrap">
      {boosts.map((b) => (
        <button
          key={b.id}
          type="button"
          aria-pressed={picked === b.id}
          onClick={() => onPick(picked === b.id ? null : b.id)}
          className={cn(
            'min-h-9 max-w-44 shrink-0 truncate rounded-full border px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            picked === b.id ? 'border-accent bg-accent/20 font-medium' : 'border-border text-foreground/80 hover:border-accent',
          )}
        >
          <span className="capitalize">{b.label}</span> <span className="tabular-nums">+{b.plus}</span>
        </button>
      ))}
    </div>
  );
}
