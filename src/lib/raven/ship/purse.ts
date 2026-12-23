/**
 * purse — practice Credits for a day aboard The Raven. They have no value:
 * nothing here touches Credits, SWARM or the ledger, and they are never
 * converted. It is a rehearsal of what a day could pay.
 *
 * A task pays when it is done in its hours, at its place, with a crewmate
 * aboard, and once a day, however many voyages the day holds. Done alone it
 * pays nothing. Each of the seven tasks pays 10, and so does the morning
 * check-in: 80 for a whole day. The day's total is shown to a sleeper.
 */
import { CHECK_IN, TASKS, shipClock, type TaskId } from './shipDay';

export const TASK_PAY = 10;
export const DAY_PAY_MAX = TASK_PAY * [CHECK_IN, ...TASKS].length;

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
    return this.state.dawn === shipClock(now).dawn ? this.state.paid.length * TASK_PAY : 0;
  }

  /** A task was just done. Returns what it paid. */
  pay(task: TaskId, now: number, crewmates: number): number {
    const { dawn } = shipClock(now);
    const paid = this.state.dawn === dawn ? this.state.paid : [];
    if (crewmates < 1 || paid.includes(task)) return 0;
    this.state = { dawn, paid: [...paid, task], total: this.state.total + TASK_PAY };
    try { if (this.key) localStorage.setItem(this.key, JSON.stringify(this.state)); } catch { /* storage full or blocked */ }
    this.listeners.forEach((fn) => fn());
    return TASK_PAY;
  }
}
