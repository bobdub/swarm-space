/**
 * ShipDayCard — your day aboard: the time by the village sun, her air, power,
 * heat and food, the seven tasks and the morning check-in, when and where each
 * is done. What the day has earned is told when you sleep (`SleepPanel`). Shown while you are aboard and
 * under way; it folds down to one line.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { inCompany, type RavenFlight } from '@/lib/raven/ship/flight';
import { TASK_PAY } from '@/lib/raven/ship/purse';
import { SUPPLIES, SUPPLY_LOW } from '@/lib/raven/ship/supplies';
import { CHECK_IN, SLEEP_S, TASKS, shipClock, shipMealsLeft, listState, taskState, type ShipClock, type ShipDayLog } from '@/lib/raven/ship/shipDay';
import { totalCookedServings } from '@/lib/world/cooking';

const STEP_MIN = 10;
const PARTS = { early: 'Night', morning: 'Morning', afternoon: 'Afternoon', night: 'Night' } as const;
/** The hour as a clock shows it, in steps of ten minutes (a game minute is under nine seconds). */
function sayTime(hour: number): string {
  const min = Math.floor((hour * 60) / STEP_MIN) * STEP_MIN;
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}
/** Game minutes slept, of the hour. */
export const saySlept = (slept: number) => `${Math.floor((slept / SLEEP_S) * 60)} of 60 minutes`;
/** How long asleep, in game time. */
export const sayAsleep = (s: number) => {
  const min = Math.floor((s / SLEEP_S) * 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};

export function ShipDayCard({ raven, day, guest, open, onToggle }: { raven: RavenFlight; day: ShipDayLog; guest: boolean; open: boolean; onToggle: () => void }) {
  const [shown, setShown] = useState(false);
  const [bag, setBag] = useState(0);
  const [mates, setMates] = useState(false);
  const [clock, setClock] = useState<ShipClock>(() => shipClock(getEarthPoseTime()));
  const bowls = useSyncExternalStore(raven.pot.subscribe, raven.pot.bowls);
  /** Percent left of each supply. */
  const [levels, setLevels] = useState<number[]>([]);
  const today = useSyncExternalStore(day.subscribe, day.get);

  useEffect(() => {
    const look = () => {
      const since = raven.voyage();
      const on = since !== null && raven.aboard() !== null;
      setShown(on);
      if (!on) return;
      setBag(totalCookedServings());
      setMates(inCompany());
      const now = getEarthPoseTime();
      const at = shipClock(now);
      setClock((c) => (sayTime(c.hour) === sayTime(at.hour) ? c : at));
      const left = SUPPLIES.map((s) => Math.ceil(raven.level(s.id, now) * 100));
      setLevels((l) => (l.join() === left.join() ? l : left));
    };
    look();
    const id = window.setInterval(look, 500);
    return () => window.clearInterval(id);
  }, [raven, day]);

  if (!shown || !today) return null;
  const done = TASKS.filter((t) => listState(today, t.id, clock.part) === 'done').length;
  const food = shipMealsLeft(today) + bowls + bag;
  const low = [
    ...SUPPLIES.filter((_, i) => levels[i] <= SUPPLY_LOW * 100).map((s) => `${s.name} ${levels[SUPPLIES.indexOf(s)]}%`),
    ...(food ? [] : ['No food']),
  ];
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
      {!open && low.length > 0 && <p className="px-3 pb-2 text-xs font-semibold text-[#ff9a80]">{low.join(' · ')}</p>}
      {open && (
        <div className="max-h-[min(26rem,40dvh)] overflow-y-auto overscroll-contain px-3 pb-3">
          <ul aria-label="Supplies" className="mb-2 space-y-1 text-xs">
            {SUPPLIES.map((s, i) => {
              const bad = levels[i] <= SUPPLY_LOW * 100;
              return (
                <li key={s.id} className="flex items-center gap-2">
                  <span className="w-10">{s.name}</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                    <span className="block h-full rounded-full" style={{ width: `${levels[i]}%`, backgroundColor: bad ? '#ff7a5c' : '#5fe08a' }} />
                  </span>
                  <span className={`w-9 text-right tabular-nums ${bad ? 'font-semibold text-[#ff9a80]' : 'text-[#d2bf9f]'}`}>{levels[i]}%</span>
                </li>
              );
            })}
            <li className="flex gap-2">
              <span className="w-10">Food</span>
              <span className={`flex-1 ${food ? 'text-[#d2bf9f]' : 'font-semibold text-[#ff9a80]'}`}>{shipMealsLeft(today)} from the ship, {bowls} in the pot, {bag} in your bag</span>
            </li>
          </ul>
          <p className="mb-2 border-t border-[#4a3a26] pt-2 text-xs text-[#d2bf9f]">{PARTS[clock.part]} in the village</p>
          <ul className="space-y-1.5">
            {[CHECK_IN, ...TASKS].map((t) => {
              const state = taskState(today, t.id, clock.part);
              const did = listState(today, t.id, clock.part) === 'done';
              const crewDid = did && state !== 'done';
              const asleep = t.id === 'sleep' && today.slept > 0;
              return (
                <li key={t.id} className="flex items-start gap-2">
                  <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${did ? 'border-[#5fe08a] text-[#5fe08a]' : state === 'open' ? 'border-[#ffc56a]' : 'border-[#8a7355]/60'}`}>
                    {did && <Check className="h-3 w-3" aria-hidden />}
                  </span>
                  <span className={state === 'open' ? '' : 'text-[#a99a80]'}>
                    {t.label}
                    {did ? <><span className="sr-only"> (done)</span>{crewDid && <span className="block text-xs">Done by a crewmate</span>}</> : <span className={`block text-xs ${state === 'open' ? 'text-[#d2bf9f]' : ''}`}>{state === 'missed' ? 'Missed today' : asleep ? `Slept ${saySlept(today.slept)}` : `${t.when}, ${t.where}`}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 border-t border-[#4a3a26] pt-2 text-xs text-[#d2bf9f]">
            {guest ? 'Sign in to earn Credits for these.' : mates ? `Anyone’s work ticks the list. Each pays ${TASK_PAY} Credits to whoever does it on time, even if it is ticked.` : 'Tasks pay Credits only while you are connected, with a crewmate aboard.'}
          </p>
        </div>
      )}
    </section>
  );
}
