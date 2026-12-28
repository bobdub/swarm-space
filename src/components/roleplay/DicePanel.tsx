import { useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { rollDie } from '@/lib/roleplay/dice';
import { Button } from '@/components/ui/button';
import { totalOf, type LogEntry } from '@/lib/roleplay/log';
import { ARROWS, stepsFor, type Direction } from '@/lib/roleplay/squares';
import { BoostPicker, type Boost } from './BoostPicker';

const RECENT = 8;

/** Laid out like the arrow keys of a keyboard; side by side on a phone or a short screen, where the log needs the height. */
const PAD: Array<{ toward: Direction; Icon: typeof ArrowUp; cell: string }> = [
  { toward: 'up', Icon: ArrowUp, cell: 'col-start-2 row-start-1' },
  { toward: 'left', Icon: ArrowLeft, cell: 'col-start-1 row-start-2 short:order-first max-md:order-first' },
  { toward: 'down', Icon: ArrowDown, cell: 'col-start-2 row-start-2' },
  { toward: 'right', Icon: ArrowRight, cell: 'col-start-3 row-start-2' },
];

interface Props {
  ownLog: LogEntry[];
  /** A game is on and someone is Dragon-Master, so rolls move pieces. */
  moving: boolean;
  /** A 10 is waiting for the Dragon-Master. */
  waiting: boolean;
  /** Set while a roll must wait: whose turn it is, or what everyone waits for. */
  hold: string | null;
  /** This player's roll for the turn order is still to be made. */
  opening: boolean;
  onOpen: (value: number) => void;
  /** What this player may add to a roll: one ability and one item, picked before it. */
  abilities: readonly Boost[];
  items: readonly Boost[];
  /** Ways with no square to step to. */
  blocked: readonly Direction[];
  onRoll: (value: number, toward: Direction, ability: string | null, item: string | null) => void;
}

/** The d20, the arrows that roll it, and this player's recent rolls. The room sees each roll in the log. */
export function DicePanel({ ownLog, moving, waiting, hold, opening, onOpen, abilities, items, blocked, onRoll }: Props) {
  const rolls = useMemo(
    () => ownLog.filter((e): e is Extract<LogEntry, { kind: 'roll' }> => e.kind === 'roll').slice(-RECENT - 1).reverse(),
    [ownLog],
  );
  const [last, ...earlier] = rolls;
  // Counts up so that the same number twice still shows as a new roll.
  const [count, setCount] = useState(0);

  const [ability, setAbility] = useState<string | null>(null);
  const [item, setItem] = useState<string | null>(null);
  // An item may be used up, or lose its boost, after it was picked.
  const usedItem = items.some((b) => b.id === item) ? item : null;
  const roll = (toward: Direction) => {
    onRoll(rollDie(20), toward, ability, usedItem);
    setCount((n) => n + 1);
    // Boosts are picked for one roll at a time.
    setAbility(null);
    setItem(null);
  };

  const total = last ? totalOf(last) : 0;
  const rolled = last && total !== last.value ? `You rolled ${last.value}, ${total} with boosts` : `You rolled ${last?.value}`;
  const result = () => {
    if (waiting) return `${rolled}. Waiting for the Dragon-Master.`;
    if (!last?.toward) return 'Tap an arrow to roll';
    if (!moving) return `${rolled}. Pieces move once a game is on.`;
    if (total > 10) return `${rolled}: moving ${last.toward}${stepsFor(total) > 1 ? `, up to ${stepsFor(total)} squares` : ''}`;
    if (total === 10) return `${rolled}: the Dragon-Master's choice`;
    return `${rolled}: you stay`;
  };
  const mine = moving && !hold && !waiting;

  return (
    <section aria-label="Dice" className="shrink-0 px-3 py-1.5 md:py-3 short:py-1.5">
      <div className="flex items-center justify-center gap-5 short:gap-3">
        <div key={count} className={count ? 'motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:spin-in-90' : ''}>
          <D20 value={last?.value} />
        </div>
        <div role="group" aria-label="Roll and move" className="grid grid-cols-3 gap-1.5 short:flex max-md:flex">
          {PAD.map(({ toward, Icon, cell }) => (
            <button
              key={toward}
              type="button"
              aria-label={`Roll to move ${toward}`}
              disabled={waiting || opening || !!hold || blocked.includes(toward)}
              onClick={() => roll(toward)}
              className={`${cell} grid h-11 w-12 place-items-center rounded-lg border border-border bg-muted/50 hover:border-accent hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35`}
            >
              <Icon className="h-5 w-5" />
            </button>
          ))}
        </div>
      </div>
      {opening ? (
        <Button type="button" className="mt-2 w-full" onClick={() => { onOpen(rollDie(20)); setCount((n) => n + 1); }}>Roll for your turn</Button>
      ) : (
        // One row to swipe along on a phone or a short screen; a row each where there is room.
        <div className="mt-2 flex gap-1.5 overflow-x-auto short:mt-1 md:flex-col md:overflow-visible md:short:flex-row md:short:overflow-x-auto">
          <BoostPicker label="Ability for this roll" boosts={abilities} picked={ability} onPick={setAbility} />
          <BoostPicker label="Item for this roll" boosts={items} picked={usedItem} onPick={setItem} />
        </div>
      )}
      <p role="status" className="mt-1.5 text-center text-xs text-foreground/70 short:mt-1">
        {opening ? 'The highest roll goes first.' : (
          <>
            <span className={hold || mine ? 'max-md:hidden' : undefined}>{result()}</span>
            {hold && <span className="block">{hold}</span>}
            {mine && <span className="block font-medium text-accent">Your turn: pick your boosts, then an arrow</span>}
          </>
        )}
      </p>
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
      className={`h-[5.5rem] w-[5.5rem] short:h-14 short:w-14 max-md:h-14 max-md:w-14 ${value === 20 ? 'text-gold' : 'text-accent'}`}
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
