/**
 * ShipDayCard — your day aboard: the five tasks, where each is done, and how
 * much food the ship and your bag still hold. Shown while you are aboard and
 * under way; it folds down to one line, and starts that way on a small screen.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { toast } from 'sonner';
import { getEarthPoseTime } from '@/lib/brain/earth';
import type { RavenFlight } from '@/lib/raven/ship/flight';
import { TASKS, shipMealsLeft, type ShipDayLog } from '@/lib/raven/ship/shipDay';
import { totalCookedServings } from '@/lib/world/cooking';

const meals = (n: number) => `${n} meal${n === 1 ? '' : 's'}`;

export function ShipDayCard({ raven, day, mobile }: { raven: RavenFlight; day: ShipDayLog; mobile: boolean }) {
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState(() => !mobile && window.innerHeight > 720);
  const [bag, setBag] = useState(0);
  const today = useSyncExternalStore(day.subscribe, day.get);

  useEffect(() => {
    const look = () => {
      const since = raven.voyage();
      const on = since !== null && raven.aboard() !== null;
      setShown(on);
      if (!on) return;
      setBag(totalCookedServings());
      const now = getEarthPoseTime();
      if (day.sync(since, now) === 'day') {
        toast.message(`Day ${day.get()!.day} aboard The Raven`, { id: 'raven-day', description: 'A new day, and its tasks begin again.' });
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
      className="absolute left-3 z-[60] w-56 rounded-xl border border-[#4a3a26] bg-[#120e0b]/85 text-sm text-[#f6ecd9]"
      style={{ top: mobile ? '10.5rem' : '7rem' }}
    >
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between px-3">
        <strong className="text-[#e9a94c]">Day {today.day} aboard</strong>
        <span className="flex items-center gap-1 tabular-nums">{done} of {TASKS.length}<Icon className="h-4 w-4" /></span>
      </button>
      {open && (
        <div className="px-3 pb-3">
          <ul className="space-y-1.5">
            {TASKS.map((t) => {
              const did = today.done.includes(t.id);
              return (
                <li key={t.id} className="flex items-start gap-2">
                  <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${did ? 'border-[#5fe08a] text-[#5fe08a]' : 'border-[#8a7355]'}`}>
                    {did && <Check className="h-3 w-3" aria-hidden />}
                  </span>
                  <span className={did ? 'text-[#a99a80]' : ''}>
                    {t.label}
                    {did ? <span className="sr-only"> (done)</span> : <span className="block text-xs text-[#d2bf9f]">{t.where}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 border-t border-[#4a3a26] pt-2 text-xs text-[#d2bf9f]">
            Food: {meals(shipMealsLeft(today))} from the ship, {meals(bag)} in your bag
          </p>
        </div>
      )}
    </section>
  );
}
