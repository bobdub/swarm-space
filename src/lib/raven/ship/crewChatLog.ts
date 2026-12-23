/**
 * What you and the crew have written to each other, and what they learned from
 * it. One per account, on this device: it is kept as a record of its own in
 * the voyage's encrypted save (`../save.ts`), under its own key, and is never
 * posted, synced or fed to Infinity. A guest's chat lasts for the visit.
 */
import { SaveError, deleteVoyage, readVoyage, savesSupported, writeVoyage } from '../save';
import type { CrewId } from '../talk';
import { localDay, startVoyage, type Voyage } from '../voyage';
import { knowNothing, learn, type ChatLine, type Known, type Lesson } from './crewChat';

/** Lines kept with each of them. */
export const MAX_LINES = 80;

export interface CrewChats {
  lines: Partial<Record<CrewId, ChatLine[]>>;
  known: Known;
}
const empty = (): CrewChats => ({ lines: {}, known: knowNothing() });

/** The save holds voyages; the chat travels in one that is otherwise unused. */
type ChatSave = Voyage & { crewChats?: CrewChats };
const recordOf = (owner: string) => `${owner}#crew-chat`;

interface Entry { who: CrewId; lines: ChatLine[]; lessons: Lesson[] }
const add = (c: CrewChats, { who, lines, lessons }: Entry): CrewChats => ({
  lines: { ...c.lines, [who]: [...(c.lines[who] ?? []), ...lines].slice(-MAX_LINES) },
  known: lessons.reduce(learn, c.known),
});

export class CrewChatLog {
  private state: CrewChats = empty();
  /** Said, not yet saved. */
  private pending: Entry[] = [];
  private revision = 0;
  private listeners = new Set<() => void>();
  private work: Promise<void>;
  /** Bumped by `forget`, so nothing under way brings it back. */
  private life = 0;
  private open = false;

  constructor(private readonly owner: string | null) {
    if (owner === null || !savesSupported()) { this.open = true; this.work = Promise.resolve(); return; }
    this.work = this.load();
  }

  get = (): CrewChats => this.state;
  /** False until what was said before has been read. */
  ready = (): boolean => this.open;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  /** Everything said so far has been written, or could not be. */
  settled = (): Promise<void> => this.work;

  say(who: CrewId, lines: ChatLine[], lessons: Lesson[] = []): void {
    const entry = { who, lines, lessons };
    this.show(add(this.state, entry));
    if (this.owner === null || !savesSupported()) return;
    this.pending.push(entry);
    this.work = this.work.then(() => this.save());
  }

  /** Part of "reset my voyage": every chat and all they learned from it. */
  async forget(): Promise<void> {
    this.life++;
    this.pending = [];
    this.show(empty());
    if (this.owner === null || !savesSupported()) return;
    const owner = recordOf(this.owner);
    this.work = this.work.then(async () => {
      this.pending = [];
      await deleteVoyage(owner);
      this.revision = 0;
    });
    const erased = this.work;
    this.work = erased.catch(() => undefined);
    await erased;
  }

  private show(next: CrewChats): void {
    this.state = next;
    this.listeners.forEach((fn) => fn());
  }

  private async load(): Promise<void> {
    const life = this.life;
    try {
      const saved = await this.read();
      if (life === this.life) this.show(this.pending.reduce(add, saved));
    } catch { /* locked or unreadable: this visit's chat only, and the record is left as it is */ }
    this.open = true;
    this.listeners.forEach((fn) => fn());
  }

  private async read(): Promise<CrewChats> {
    const stored = await readVoyage(recordOf(this.owner!));
    this.revision = stored?.revision ?? 0;
    const chats = (stored?.value as ChatSave | undefined)?.crewChats;
    return chats ? { lines: chats.lines ?? {}, known: { ...knowNothing(), ...chats.known } } : empty();
  }

  private async save(): Promise<void> {
    for (let tries = 0; this.pending.length && tries < 5; tries++) {
      const count = this.pending.length;
      const life = this.life;
      const value: ChatSave = { ...startVoyage(localDay(new Date())), crewChats: this.state };
      try {
        this.revision = await writeVoyage(recordOf(this.owner!), value, this.revision);
        if (life === this.life) this.pending.splice(0, count);
        return;
      } catch (e) {
        if (!(e instanceof SaveError) || e.code !== 'stale') return; // kept for the visit, tried again with the next line
        // Another tab wrote first: put ours on top of theirs.
        try {
          const theirs = await this.read();
          if (life === this.life) this.show(this.pending.reduce(add, theirs));
        } catch { return; }
      }
    }
  }
}
