/**
 * purse — practice Credits for a day aboard The Raven. They have no value:
 * nothing here touches Credits, SWARM or the ledger, and they are never
 * converted. It is a rehearsal of what a day could pay.
 *
 * A task pays when it is done in its hours, at its place, with a crewmate
 * aboard, and once a day, however many voyages the day holds. Done alone it
 * pays nothing. Each of the seven tasks pays 10, and so does the morning
 * check-in: 80 for a whole day. Whoever checks off the crew's
 * calendar has 10 more. The day's total is shown to a sleeper.
 */
import { CHECK_IN, TASKS, shipClock, type TaskId } from './shipDay';

export const TASK_PAY = 10;
export const DAY_PAY_MAX = TASK_PAY * [CHECK_IN, ...TASKS].length;

/** `dawn` is the day `paid` belongs to (`shipClock`), and `calendar` is the last day whose check-off on the crew's calendar was paid (`crewCalendar.ts`). */
export interface PurseState { dawn: number; paid: Array<TaskId | `calendar ${number}`>; total: number; calendar?: number }
const EMPTY: PurseState = { dawn: 0, paid: [], total: 0 };

function parse(raw: string | null): PurseState {
  try {
    const p = JSON.parse(raw ?? 'null') as Partial<PurseState> | null;
    if (!p || !Number.isFinite(p.dawn) || !Number.isFinite(p.total) || p.total! < 0 || !Array.isArray(p.paid)) return EMPTY;
    return { dawn: p.dawn!, paid: p.paid, total: p.total!, ...(Number.isFinite(p.calendar) && { calendar: p.calendar }) };
  } catch {
    return EMPTY;
  }
}

/** One player's practice Credits, on this device. Without a user id (a guest) nothing is saved. */
export class Purse {
  private state: PurseState;
  private key: string | null;
  private listeners = new Set<() => void>();

  constructor(userId: string | null) {
    this.key = userId && `raven-practice-credits-v1:${userId}`;
    try { this.state = this.key ? parse(localStorage.getItem(this.key)) : EMPTY; } catch { this.state = EMPTY; }
  }

  get = (): PurseState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  today(now: number): number {
    return this.state.dawn === shipClock(now).dawn ? this.state.paid.length * TASK_PAY : 0;
  }

  /** A task was just done. Returns what it paid. */
  pay(task: TaskId, now: number, crewmates: number): number {
    const { dawn } = shipClock(now);
    const paid = this.state.dawn === dawn ? this.state.paid : [];
    if (crewmates < 1 || paid.includes(task)) return 0;
    this.add(dawn, [...paid, task]);
    return TASK_PAY;
  }

  /** Your check-off of `day` on the crew's calendar stood: as much as a task. Each day of the calendar pays once, though it turns at midnight and a ship's day at dawn. */
  payCalendar(day: number, now: number): number {
    if (day <= (this.state.calendar ?? 0)) return 0;
    const { dawn } = shipClock(now);
    this.add(dawn, [...(this.state.dawn === dawn ? this.state.paid : []), `calendar ${day}`], day);
    return TASK_PAY;
  }

  private add(dawn: number, paid: PurseState['paid'], calendar = this.state.calendar): void {
    this.state = { dawn, paid, total: this.state.total + TASK_PAY, ...(calendar && { calendar }) };
    try { if (this.key) localStorage.setItem(this.key, JSON.stringify(this.state)); } catch { /* storage full or blocked */ }
    this.listeners.forEach((fn) => fn());
  }
}
