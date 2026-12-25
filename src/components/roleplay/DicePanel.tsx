import { useMemo, useState } from 'react';
import { DICE, rollDie, type Die } from '@/lib/roleplay/dice';
import type { LogEntry } from '@/lib/roleplay/roleplayTable';

const RECENT = 8;

/** Six dice, the latest result, and this player's recent rolls. The room sees each roll in the log. */
export function DicePanel({ ownLog, onRoll }: { ownLog: LogEntry[]; onRoll: (sides: Die, value: number) => void }) {
  const rolls = useMemo(
    () => ownLog.filter((e): e is Extract<LogEntry, { kind: 'roll' }> => e.kind === 'roll').slice(-RECENT - 1).reverse(),
    [ownLog],
  );
  const [last, ...earlier] = rolls;
  // Counts up so that the same number twice still shows as a new roll.
  const [count, setCount] = useState(0);

  return (
    <section aria-label="Dice" className="p-3 pt-1.5 md:pt-3">
      <div role="status" className="flex h-12 items-center justify-center gap-3">
        {last ? (
          <>
            <span
              key={count}
              className={`text-4xl font-semibold tabular-nums ${count ? 'motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:spin-in-12' : ''} ${last.value === last.sides ? 'text-gold' : ''}`}
            >
              {last.value}
            </span>
            <span className="text-foreground/60">on d{last.sides}</span>
          </>
        ) : <span className="text-foreground/60">Pick a die to roll</span>}
      </div>
      <div className="grid grid-cols-6 gap-1.5">
        {DICE.map((sides) => (
          <button
            key={sides}
            type="button"
            aria-label={`Roll d${sides}`}
            onClick={() => { onRoll(sides, rollDie(sides)); setCount((n) => n + 1); }}
            className="h-11 rounded-lg border border-border bg-muted/50 text-sm font-medium hover:border-accent hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            d{sides}
          </button>
        ))}
      </div>
      {earlier.length > 0 && (
        <p className="mt-2 truncate text-xs text-foreground/60">
          Before: {earlier.map((r) => `${r.value} (d${r.sides})`).join(', ')}
        </p>
      )}
    </section>
  );
}
