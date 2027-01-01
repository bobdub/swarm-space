/**
 * crewNews — who came aboard and who left, told once it has settled. A shaky
 * connection takes a crewmate off this device's ship and puts them back again
 * and again, so a change is news only when it has lasted `SETTLE_MS`.
 */

/** A crewmate must be gone, or back, this long (ms) before it is told. */
export const SETTLE_MS = 5000;

export interface CrewChange { id: string; came: boolean }

export class CrewNews {
  /** Who is aboard as far as the player has been told. Null: not aboard yet. */
  private told: Set<string> | null = null;
  /** Who differs from that, and since when (ms). */
  private since = new Map<string, number>();
  private offSince: number | null = null;

  /** The others aboard now, or null while the player is not aboard. Returns what has settled since. */
  look(ids: readonly string[] | null, now: number): CrewChange[] {
    if (!ids) {
      // The player's own place can flicker too: what was told stands until they have really left.
      this.offSince ??= now;
      if (now - this.offSince >= SETTLE_MS) {
        this.told = null;
        this.since.clear();
      }
      return [];
    }
    this.offSince = null;
    const here = new Set(ids);
    const told = (this.told ??= new Set(ids));
    const news: CrewChange[] = [];
    for (const id of new Set([...here, ...told, ...this.since.keys()])) {
      const came = here.has(id);
      if (came === told.has(id)) {
        this.since.delete(id);
        continue;
      }
      const since = this.since.get(id) ?? now;
      this.since.set(id, since);
      if (now - since < SETTLE_MS) continue;
      this.since.delete(id);
      if (came) told.add(id);
      else told.delete(id);
      news.push({ id, came });
    }
    return news;
  }
}

/**
 * The same patience for anything else aboard that changes: who flies her, her
 * autopilot, her anchor, who is a ghost. Each has a key and a value.
 */
export class SettledNews {
  private told = new Map<string, unknown>();
  private waiting = new Map<string, { value: unknown; text: string | null; since: number }>();
  private offSince: number | null = null;

  /**
   * What to tell now, if anything. `say` is asked once, as the change begins, with the value last told; null is a change
   * that needs no words. The first value seen is not news, unless it differs from `usual`.
   */
  see<T>(key: string, value: T, now: number, say: (was: T) => string | null, usual: T = value): string | null {
    this.offSince = null;
    if (!this.told.has(key)) this.told.set(key, usual);
    const was = this.told.get(key) as T;
    if (value === was) {
      this.waiting.delete(key);
      return null;
    }
    let w = this.waiting.get(key);
    if (!w || w.value !== value) this.waiting.set(key, (w = { value, text: say(was), since: now }));
    if (now - w.since < SETTLE_MS) return null;
    this.waiting.delete(key);
    this.told.set(key, value);
    return w.text;
  }

  /** The player is not aboard: after a while, what was told no longer counts. */
  away(now: number): void {
    this.offSince ??= now;
    if (now - this.offSince < SETTLE_MS) return;
    this.told.clear();
    this.waiting.clear();
  }
}
