/**
 * shipDay — a day aboard The Raven: seven things to do, each at its time of
 * day, and what there is to eat. It begins for everyone aboard when a pilot
 * takes the controls. Each player's own day is kept on their own device.
 * Three of the tasks keep the ship fit to live in (`supplies.ts`), and with a
 * crewmate aboard they pay Credits (`purse.ts`). A task that any of the crew
 * did is ticked for everyone aboard (`crewTasks.ts`), but only your own work
 * pays you, and you may still do it yourself. The morning check-in
 * on the bridge is a reward for being there, beside the seven.
 *
 * The hours are the world's own, wherever she flies: the sun over the
 * village on the shared clock. A ship's day turns at the village's midnight,
 * with the clock on the bridge and the crew's calendar; sleep begun before
 * midnight counts on into the new day. Breakfast and a shower before midday,
 * exercise once you have eaten and before night, a talk by day, water
 * the engines and sleep at any time. Sleep passes on the shared clock: nothing
 * hurries it, and nobody is woken.
 *
 * The ship's stores hold two breakfasts for you, one a day. After that you
 * eat from the pot everyone shares (`stewPot.ts`) or what you brought, so
 * more food means a longer trip.
 *
 * Whoever dies aboard stays aboard as a ghost, does none of the tasks, and is
 * fed at any hour. A ghost who has seen two dawns without eating is taken home.
 */
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { damageLife, eatFromBag, eatServed, getLife, mendLife, passLife } from '@/lib/brain/life/lifeStore';
import { DAWN_H, NIGHT_H, dayOf } from './daylight';
import { getWorldClock, worldMinuteAt } from '@/lib/time/worldClock';
import { COOKABLE_FOODS, cookedTotals } from '@/lib/world/cooking';
import type { StewPot } from './stewPot';
import { EMPTY_HEALTH_PER_S } from './supplies';

export type TaskId = 'eat' | 'water' | 'shower' | 'exercise' | 'engine' | 'talk' | 'sleep' | 'morning';

/** In the order of the day. */
export const TASKS: ReadonlyArray<{ id: TaskId; label: string; when: string; where: string }> = [
  { id: 'eat', label: 'Eat breakfast', when: 'Morning', where: 'galley counter' },
  { id: 'water', label: 'Drink water', when: 'Any time', where: 'galley tap' },
  { id: 'shower', label: 'Take a shower', when: 'Before midday', where: 'engine room, port side' },
  { id: 'exercise', label: 'Exercise', when: 'After breakfast, before night', where: 'gym' },
  { id: 'engine', label: 'Look after the engines', when: 'Any time', where: 'engine room valves' },
  { id: 'talk', label: 'Talk to one of the crew', when: 'By day', where: 'anywhere aboard' },
  { id: 'sleep', label: 'Sleep for an hour', when: 'Any time', where: 'bunks' },
];

/** Beside the seven tasks: checking in at the bridge clock, with a crewmate aboard. */
export const CHECK_IN = { id: 'morning', label: 'Morning check-in', when: 'Morning, with a crewmate', where: 'bridge clock' } as const;
/** A ghost aboard goes home at this many dawns: the end of the day after it happened. */
export const GHOST_DAWNS = 2;
/** Away from the ship longer than this (s), a dawn does not count against a ghost. */
const AWAY_S = 150;

/** Hour of the village sun at which the afternoon begins (dawn and night: `daylight.ts`). */
export const MIDDAY_H = 12;
const HOUR_S = GAME_DAY_SECONDS / 24;
/** Asleep this long, the day's sleep is done: one game hour, about 8½ minutes. Broken sleep adds up within a day; you may sleep on. */
export const SLEEP_S = HOUR_S;
/** Health (of 1000) that sleep gives back each second: always less than hunger, or any one thing the ship runs out of, takes. */
export const SLEEP_MEND_PER_S = 0.2;

