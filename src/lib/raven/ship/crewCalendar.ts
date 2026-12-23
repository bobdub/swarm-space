/**
 * crewCalendar — which days of this year somebody aboard has checked off on
 * the wall calendar in the galley. One check-off a day counts, for the whole
 * crew: the earliest, and it is that person who is rewarded (`purse.ts`).
 *
 * The days and months are the world's own (`time/worldClock.ts`), turning at
 * the village's midnight. Everyone aboard passes the year's checked days on
 * in presence (`rn`), with who checked today. Days only ever get added and
 * the earliest check-off wins, so it comes out the same for all, whatever
 * order the news arrives in. It is kept on the device too. A new year starts
 * a clean page.
 *
 * Two people may check the same day before they have heard of each other, so
 * the reward waits a moment (`SETTLE_S`) and goes to whoever still has it.
 */
import { GAME_YEAR_DAYS } from '@/lib/brain/earth';
import { getWorldClock } from '@/lib/time/worldClock';

export const SETTLE_S = 6;
const AHEAD_S = 10;
const STORE_KEY = 'raven-calendar-v1';
const HEX = Math.ceil(GAME_YEAR_DAYS / 4);
const ID = /^[a-z0-9]{4,16}$/;

/** `y` the year, `d` its checked days, four to a hex digit, and `c` who checked `[day of the year, when (shared clock, s), by]`. */
export interface CalendarWire { y: number; d: string; c?: [day: number, at: number, by: string] }

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function pack(days: ReadonlySet<number>): string {
  const nibbles = new Array<number>(HEX).fill(0);
  for (const day of days) nibbles[(day - 1) >> 2] |= 1 << ((day - 1) & 3);
  return nibbles.map((n) => n.toString(16)).join('');
}

/** What someone says of the calendar, or null when it is not this year's or makes no sense. Days still to come are left out. */
export function decodeCalendar(raw: unknown, now: number): { days: number[]; claim: { day: number; at: number; by: string } | null } | null {
  if (!raw || typeof raw !== 'object') return null;
  const { y, d, c } = raw as Record<string, unknown>;
  const today = getWorldClock(now);
  if (y !== today.year || typeof d !== 'string' || d.length !== HEX || !/^[0-9a-f]+$/.test(d)) return null;
  const days: number[] = [];
  for (let day = 1; day <= today.dayOfYear; day++) if (parseInt(d[(day - 1) >> 2], 16) & (1 << ((day - 1) & 3))) days.push(day);
  if (!Array.isArray(c) || c[0] !== today.dayOfYear || !isNum(c[1]) || c[1] > now + AHEAD_S || typeof c[2] !== 'string' || !ID.test(c[2])) return { days, claim: null };
  const when = getWorldClock(c[1]);
  if (when.year !== y || when.dayOfYear !== c[0]) return { days, claim: null };
  return { days, claim: { day: c[0], at: c[1], by: c[2] } };
}

export class CrewCalendar {
  private year = 0;
  private days = new Set<number>();
  private claim: { day: number; at: number; by: string } | null = null;
  /** Your check-off still to be paid. */
  private owed: { year: number; day: number; at: number } | null = null;
  /** This device's own mark: random, and nothing to do with who you are. */
  private me = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  /** Goes up whenever the page changes, for whoever draws it. */
  version = 0;

  /** Turn to this year's page. */
  private turn(now: number): number {
    const { year, dayOfYear } = getWorldClock(now);
    if (year !== this.year) {
      this.year = year;
      this.days.clear();
      this.claim = null;
      this.version++;
    }
    return dayOfYear;
  }

  /** The days (1 to 365) of this year that are checked off. */
  checked(now: number): ReadonlySet<number> {
    this.turn(now);
    return this.days;
  }
  /** Today: still open, checked off by you, or by someone else. */
  today(now: number): 'open' | 'you' | 'crew' {
    const day = this.turn(now);
    if (!this.days.has(day)) return 'open';
    return this.claim?.day === day && this.claim.by === this.me ? 'you' : 'crew';
  }

  /** Check today off. `paid`: is there a reward in it, with a crewmate aboard? False when somebody already has. */
  check(now: number, paid: boolean): boolean {
    if (this.today(now) !== 'open') return false;
    const day = this.turn(now);
    const at = Math.round(now * 1000) / 1000;
    this.days.add(day);
    this.claim = { day, at, by: this.me };
    this.owed = paid ? { year: this.year, day, at } : null;
    this.changed();
    return true;
  }

  /** Your check-off has stood long enough to be paid: the day it was for, counted from the first of Year 1. Said once. */
  due(now: number): number | null {
    const o = this.owed;
    if (!o || now - o.at < SETTLE_S) return null;
    this.owed = null;
    this.changed();
    return (o.year - 1) * GAME_YEAR_DAYS + o.day;
  }

  private merge(said: NonNullable<ReturnType<typeof decodeCalendar>>, now: number): void {
    this.turn(now);
    const before = this.days.size;
    said.days.forEach((d) => this.days.add(d));
    let changed = this.days.size !== before;
    const theirs = said.claim;
    if (theirs) {
      const ours = this.claim?.day === theirs.day ? this.claim : null;
      if (!ours || theirs.at < ours.at || (theirs.at === ours.at && theirs.by < ours.by)) {
        this.claim = theirs;
        this.days.add(theirs.day);
        // Somebody was there first.
        if (theirs.by !== this.me && this.owed?.day === theirs.day) this.owed = null;
        changed = true;
      }
    }
    if (changed) this.changed();
  }

  hear(raw: unknown, now: number): void {
    const said = raw === undefined ? null : decodeCalendar(raw, now);
    if (said) this.merge(said, now);
  }

  wire(now: number): CalendarWire | null {
    const day = this.turn(now);
    if (!this.days.size) return null;
    const c = this.claim;
    return { y: this.year, d: pack(this.days), ...(c?.day === day && { c: [c.day, c.at, c.by] as [number, number, string] }) };
  }

  private changed(): void {
    this.version++;
    try {
      const c = this.claim;
      localStorage.setItem(STORE_KEY, JSON.stringify({ me: this.me, owed: this.owed, page: { y: this.year, d: pack(this.days), ...(c && { c: [c.day, c.at, c.by] }) } }));
    } catch { /* storage full or blocked */ }
  }

  /** Pick up the calendar as this device last knew it. */
  recall(now: number): void {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { me?: unknown; owed?: unknown; page?: unknown } | null;
      if (typeof saved?.me === 'string' && ID.test(saved.me)) this.me = saved.me;
      const o = saved?.owed as { year?: unknown; day?: unknown; at?: unknown } | null | undefined;
      if (o && isNum(o.year) && isNum(o.day) && isNum(o.at)) this.owed = { year: o.year, day: o.day, at: o.at };
      this.hear(saved?.page, now);
    } catch { /* nothing usable */ }
  }
}
