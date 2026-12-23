/**
 * ShipDayCard — your day aboard: the time by the village sun, the seven tasks,
 * when and where each is done, and how much food there still is. Shown while you are aboard and
 * under way; it folds down to one line.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { toast } from 'sonner';
import { getEarthPoseTime } from '@/lib/brain/earth';
import type { RavenFlight } from '@/lib/raven/ship/flight';
import { SLEEP_S, TASKS, shipClock, shipMealsLeft, taskState, type ShipClock, type ShipDayLog } from '@/lib/raven/ship/shipDay';
import { totalCookedServings } from '@/lib/world/cooking';

const STEP_MIN = 10;
const PARTS = { morning: 'Morning', afternoon: 'Afternoon', night: 'Night' } as const;
/** The hour as a clock shows it, in steps of ten minutes (a game minute is under nine seconds). */
function sayTime(hour: number): string {
  const min = Math.floor((hour * 60) / STEP_MIN) * STEP_MIN;
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}
/** Hours slept, of eight. */
export const saySlept = (slept: number) => `${(Math.floor((slept / SLEEP_S) * 80) / 10).toFixed(1)} of 8 hours`;
const meals = (n: number) => `${n} meal${n === 1 ? '' : 's'}`;

export function ShipDayCard({ raven, day, open, onToggle }: { raven: RavenFlight; day: ShipDayLog; open: boolean; onToggle: () => void }) {
  const [shown, setShown] = useState(false);
  const [bag, setBag] = useState(0);
  const [clock, setClock] = useState<ShipClock>(() => shipClock(getEarthPoseTime()));
  const bowls = useSyncExternalStore(raven.pot.subscribe, raven.pot.bowls);
  const today = useSyncExternalStore(day.subscribe, day.get);

  useEffect(() => {
    const look = () => {
      const since = raven.voyage();
      const on = since !== null && raven.aboard() !== null;
      setShown(on);
      if (!on) return;
      setBag(totalCookedServings());
      const now = getEarthPoseTime();
      const at = shipClock(now);
      setClock((c) => (sayTime(c.hour) === sayTime(at.hour) ? c : at));
      if (day.sync(since, now) === 'day') {
        toast.message(`Day ${day.get()!.day} aboard The Raven`, { id: 'raven-day', description: 'Good morning. The day’s tasks begin again.' });
      }
    };
    look();
    const id = window.setInterval(look, 500);
    return () => window.clearInterval(id);
  }, [raven, day]);

  if (!shown || !today) return null;
  const done = today.done.length;
  const Icon = open ? ChevronUp : ChevronDown;
  return (
    <section
      data-no-look="true"
      data-raven-day=""
      aria-label="Your day aboard The Raven"
      className="rounded-xl border border-[#4a3a26] bg-[#120e0b]/85"
    >
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between px-3">
        <strong className="text-[#e9a94c]">Day {today.day} <span className="font-normal tabular-nums text-[#d2bf9f]">{sayTime(clock.hour)}</span></strong>
        <span className="flex items-center gap-1 tabular-nums">{done} of {TASKS.length}<Icon className="h-4 w-4" /></span>
      </button>
      {open && (
        <div className="max-h-[min(26rem,40dvh)] overflow-y-auto overscroll-contain px-3 pb-3">
          <p className="mb-2 text-xs text-[#d2bf9f]">{PARTS[clock.part]} in the village</p>
          <ul className="space-y-1.5">
            {TASKS.map((t) => {
              const state = taskState(today, t.id, clock.part);
              const did = state === 'done';
              const asleep = t.id === 'sleep' && today.slept > 0;
              return (
                <li key={t.id} className="flex items-start gap-2">
                  <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${did ? 'border-[#5fe08a] text-[#5fe08a]' : state === 'open' ? 'border-[#ffc56a]' : 'border-[#8a7355]/60'}`}>
                    {did && <Check className="h-3 w-3" aria-hidden />}
                  </span>
                  <span className={state === 'open' ? '' : 'text-[#a99a80]'}>
                    {t.label}
                    {did ? <span className="sr-only"> (done)</span> : <span className={`block text-xs ${state === 'open' ? 'text-[#d2bf9f]' : ''}`}>{state === 'missed' ? 'Missed today' : asleep ? `Slept ${saySlept(today.slept)}` : `${t.when}, ${t.where}`}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 border-t border-[#4a3a26] pt-2 text-xs text-[#d2bf9f]">
            Food: {meals(shipMealsLeft(today))} from the ship, {bowls} {bowls === 1 ? 'bowl' : 'bowls'} in the stew pot, {meals(bag)} in your bag
          </p>
        </div>
      )}
    </section>
  );
}