/**
 * `seconds` aboard with `gone` of air, power and heat run out. Asleep, what sleep gives and what the ship
 * takes are weighed together, so a long step (a page out of view) comes to the same as many short ones.
 * `unseen`: the scene drew no frames in that time, so it counted no hunger.
 * `lit`: how much of it was daylight. By night the ship takes nothing from anyone, and a sleeper does not hunger (`setLifeResting` for the frames that are drawn).
 */
export function liveAboard(seconds: number, gone: number, asleep: boolean, unseen: boolean, lit = seconds): void {
  if (asleep && unseen) passLife(lit);
  const mend = asleep && getLife().hunger > 0 ? SLEEP_MEND_PER_S : 0;
  const net = mend * seconds - EMPTY_HEALTH_PER_S * gone * lit;
  if (net < 0) damageLife(-net, 'ship');
  else mendLife(net);
}

/** The ship has this many breakfasts for you. */
export const SHIP_MEALS = 2;
const SHIP_MEAL = 'cooked_fish' as const;

/** `early` is the dark before dawn: night still, but of the new day. */
export type DayPart = 'early' | 'morning' | 'afternoon' | 'night';
export interface ShipClock {
  /** Hour of the village sun, 0..24. */
  hour: number;
  part: DayPart;
  /** Days since the world's clock began: the same number from one midnight to the next. */
  day: number;
}

export function shipClock(now: number): ShipClock {
  // The same minute the clock on the bridge shows.
  const { hour: h, minute } = getWorldClock(now);
  const hour = h + minute / 60;
  const day = Math.floor(worldMinuteAt(now) / (24 * 60));
  const part = hour < DAWN_H ? 'early' : hour >= NIGHT_H ? 'night' : hour < MIDDAY_H ? 'morning' : 'afternoon';
  return { hour, part, day };
}

/** The first day lasts until the first midnight after she sets off. */
export const dayAboard = (since: number, now: number): number => Math.max(1, shipClock(now).day - shipClock(since).day + 1);

export interface ShipDay {
  /** When the voyage began (shared clock, s). Another number is another voyage. */
  since: number;
  day: number;
  done: TaskId[];
  /** What the crew have done of the seven, you included: it ticks the list and counts for the day's goal. */
  crew: TaskId[];
  /** A crewmate finished the list, and your story has not moved on for it yet. Kept past midnight and a reload. */
  owed: boolean;
  /** Day of the last meal from the ship's stores, and how many you have had. */
  served: number;
  meals: number;
  /** Seconds slept this day. */
  slept: number;
  /** Dawns seen aboard as a ghost, since last alive. */
  dawns: number;
}

export function freshDay(since: number, day: number): ShipDay {
  return { since, day, done: [], crew: [], owed: false, served: 0, meals: 0, slept: 0, dawns: 0 };
}

/** The day as it stands at `now`: a new voyage or a new day starts clean, but for an hour's sleep begun and not finished. */
export function rollShipDay(d: ShipDay | null, since: number, now: number): ShipDay {
  const day = dayAboard(since, now);
  if (!d || d.since !== since) return freshDay(since, day);
  if (d.day === day) return d;
  return { ...d, day, done: [], crew: [], slept: day === d.day + 1 && !d.done.includes('sleep') ? d.slept : 0 };
}

export type TaskState = 'done' | 'open' | 'later' | 'missed';
/** Can this task be done now? */
export function taskState(d: ShipDay, id: TaskId, part: DayPart): TaskState {
  if (d.done.includes(id)) return 'done';
  switch (id) {
    case 'morning':
    case 'eat':
    case 'shower': return part === 'morning' ? 'open' : part === 'early' ? 'later' : 'missed';
    case 'exercise':
      if (part === 'night') return 'missed';
      if (part === 'early') return 'later';
      return d.done.includes('eat') ? 'open' : part === 'morning' ? 'later' : 'missed';
    case 'talk': return part === 'early' ? 'later' : part === 'night' ? 'missed' : 'open';
    case 'water':
    case 'engine':
    case 'sleep': return 'open';
  }
}

