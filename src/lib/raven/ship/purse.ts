/**
 * purse — practice Credits for a day aboard The Raven. They have no value:
 * nothing here touches Credits, SWARM or the ledger, and they are never
 * converted. It is a rehearsal of what a day could pay.
 *
 * A task pays when it is done in its hours, at its place, with a crewmate
 * aboard, and once a day, however many voyages the day holds. Done alone it
 * pays nothing. The seven tasks and the morning check-in come to 5 a day.
 */
import { shipClock, type TaskId } from './shipDay';

export const TASK_PAY = 0.5;
export const MORNING_PAY = 1.5;
export const DAY_PAY_MAX = 5;
export const payFor = (task: TaskId): number => (task === 'morning' ? MORNING_PAY : TASK_PAY);

/** `dawn` is the day `paid` belongs to (`shipClock`). */
export interface PurseState { dawn: number; paid: TaskId[]; total: number }
const EMPTY: PurseState = { dawn: 0, paid: [], total: 0 };

function parse(raw: string | null): PurseState {
  try {
    const p = JSON.parse(raw ?? 'null') as Partial<PurseState> | null;
    if (!p || !Number.isFinite(p.dawn) || !Number.isFinite(p.total) || p.total! < 0 || !Array.isArray(p.paid)) return EMPTY;
    return { dawn: p.dawn!, paid: p.paid, total: p.total! };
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
    return this.state.dawn === shipClock(now).dawn ? this.state.paid.reduce((n, t) => n + payFor(t), 0) : 0;
  }

  /** A task was just done. Returns what it paid. */
  pay(task: TaskId, now: number, crewmates: number): number {
    const { dawn } = shipClock(now);
    const paid = this.state.dawn === dawn ? this.state.paid : [];
    const amount = Math.min(payFor(task), DAY_PAY_MAX - this.today(now));
    if (crewmates < 1 || paid.includes(task) || amount <= 0) return 0;
    this.state = { dawn, paid: [...paid, task], total: this.state.total + amount };
    try { if (this.key) localStorage.setItem(this.key, JSON.stringify(this.state)); } catch { /* storage full or blocked */ }
    this.listeners.forEach((fn) => fn());
    return amount;
  }
}
