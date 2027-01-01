/**
 * useSurvival — what the voyage does to you while you are aboard: begins each
 * day, warns when air, power, heat or food runs low, takes Health while one of
 * the first three is gone, and sends a ghost home who has not eaten in time.
 * Only time spent aboard with the page in view counts against anyone, or time
 * asleep in a bunk, since that mends them out of view. At night nothing here
 * costs anyone anything, and only the new day is announced.
 */
import { useEffect } from 'react';
import { toast } from 'sonner';
import { getEarthPoseTime } from '@/lib/brain/earth';
import type { RavenFlight } from '@/lib/raven/ship/flight';
import { setLifeResting } from '@/lib/brain/life/lifeStore';
import { daylightIn, isNight } from '@/lib/raven/ship/daylight';
import { liveAboard, shipMealsLeft, type ShipDayLog } from '@/lib/raven/ship/shipDay';
import { SUPPLIES, SUPPLY_LOW } from '@/lib/raven/ship/supplies';
import { totalCookedServings } from '@/lib/world/cooking';
import { SLEEP_LOOK_MAX_S } from './CrewHud';

const LOOK_MS = 500;
const MAX_STEP_S = 2;
/** Aboard this long (s) before the gauges are believed: the crew have told you by then what they filled. */
const SETTLE_S = 8;

export function useSurvival(raven: RavenFlight, day: ShipDayLog, toVillage: () => void, onNews: (text: string) => void): void {
  useEffect(() => {
    let last = performance.now();
    let aboardFor = 0;
    /** 1 low, 2 gone: each is told once, until it is filled again. */
    const told: Record<string, number> = {};
    const tell = (id: string, state: number, title: string, description: string) => {
      const before = told[id] ?? 0;
      told[id] = state;
      if (state > before) (state === 2 ? toast.error : toast.warning)(title, { id: `raven-${id}`, description, duration: 10_000 });
    };
    const look = () => {
      const real = performance.now();
      const asleep = !!raven.crew.myBunk();
      const dt = Math.min(asleep ? SLEEP_LOOK_MAX_S : MAX_STEP_S, (real - last) / 1000);
      last = real;
      const since = raven.voyage();
      if (since === null || !raven.aboard()) { aboardFor = 0; setLifeResting(false); return; }
      const now = getEarthPoseTime();
      const night = isNight(now);
      setLifeResting(asleep && night);
      const inView = document.visibilityState === 'visible';
      if (day.sync(since, now, inView) === 'day' && !day.ghostMustLeave()) {
        onNews(`Day ${day.get()!.day} aboard The Raven. It is past midnight, and the day’s tasks begin again.`);
      }
      // What you did and what you heard go round the crew, and what they did ticks your list.
      const today = day.get()!;
      raven.tasks.add([...today.done, ...today.crew], since, now);
      day.share(raven.tasks.done(since, now));
      if (day.ghostMustLeave()) {
        raven.goAshore();
        toVillage();
        toast.message('You are back in the village', { id: 'raven-home', description: 'You had not eaten aboard for a whole day. Gather something, eat it, and come back when you are ready.', duration: 10_000 });
        return;
      }
      aboardFor += dt;
      const gone = aboardFor < SETTLE_S ? [] : raven.runOut(now);
      const unseen = !inView || dt > MAX_STEP_S;
      if (inView || asleep) liveAboard(dt, gone.length, asleep, unseen, daylightIn(dt, now));
      if (aboardFor < SETTLE_S || night) return;
      for (const s of SUPPLIES) {
        const level = raven.level(s.id, now);
        const state = raven.openToAir() || level > SUPPLY_LOW ? 0 : level > 0 ? 1 : 2;
        tell(s.id, state, state === 2 ? s.out : s.low, state === 2 ? `Health is dropping. ${s.fix}` : s.fix);
      }
      const meals = shipMealsLeft(day.get()!) + raven.pot.bowls() + totalCookedServings();
      tell('food', meals ? 0 : 1, 'There is no food left for you', 'Put some in the stew pot, or land and find some.');
    };
    look();
    const id = window.setInterval(look, LOOK_MS);
    return () => {
      window.clearInterval(id);
      setLifeResting(false);
    };
  }, [raven, day, toVillage, onNews]);
}