/** The same for the crew's list: done when any of them did it. */
export const listState = (d: ShipDay, id: TaskId, part: DayPart): TaskState => (d.crew.includes(id) ? 'done' : taskState(d, id, part));
/** Is every task of the day done, by one or another of the crew? */
export const allDone = (d: ShipDay): boolean => TASKS.every((t) => d.done.includes(t.id) || d.crew.includes(t.id));

/** Is there a meal from the ship's stores for you today? */
export const shipMealToday = (d: ShipDay): boolean => d.meals < SHIP_MEALS && d.served !== d.day;
/** Ship's meals still to come, today's included. */
export const shipMealsLeft = (d: ShipDay): number => Math.max(0, SHIP_MEALS - d.meals);

/** One of the seven, which the crew share. The morning check-in is each player's own. */
export const isGoalTask = (x: unknown): x is TaskId => TASKS.some((t) => t.id === x);
const isTask = (x: unknown): x is TaskId => x === CHECK_IN.id || isGoalTask(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function parse(raw: string | null): ShipDay | null {
  try {
    const d = JSON.parse(raw ?? 'null') as Partial<ShipDay> | null;
    if (!d || !isNum(d.since) || !isNum(d.day) || !isNum(d.served) || !isNum(d.meals) || !isNum(d.slept) || !Array.isArray(d.done)) return null;
    return { since: d.since, day: d.day, served: d.served, meals: d.meals, slept: d.slept, dawns: isNum(d.dawns) ? d.dawns : 0, done: d.done.filter(isTask), crew: Array.isArray(d.crew) ? d.crew.filter(isGoalTask) : [], owed: d.owed === true };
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
  private doers = new Set<(task: TaskId, now: number, last: boolean) => void>();
  private finishers = new Set<() => boolean>();
  private seen: number | null = null;

  constructor(userId: string | null) {
    this.key = userId && `raven-ship-day-v2:${userId}`;
    try { this.state = this.key ? parse(localStorage.getItem(this.key)) : null; } catch { this.state = null; }
  }

  get = (): ShipDay | null => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  /** Called each time you do a task in its proper time. `last`: it was the one that finished the crew's list. */
  onDone = (fn: (task: TaskId, now: number, last: boolean) => void): (() => void) => {
    this.doers.add(fn);
    return () => { this.doers.delete(fn); };
  };

  /**
   * Called when a crewmate's work finishes the list. Return false when you cannot
   * take it in yet (the voyage is still loading): it is asked again at each look.
   */
  onCrewFinished = (fn: () => boolean): (() => void) => {
    this.finishers.add(fn);
    return () => { this.finishers.delete(fn); };
  };

  /** What the crew have done today, at each look. */
  share(tasks: readonly TaskId[]): void {
    const d = this.state;
    const fresh = d ? tasks.filter((t) => isGoalTask(t) && !d.crew.includes(t)) : [];
    if (d && fresh.length) {
      const next = { ...d, crew: [...d.crew, ...fresh] };
      this.set({ ...next, owed: d.owed || (!allDone(d) && allDone(next)) });
    }
    if (!this.state?.owed) return;
    const taken = [...this.finishers].map((fn) => fn()).some(Boolean);
    if (taken) this.set({ ...this.state, owed: false });
  }

  private set(next: ShipDay): void {
    if (next === this.state) return;
    this.state = next;
    try { if (this.key) localStorage.setItem(this.key, JSON.stringify(next)); } catch { /* storage full or blocked */ }
    this.listeners.forEach((fn) => fn());
  }

  /** Aboard, under way. `inView`: the page is on screen; a dawn out of view does not count against a ghost. Returns 'voyage' or 'day' when a new one has just begun. */
  sync(since: number, now: number, inView = true): 'voyage' | 'day' | null {
    const old = this.state;
    let next = rollShipDay(old, since, now);
    const dawn = this.seen !== null && dayOf(now).n > dayOf(this.seen).n;
    const here = inView && this.seen !== null && Math.abs(now - this.seen) < AWAY_S;
    this.seen = inView ? now : null;
    const dawns = !getLife().ghost ? 0 : next.dawns + (here && dawn && old?.since === since ? 1 : 0);
    if (dawns !== next.dawns) next = { ...next, dawns };
    this.set(next);
    return old?.since !== since ? 'voyage' : old.day !== next.day ? 'day' : null;
  }

  /** A ghost aboard who has not eaten in time: back to the village with them. */
  ghostMustLeave = (): boolean => getLife().ghost && (this.state?.dawns ?? 0) >= GHOST_DAWNS;

  /** Returns true when that was the first time today, at its proper time. */
  complete(task: TaskId, now: number): boolean {
    const d = this.state;
    if (!d || getLife().ghost || taskState(d, task, shipClock(now).part) !== 'open') return false;
    const was = allDone(d);
    this.set({ ...d, done: [...d.done, task] });
    const last = !was && allDone(this.state!);
    this.doers.forEach((fn) => fn(task, now, last));
    return true;
  }

  /** `seconds` asleep, up to `now`. Returns true when that makes the whole hour. */
  sleep(seconds: number, now: number): boolean {
    const d = this.state;
    if (!d || !(seconds > 0)) return false;
    const slept = Math.min(SLEEP_S, d.slept + seconds);
    if (slept !== d.slept) this.set({ ...d, slept });
    return slept >= SLEEP_S && this.complete('sleep', now);
  }

  /**
   * Breakfast at the galley: a meal from the ship while she still has one for
   * you, then a bowl from the shared pot, else a cooked meal you brought. With a cook at work (`cook`) there is
   * a second helping. A ghost is fed at any hour.
   */
  eat(now: number, cook = false, pot: StewPot | null = null): Meal {
    const d = this.state;
    if (!d) return { ate: false, text: 'The galley opens once she is under way.' };
    const wasGhost = getLife().ghost;
    const { part } = shipClock(now);
    if (part !== 'morning' && !wasGhost) return { ate: false, text: 'The galley opens again in the morning.' };
    if (shipMealToday(d)) {
      eatServed(SHIP_MEAL);
      if (cook) eatServed(SHIP_MEAL);
      // A ghost fed before dawn has the morning's breakfast still to come.
      this.set({ ...d, served: part === 'early' ? d.day - 1 : d.day, meals: d.meals + 1 });
      this.complete('eat', now);
      const next = shipMealsLeft(this.state!) ? 'The ship has one more breakfast for you.' : 'That was the ship’s last breakfast for you. From tomorrow you eat from the shared pot, or what you brought.';
      return { ate: true, text: `${wasGhost ? 'You are back among the living. ' : ''}Robert’s fish stew${cook ? ', and a second helping from the cook' : ''}. ${next}` };
    }
    if (pot?.canServe(now)) {
      if (eatServed(SHIP_MEAL) === 'full') return { ate: false, text: 'You are full. Come back when you are hungry.' };
      pot.serve(now);
      if (cook) eatServed(SHIP_MEAL);
      this.complete('eat', now);
      const left = pot.bowls();
      return { ate: true, text: `${wasGhost ? 'You are back among the living. ' : ''}A bowl of ship’s stew${cook ? ', and a second helping from the cook' : ''}. ${left ? `${left} left in the pot.` : 'The pot is empty.'}` };
    }
    const held = cookedTotals();
    const mine = COOKABLE_FOODS.filter((f) => held[f.cooked] > 0);
    if (!mine.length) {
      return {
        ate: false,
        text: shipMealsLeft(d) ? 'You have had today’s meal from the ship.'
          : pot?.bowls() ? 'Too many people have shared this pot for one more. Eat something of your own.'
          : 'The ship’s food is gone, the pot is empty and you have none cooked. Land and find something for the pot.',
      };
    }
    for (const f of mine) {
      const outcome = eatFromBag(f.cooked);
      if (outcome === 'full') return { ate: false, text: 'You are full. Come back when you are hungry.' };
      if (outcome === 'fed' || outcome === 'reborn') {
        if (cook) eatServed(f.cooked);
        this.complete('eat', now);
        return { ate: true, text: `${f.label}, from your own bag${cook ? ', and a second helping from the cook' : ''}.` };
      }
    }
    return { ate: false, text: 'Nothing here you can eat.' };
  }
}
