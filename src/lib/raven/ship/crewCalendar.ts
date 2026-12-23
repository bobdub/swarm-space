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
 * That moment may run past midnight, even into a new year, so who checked
 * yesterday is passed on as well, and each day's reward waits by itself.
 */
import { GAME_YEAR_DAYS } from '@/lib/brain/earth';
import { getWorldClock } from '@/lib/time/worldClock';

export const SETTLE_S = 6;
const AHEAD_S = 10;
const STORE_KEY = 'raven-calendar-v1';
const HEX = Math.ceil(GAME_YEAR_DAYS / 4);
const ID = /^[a-z0-9]{4,16}$/;

/** Who checked off a day (counted from the first of Year 1), and when on the shared clock (s). */
interface Claim { day: number; at: number; by: string }

/** `y` the year, `d` its checked days, four to a hex digit, and `c` who checked today and yesterday. */
export interface CalendarWire { y: number; d: string; c?: Array<[day: number, at: number, by: string]> }

/** The day `now` falls on, counted from the first of Year 1. */
function dayCount(now: number): number {
  const { year, dayOfYear } = getWorldClock(now);
  return (year - 1) * GAME_YEAR_DAYS + dayOfYear;
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function pack(days: ReadonlySet<number>): string {
  const nibbles = new Array<number>(HEX).fill(0);
  for (const day of days) nibbles[(day - 1) >> 2] |= 1 << ((day - 1) & 3);
  return nibbles.map((n) => n.toString(16)).join('');
}

/** What someone says of the calendar, or null when it makes no sense or has nothing for this year or yesterday. Days still to come are left out. */
export function decodeCalendar(raw: unknown, now: number): { days: number[]; claims: Claim[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const { y, d, c } = raw as Record<string, unknown>;
  if (typeof d !== 'string' || d.length !== HEX || !/^[0-9a-f]+$/.test(d)) return null;
  const today = getWorldClock(now);
  const count = dayCount(now);
  const claims: Claim[] = [];
  for (const said of Array.isArray(c) ? c.slice(0, 2) : []) {
    if (!Array.isArray(said)) continue;
    const [day, at, by] = said as unknown[];
    if ((day !== count && day !== count - 1) || !isNum(at) || at > now + AHEAD_S || dayCount(at) !== day) continue;
    if (typeof by === 'string' && ID.test(by)) claims.push({ day, at, by });
  }
  if (y !== today.year) return claims.length ? { days: [], claims } : null;
  const days: number[] = [];
  for (let day = 1; day <= today.dayOfYear; day++) if (parseInt(d[(day - 1) >> 2], 16) & (1 << ((day - 1) & 3))) days.push(day);
  return { days, claims };
}

export class CrewCalendar {
  private year = 0;
  private days = new Set<number>();
  /** Who checked today and yesterday, by day. */
  private claims = new Map<number, Claim>();
  /** Your check-offs still to be paid, oldest first. */
  private owed: Array<{ day: number; at: number }> = [];
  /** This device's own mark: random, and nothing to do with who you are. */
  private me = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  /** Goes up whenever the page changes, for whoever draws it. */
  version = 0;

  /** Turn to this year's page, and say which day it is, counted from the first of Year 1. */
  private turn(now: number): number {
    const { year } = getWorldClock(now);
    if (year !== this.year) {
      this.year = year;
      this.days.clear();
      this.version++;
    }
    const today = dayCount(now);
    for (const day of this.claims.keys()) if (day < today - 1) this.claims.delete(day);
    return today;
  }

  /** Check `day` off on this year's page, if it is on it. */
  private mark(day: number): void {
    const ofYear = day - (this.year - 1) * GAME_YEAR_DAYS;
    if (ofYear >= 1 && ofYear <= GAME_YEAR_DAYS) this.days.add(ofYear);
  }

  /** The days (1 to 365) of this year that are checked off. */
  checked(now: number): ReadonlySet<number> {
    this.turn(now);
    return this.days;
  }
  /** Today: still open, checked off by you, or by someone else. */
  today(now: number): 'open' | 'you' | 'crew' {
    const day = this.turn(now);
    if (!this.days.has(getWorldClock(now).dayOfYear)) return 'open';
    return this.claims.get(day)?.by === this.me ? 'you' : 'crew';
  }

  /** Check today off. `paid`: is there a reward in it, with a crewmate aboard? False when somebody already has. */
  check(now: number, paid: boolean): boolean {
    if (this.today(now) !== 'open') return false;
    const day = this.turn(now);
    const at = Math.round(now * 1000) / 1000;
    this.mark(day);
    this.claims.set(day, { day, at, by: this.me });
    if (paid) this.owed.push({ day, at });
    this.changed();
    return true;
  }

  /** Your check-off has stood long enough to be paid: the day it was for, counted from the first of Year 1. Said once. */
  due(now: number): number | null {
    const first = this.owed[0];
    if (!first || now - first.at < SETTLE_S) return null;
    this.owed.shift();
    this.changed();
    return first.day;
  }

  private merge(said: NonNullable<ReturnType<typeof decodeCalendar>>, now: number): void {
    this.turn(now);
    const before = this.days.size;
    said.days.forEach((d) => this.days.add(d));
    let changed = this.days.size !== before;
    for (const theirs of said.claims) {
      const ours = this.claims.get(theirs.day);
      if (ours && (theirs.at > ours.at || (theirs.at === ours.at && theirs.by >= ours.by))) continue;
      this.claims.set(theirs.day, theirs);
      this.mark(theirs.day);
      // Somebody was there first.
      if (theirs.by !== this.me) this.owed = this.owed.filter((o) => o.day !== theirs.day);
      changed = true;
    }
    if (changed) this.changed();
  }

  hear(raw: unknown, now: number): void {
    const said = raw === undefined ? null : decodeCalendar(raw, now);
    if (said) this.merge(said, now);
  }

  wire(now: number): CalendarWire | null {
    this.turn(now);
    return this.days.size || this.claims.size ? this.page() : null;
  }

  private page(): CalendarWire {
    const c = [...this.claims.values()].map(({ day, at, by }): [number, number, string] => [day, at, by]);
    return { y: this.year, d: pack(this.days), ...(c.length && { c }) };
  }

  private changed(): void {
    this.version++;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ me: this.me, owed: this.owed, page: this.page() }));
    } catch { /* storage full or blocked */ }
  }

  /** Pick up the calendar as this device last knew it. */
  recall(now: number): void {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { me?: unknown; owed?: unknown; page?: unknown } | null;
      if (typeof saved?.me === 'string' && ID.test(saved.me)) this.me = saved.me;
      if (Array.isArray(saved?.owed)) {
        this.owed = saved.owed.filter((o): o is { day: number; at: number } => isNum(o?.day) && isNum(o?.at)).map(({ day, at }) => ({ day, at }));
      }
      this.hear(saved?.page, now);
    } catch { /* nothing usable */ }
  }
}
