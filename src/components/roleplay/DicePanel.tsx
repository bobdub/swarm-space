import { useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { rollDie } from '@/lib/roleplay/dice';
import type { LogEntry } from '@/lib/roleplay/log';
import { ARROWS, type Direction } from '@/lib/roleplay/squares';

const RECENT = 8;

/** Laid out like the arrow keys of a keyboard; side by side on a short screen, where the log needs the height. */
const PAD: Array<{ toward: Direction; Icon: typeof ArrowUp; cell: string }> = [
  { toward: 'up', Icon: ArrowUp, cell: 'col-start-2 row-start-1' },
  { toward: 'left', Icon: ArrowLeft, cell: 'col-start-1 row-start-2 short:order-first' },
  { toward: 'down', Icon: ArrowDown, cell: 'col-start-2 row-start-2' },
  { toward: 'right', Icon: ArrowRight, cell: 'col-start-3 row-start-2' },
];

interface Props {
  ownLog: LogEntry[];
  /** A game is on and someone is Dragon-Master, so rolls move pieces. */
  moving: boolean;
  /** A 10 is waiting for the Dragon-Master. */
  waiting: boolean;
  /** Ways with no square to step to. */
  blocked: readonly Direction[];
  onRoll: (value: number, toward: Direction) => void;
}

/** The d20, the arrows that roll it, and this player's recent rolls. The room sees each roll in the log. */
export function DicePanel({ ownLog, moving, waiting, blocked, onRoll }: Props) {
  const rolls = useMemo(
    () => ownLog.filter((e): e is Extract<LogEntry, { kind: 'roll' }> => e.kind === 'roll').slice(-RECENT - 1).reverse(),
    [ownLog],
  );
  const [last, ...earlier] = rolls;
  // Counts up so that the same number twice still shows as a new roll.
  const [count, setCount] = useState(0);

  const outcome = () => {
    if (waiting) return 'You rolled 10. Waiting for the Dragon-Master.';
    if (!last?.toward) return 'Tap an arrow to roll';
    if (!moving) return `You rolled ${last.value}. Pieces move once a game is on.`;
    if (last.value > 10) return `You rolled ${last.value}: moving ${last.toward}`;
    if (last.value === 10) return "You rolled 10: the Dragon-Master's choice";
    return `You rolled ${last.value}: you stay`;
  };

  return (
    <section aria-label="Dice" className="shrink-0 px-3 py-1.5 md:py-3 short:py-1.5">
      <div className="flex items-center justify-center gap-5 short:gap-3">
        <div key={count} className={count ? 'motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:spin-in-90' : ''}>
          <D20 value={last?.value} />
        </div>
        <div role="group" aria-label="Roll and move" className="grid grid-cols-3 gap-1.5 short:flex">
          {PAD.map(({ toward, Icon, cell }) => (
            <button
              key={toward}
              type="button"
              aria-label={`Roll to move ${toward}`}
              disabled={waiting || blocked.includes(toward)}
              onClick={() => { onRoll(rollDie(20), toward); setCount((n) => n + 1); }}
              className={`${cell} grid h-11 w-12 place-items-center rounded-lg border border-border bg-muted/50 hover:border-accent hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35`}
            >
              <Icon className="h-5 w-5" />
            </button>
          ))}
        </div>
      </div>
      <p role="status" className="mt-1.5 text-center text-xs text-foreground/70 short:mt-1">{outcome()}</p>
      {earlier.length > 0 && (
        <p className="hidden truncate text-center text-xs text-foreground/50 md:block md:short:hidden">
          Before: {earlier.map((r) => `${r.value}${r.toward ? ARROWS[r.toward] : ''}`).join(', ')}
        </p>
      )}
    </section>
  );
}

/** A twenty-sided die seen face on: ten of its faces, the number on the nearest. */
const FACES: Array<[points: string, shade: number]> = [
  ['50,3 92,27 50,22', 0.45], ['50,3 50,22 8,27', 0.6],
  ['92,27 78,68 50,22', 0.3], ['8,27 50,22 22,68', 0.4],
  ['92,27 92,73 78,68', 0.18], ['8,27 22,68 8,73', 0.25],
  ['92,73 50,97 78,68', 0.12], ['8,73 22,68 50,97', 0.16],
  ['22,68 78,68 50,97', 0.22], ['50,22 78,68 22,68', 0.75],
];

function D20({ value }: { value?: number }) {
  return (
    <svg
      viewBox="0 0 100 100"
      role="img"
      aria-label={value ? `Die showing ${value}` : 'Twenty-sided die'}
      className={`h-[5.5rem] w-[5.5rem] short:h-14 short:w-14 ${value === 20 ? 'text-gold' : 'text-accent'}`}
    >
      {FACES.map(([points, shade]) => (
        <polygon
          key={points}
          points={points}
          className="fill-current stroke-current"
          style={{ fillOpacity: shade * 0.6 }}
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      ))}
      <text x="50" y="54" textAnchor="middle" dominantBaseline="middle" className="fill-foreground text-[22px] font-bold tabular-nums">
        {value ?? 20}
      </text>
    </svg>
  );
}
