/**
 * Peers this device was disconnected from on purpose.
 *
 * Closing the channel was all a Disconnect did, so both sides redialed within
 * seconds. The choice is kept here, across reloads:
 *
 *   - `me`: the person here pressed Disconnect. Nothing dials the peer and
 *     their dials are refused until the person connects again.
 *   - `them`: the peer said that they disconnected us. Nothing dials them by
 *     itself; the person may still try, and a channel they open to us ends it.
 */
import { linkOpenedAfter } from './linkVisit';

export const KEPT_APART_KEY = 'swarm-mesh-kept-apart';

/** Who is asking for a dial: the person now, a link they opened, or the app by itself. */
export type DialIntent = 'person' | 'link' | 'auto';

type Entry = { by: 'me' | 'them'; at: number };

export class KeptApart {
  private entries = new Map<string, Entry>();

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEPT_APART_KEY) ?? '[]') as unknown;
      if (!Array.isArray(saved)) return;
      for (const row of saved) {
        if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
        const { by, at } = (row[1] ?? {}) as Partial<Entry>;
        if ((by === 'me' || by === 'them') && typeof at === 'number') this.entries.set(row[0], { by, at });
      }
    } catch { /* nothing readable: nobody is kept apart */ }
  }

  private save(): void {
    try { localStorage.setItem(KEPT_APART_KEY, JSON.stringify([...this.entries])); } catch { /* ignore */ }
  }

  /** Kept apart by either side: no dial of the app's own. */
  has(peerId: string): boolean {
    return this.entries.has(peerId);
  }

  /** The person here disconnected them: refuse their dials too. */
  byMe(peerId: string): boolean {
    return this.entries.get(peerId)?.by === 'me';
  }

  /** They disconnected us, and did so before `t`. */
  byThemBefore(peerId: string, t: number): boolean {
    const entry = this.entries.get(peerId);
    return entry?.by === 'them' && entry.at < t;
  }

  add(peerId: string, by: Entry['by'], at: number): void {
    // Our own choice outlasts theirs.
    if (by === 'them' && this.byMe(peerId)) return;
    this.entries.set(peerId, { by, at });
    this.save();
  }

  delete(peerId: string): void {
    if (this.entries.delete(peerId)) this.save();
  }

  /**
   * May this dial go out? A person's own wish ends our side of it for good, as
   * does a link they opened since. Theirs ends only when a channel opens.
   */
  allows(peerId: string, intent: DialIntent): boolean {
    const entry = this.entries.get(peerId);
    if (!entry) return true;
    if (intent === 'auto' || (intent === 'link' && !linkOpenedAfter(entry.at))) return false;
    if (entry.by === 'me') this.delete(peerId);
    return true;
  }
}
