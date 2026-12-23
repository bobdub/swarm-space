/**
 * shipDay — a day aboard The Raven: five things to do, and what there is to
 * eat. It begins for everyone aboard when a pilot takes the controls, and
 * starts afresh each day of the world (24 game hours from setting off). Each
 * player's own day is kept on their own device. It is practice: nothing is
 * earned, and missing a task costs nothing but a rumbling stomach.
 *
 * The ship's stores feed you for the first two days, one meal a day. From
 * the third day you eat what you brought, so more food means a longer trip.
 */
import { eatFromBag, eatServed, getLife } from '@/lib/brain/life/lifeStore';
import { COOKABLE_FOODS, cookedTotals } from '@/lib/world/cooking';
import { dayAboard } from './flight';

export type TaskId = 'shower' | 'eat' | 'engine' | 'talk' | 'exercise';

export const TASKS: ReadonlyArray<{ id: TaskId; label: string; where: string }> = [
  { id: 'shower', label: 'Take a shower', where: 'Engine room, port side' },
  { id: 'eat', label: 'Eat a meal', where: 'Galley counter' },
  { id: 'engine', label: 'Look after the engines', where: 'Engine room valves' },
  { id: 'talk', label: 'Talk to one of the crew', where: 'Anywhere aboard' },
  { id: 'exercise', label: 'Exercise', where: 'Gym, in the galley' },
];

/** The ship feeds you for this many days. */
export const SHIP_FOOD_DAYS = 2;
const SHIP_MEAL = 'cooked_fish' as const;

export interface ShipDay {
  /** When the voyage began (shared clock, s). Another number is another voyage. */
  since: number;
  day: number;
  done: TaskId[];
  /** Day of the last meal from the ship's stores. */
  served: number;
}

export function freshDay(since: number, day: number): ShipDay {
  return { since, day, done: [], served: 0 };
}

/** The day as it stands at `now`: a new voyage or a new day starts clean. */
export function rollShipDay(d: ShipDay | null, since: number, now: number): ShipDay {
  const day = dayAboard(since, now);
  if (!d || d.since !== since) return freshDay(since, day);
  return d.day === day ? d : { ...d, day, done: [] };
}

/** Is there a meal from the ship's stores for you today? */
export const shipMealToday = (d: ShipDay): boolean => d.day <= SHIP_FOOD_DAYS && d.served !== d.day;
/** Ship's meals still to come, today's included. */
export const shipMealsLeft = (d: ShipDay): number => Math.max(0, SHIP_FOOD_DAYS - d.day) + (shipMealToday(d) ? 1 : 0);

const isTask = (x: unknown): x is TaskId => TASKS.some((t) => t.id === x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function parse(raw: string | null): ShipDay | null {
  try {
    const d = JSON.parse(raw ?? 'null') as Partial<ShipDay> | null;
    if (!d || !isNum(d.since) || !isNum(d.day) || !isNum(d.served) || !Array.isArray(d.done)) return null;
    return { since: d.since, day: d.day, served: d.served, done: d.done.filter(isTask) };
  } catch {
    return null;
  }
}

export interface Meal { ate: boolean; text: string }

/** One player's days aboard. Without a user id (a guest) nothing is saved. */
export class ShipDayLog {
  private state: ShipDay | null;
  private listeners = new Set<() => void>();
  private key: string | null;

  constructor(userId: string | null) {
    this.key = userId && `raven-ship-day-v1:${userId}`;
    try { this.state = this.key ? parse(localStorage.getItem(this.key)) : null; } catch { this.state = null; }
  }

  get = (): ShipDay | null => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  private set(next: ShipDay): void {
    if (next === this.state) return;
    this.state = next;
    try { if (this.key) localStorage.setItem(this.key, JSON.stringify(next)); } catch { /* storage full or blocked */ }
    this.listeners.forEach((fn) => fn());
  }

  /** Aboard, under way. Returns 'voyage' or 'day' when a new one has just begun. */
  sync(since: number, now: number): 'voyage' | 'day' | null {
    const old = this.state;
    const next = rollShipDay(old, since, now);
    this.set(next);
    return next === old ? null : old?.since === since ? 'day' : 'voyage';
  }

  /** Returns true when that was the first time today. */
  complete(task: TaskId): boolean {
    const d = this.state;
    if (!d || d.done.includes(task)) return false;
    this.set({ ...d, done: [...d.done, task] });
    return true;
  }

  /** Eat at the galley: today's meal from the ship while she still has one for you, else a cooked meal you brought. With a cook at work (`cook`) there is a second helping. */
  eat(cook = false): Meal {
    const d = this.state;
    if (!d) return { ate: false, text: 'The galley opens once she is under way.' };
    if (shipMealToday(d)) {
      const wasGhost = getLife().ghost;
      eatServed(SHIP_MEAL);
      if (cook) eatServed(SHIP_MEAL);
      this.set({ ...d, served: d.day });
      this.complete('eat');
      const left = shipMealsLeft(this.state!);
      const next = left ? 'The ship has food for one more day.' : 'That was the last of the ship’s food. From tomorrow you eat what you brought.';
      return { ate: true, text: `${wasGhost ? 'You are back among the living. ' : ''}Robert’s fish stew${cook ? ', and a second helping from the cook' : ''}. ${next}` };
    }
    const held = cookedTotals();
    const mine = COOKABLE_FOODS.filter((f) => held[f.cooked] > 0);
    if (!mine.length) {
      return {
        ate: false,
        text: d.day <= SHIP_FOOD_DAYS ? 'You have had today’s meal from the ship.' : 'The ship’s food is gone and you have none cooked. Land, catch something and cook it on a fire pit.',
      };
    }
    for (const f of mine) {
      const outcome = eatFromBag(f.cooked);
      if (outcome === 'full') return { ate: false, text: 'You are full. Come back when you are hungry.' };
      if (outcome === 'fed' || outcome === 'reborn') {
        if (cook) eatServed(f.cooked);
        this.complete('eat');
        return { ate: true, text: `${f.label}, from your own bag${cook ? ', and a second helping from the cook' : ''}.` };
      }
    }
    return { ate: false, text: 'Nothing here you can eat.' };
  }
}
