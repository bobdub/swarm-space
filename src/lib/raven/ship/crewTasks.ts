/**
 * crewTasks — the day's tasks that the crew have done between them. One
 * person's work ticks the list for everyone aboard, and everyone aboard passes
 * on what they know, so it outlasts whoever did it. It holds for one voyage
 * and one ship's day, and it is only a list: a task pays nobody but the one
 * who did it, on their own device (`shipDay.ts`, `purse.ts`).
 */
import { TASKS, isGoalTask, shipClock, type TaskId } from './shipDay';

/** As sent in presence: the voyage (when it began), the ship's day and what is done. */
export interface TasksWire { s: number; d: number; t: TaskId[] }

export function decodeTasks(raw: unknown): TasksWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const { s, d, t } = raw as Record<string, unknown>;
  if (typeof s !== 'number' || !Number.isFinite(s) || !Number.isInteger(d) || !Array.isArray(t) || t.length > TASKS.length) return null;
  return { s, d: d as number, t: t.filter(isGoalTask) };
}

export class CrewTasks {
  private since: number | null = null;
  private day = 0;
  private known = new Set<TaskId>();

  /** Done on the voyage begun at `since`, today. */
  add(tasks: readonly TaskId[], since: number, now: number): void {
    const { day } = shipClock(now);
    if (since !== this.since || day !== this.day) {
      this.since = since;
      this.day = day;
      this.known.clear();
    }
    for (const t of tasks) if (isGoalTask(t)) this.known.add(t);
  }

  done(since: number, now: number): TaskId[] {
    return since === this.since && shipClock(now).day === this.day ? [...this.known] : [];
  }

  /** News of another voyage or another day is not about this list. It is sent again in a moment, should a clock be behind. */
  hear(raw: unknown, since: number | null, now: number): void {
    const said = raw === undefined || since === null ? null : decodeTasks(raw);
    if (said && said.s === since && said.d === shipClock(now).day) this.add(said.t, since, now);
  }

  wire(since: number, now: number): TasksWire | null {
    const t = this.done(since, now);
    return t.length ? { s: since, d: this.day, t } : null;
  }
}
