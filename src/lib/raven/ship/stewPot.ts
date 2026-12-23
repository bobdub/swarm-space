/**
 * stewPot — the galley's stew pot, one for everyone aboard. Put food from
 * your own bag in, and it is ship's stew that anybody can have for breakfast.
 *
 * Every device keeps how many bowls each person has put in and eaten, and
 * passes the whole tally on in presence (`rk`) while aboard. The counts only
 * go up and the higher one wins, so the pot comes out the same for all,
 * whatever order the news arrives in, and outlasts whoever filled it. It is
 * kept on the device too, and thrown out a day after anyone last touched it.
 */
import { heldFood, spendFood } from '@/lib/brain/life/lifeStore';

export interface PotFood {
  id: string;
  label: string;
  icon: string;
  /** This many of them make `bowls` bowls of stew. */
  needs: number;
  bowls: number;
}
/** What Robert will cook with. A bowl fills you like a grilled fish, so small things go in by the handful. */
export const POT_FOODS: readonly PotFood[] = [
  { id: 'food', label: 'Fruit', icon: '🍎', needs: 4, bowls: 1 },
  { id: 'honey', label: 'Honey', icon: '🍯', needs: 2, bowls: 1 },
  { id: 'egg', label: 'Egg', icon: '🥚', needs: 2, bowls: 1 },
  { id: 'fish', label: 'Fish', icon: '🐟', needs: 1, bowls: 1 },
  { id: 'chicken', label: 'Chicken', icon: '🐔', needs: 1, bowls: 1 },
  { id: 'shark', label: 'Shark', icon: '🦈', needs: 1, bowls: 2 },
  { id: 'cooked_egg', label: 'Fried Egg', icon: '🍳', needs: 2, bowls: 1 },
  { id: 'cooked_fish', label: 'Grilled Fish', icon: '🍢', needs: 1, bowls: 1 },
  { id: 'cooked_chicken', label: 'Roast Chicken', icon: '🍗', needs: 1, bowls: 1 },
  { id: 'cooked_shark', label: 'Shark Steak', icon: '🥩', needs: 1, bowls: 2 },
];
export const POT_MAX_BOWLS = 60;
const KEEP_S = 24 * 60 * 60;
const AHEAD_S = 10;
const COUNT_MAX = 9999;
const PEOPLE_MAX = 64;
const STORE_KEY = 'raven-stew-v1';

/** Bowls put in, bowls eaten, and when (shared clock, s). */
type Tally = [given: number, eaten: number, at: number];
export type PotWire = Record<string, Tally>;

const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= COUNT_MAX;

export function decodePot(raw: unknown, now: number): PotWire | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entries = Object.entries(raw);
  if (entries.length > PEOPLE_MAX) return null;
  const out: PotWire = {};
  for (const [id, t] of entries) {
    if (!/^[a-z0-9]{4,16}$/.test(id) || !Array.isArray(t) || !isCount(t[0]) || !isCount(t[1])) return null;
    if (typeof t[2] !== 'number' || !(t[2] >= 0 && t[2] <= now + AHEAD_S)) return null;
    out[id] = [t[0], t[1], t[2]];
  }
  return out;
}

export class StewPot {
  private tally = new Map<string, Tally>();
  /** This device's own line in the tally: random, and nothing to do with who you are. */
  private me = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  private listeners = new Set<() => void>();

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  private net(): number {
    let n = 0;
    for (const [given, eaten] of this.tally.values()) n += given - eaten;
    return n;
  }
  bowls = (): number => Math.max(0, this.net());

  wire = (): PotWire | null => (this.tally.size ? Object.fromEntries(this.tally) : null);

  /** Pick up the pot as this device last knew it. */
  recall(now: number): void {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { me?: unknown; tally?: unknown } | null;
      const tally = decodePot(saved?.tally, now);
      if (typeof saved?.me === 'string' && /^[a-z0-9]{4,16}$/.test(saved.me)) this.me = saved.me;
      if (tally) this.merge(tally);
      this.expire(now);
    } catch { /* nothing usable */ }
  }

  private save(): void {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ me: this.me, tally: this.wire() ?? {} })); } catch { /* storage full or blocked */ }
    this.listeners.forEach((fn) => fn());
  }

  private merge(from: PotWire): boolean {
    let changed = false;
    for (const [id, [given, eaten, at]] of Object.entries(from)) {
      const old = this.tally.get(id);
      if (old && old[0] >= given && old[1] >= eaten && old[2] >= at) continue;
      if (!old && this.tally.size >= PEOPLE_MAX) continue;
      this.tally.set(id, old ? [Math.max(old[0], given), Math.max(old[1], eaten), Math.max(old[2], at)] : [given, eaten, at]);
      changed = true;
    }
    return changed;
  }

  private last = (tally: Iterable<Tally>): number => Math.max(0, ...[...tally].map((t) => t[2]));

  /** A day untouched: whatever is left is thrown out, for everyone at once. */
  private expire(now: number): void {
    if (this.tally.size && now - this.last(this.tally.values()) > KEEP_S) {
      this.tally.clear();
      this.save();
    }
  }

  hear(raw: unknown, now: number): void {
    if (raw === undefined) return;
    const said = decodePot(raw, now);
    if (!said || now - this.last(Object.values(said)) > KEEP_S) return;
    this.expire(now);
    if (this.merge(said)) this.save();
  }

  private count(given: number, eaten: number, now: number): void {
    const [g, e] = this.tally.get(this.me) ?? [0, 0];
    this.tally.set(this.me, [g + given, e + eaten, Math.round(now)]);
    this.save();
  }

  /** Put food from your bag in. Returns the bowls it made: 0 when you have not enough, or there is no room. */
  share(foodId: string, now: number): number {
    const food = POT_FOODS.find((f) => f.id === foodId);
    this.expire(now);
    if (!food || this.bowls() + food.bowls > POT_MAX_BOWLS || !this.hasLine()) return 0;
    if (heldFood(food.id) < food.needs || !spendFood(food.id, food.needs)) return 0;
    // Two people may have had the last bowl at the same moment: that debt is not yours.
    this.count(food.bowls + Math.max(0, -this.net()), 0, now);
    return food.bowls;
  }

  /** Is there a line in the tally for you, or room for one? One too many and nobody would take the tally at all. */
  hasLine = (): boolean => this.tally.has(this.me) || this.tally.size < PEOPLE_MAX;

  /** Is there a bowl for you now? Ask before feeding anyone: a pot left for a day is thrown out first. */
  canServe(now: number): boolean {
    this.expire(now);
    return this.bowls() > 0 && this.hasLine();
  }

  /** Take a bowl out. */
  serve(now: number): boolean {
    if (!this.canServe(now)) return false;
    this.count(0, 1, now);
    return true;
  }
}
