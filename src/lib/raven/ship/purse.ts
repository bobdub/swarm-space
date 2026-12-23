/**
 * purse — the Credits a day aboard The Raven pays. They are real ones: the
 * purse only decides what is due, and `awardTaskCredits` (`lib/credits.ts`)
 * pays it into the player's own Credits, once for each task and day.
 *
 * A task pays when it is done in its hours, at its place, in company (joined
 * to another person's device, with a crewmate aboard), and once a day, however
 * many voyages the day holds. Done alone or offline it pays nothing, then or
 * later. Each of the seven tasks pays 10, and so does the morning check-in:
 * 80 for a whole day. Whoever checks off the crew's calendar has 10 more.
 * The day's total is shown to a sleeper.
 */
import { awardTaskCredits } from '@/lib/credits';
import { CHECK_IN, TASKS, shipClock, type TaskId } from './shipDay';

export const TASK_PAY = 10;
export const DAY_PAY_MAX = TASK_PAY * [CHECK_IN, ...TASKS].length;

/** What has been paid on the ship's day `dawn` (`shipClock`). */
export interface PurseState { dawn: number; paid: string[] }
const EMPTY: PurseState = { dawn: 0, paid: [] };

function parse(raw: string | null): PurseState {
  try {
    const p = JSON.parse(raw ?? 'null') as Partial<PurseState> | null;
    return p && Number.isFinite(p.dawn) && Array.isArray(p.paid) ? { dawn: p.dawn!, paid: p.paid } : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** One player's pay aboard. `userId` is a member's: a guest has an id too, but no account to pay into, so theirs is given as null and earns nothing. */
export class Purse {
  private state: PurseState = EMPTY;
  private key: string | null;
  private listeners = new Set<() => void>();

  constructor(private readonly userId: string | null, private readonly award = awardTaskCredits) {
    this.key = userId && `raven-credits-v1:${userId}`;
    try {
      if (!this.key) return;
      this.state = parse(localStorage.getItem(this.key));
      // The practice Credits that came before had no value, and are not carried over.
      localStorage.removeItem(`raven-practice-credits-v1:${userId}`);
    } catch { /* storage blocked */ }
  }

  /** Nobody is signed in: there is no account to pay into. */
  get guest(): boolean { return !this.userId; }

  get = (): PurseState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  today(now: number): number {
    return this.state.dawn === shipClock(now).dawn ? this.state.paid.length * TASK_PAY : 0;
  }

  /** A task was just done. Resolves to what it paid. */
  async pay(task: TaskId, now: number, company: boolean): Promise<number> {
    if (!company) return 0;
    const { dawn } = shipClock(now);
    const { label } = [CHECK_IN, ...TASKS].find((t) => t.id === task)!;
    return this.settle(dawn, task, `raven:${dawn}:${task}`, `The Raven: ${label}`);
  }

  /** Your check-off of `day` on the crew's calendar stood: as much as a task. Each day of the calendar pays once, though it turns at midnight and a ship's day at dawn. */
  payCalendar(day: number, now: number): Promise<number> {
    return this.settle(shipClock(now).dawn, `calendar ${day}`, `raven:calendar:${day}`, 'The Raven: checked off the calendar');
  }

  private async settle(dawn: number, what: string, key: string, description: string): Promise<number> {
    if (!this.userId || !(await this.award(this.userId, TASK_PAY, key, description))) return 0;
    this.state = { dawn, paid: [...(this.state.dawn === dawn ? this.state.paid : []), what] };
    try { localStorage.setItem(this.key!, JSON.stringify(this.state)); } catch { /* storage full or blocked */ }
    this.listeners.forEach((fn) => fn());
    return TASK_PAY;
  }
}
