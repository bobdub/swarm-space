/**
 * accountRecords — the small records an account keeps, the same on each of its devices.
 *
 * Friends and blocks, favourites, tasks and the rest (`recordKinds.ts`) live
 * in stores that know nothing of other devices. Instead of teaching each of
 * them, this keeps a note beside them of what every record looked like and
 * when it last changed. A record that differs from its note was edited here;
 * one that is gone was deleted here. The newest edit wins, and a deletion is
 * an edit like any other.
 *
 * The notes sit in the same database as the records, so wiping the browser
 * takes both and never reads as deleting everything.
 */
import { get, put } from '@/lib/store';
import { networkNow } from '@/lib/time/networkClock';
import { canonicalJson } from '@/lib/utils/canonicalJson';
import { RECORD_KINDS, type RecordKind } from './recordKinds';

/** One record as sent to another device; no `value` when it was deleted. */
export interface SentRecord { kind: string; id: string; at: number; value?: unknown; /** A print of the value, to tell what a device already holds. */ look: string | null }

interface Note { at: number; /** What it looked like; null once deleted. */ look: string | null }
type Notes = Record<string, Record<string, Note>>;

/** Undated records from before this: anything with a date is newer. */
const UNDATED = 1;
const GONE_KEPT_MS = 365 * 24 * 60 * 60 * 1000;
/** A date further ahead than this is a wrong clock, not a newer edit. */
const MAX_AHEAD_MS = 10 * 60 * 1000;
const notesKey = (userId: string) => `account-records:${userId}`;

/** A short print of a record (53-bit cyrb). */
function lookOf(value: unknown): string {
  // As it reads after a trip over the wire, where empty fields are dropped.
  const text = canonicalJson(JSON.parse(JSON.stringify(value)));
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** One tab at a time: two reading the same notes would undo each other. */
function alone<T>(userId: string, work: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request(notesKey(userId), work) as Promise<T>
    : work();
}

interface Held { notes: Notes; values: Map<string, Map<string, unknown>> }

/** Everything held now, with the notes brought up to date. */
async function look(userId: string, kinds: RecordKind[]): Promise<Held> {
  const saved = (await get<{ k: string; v: Notes }>('meta', notesKey(userId)))?.v ?? {};
  const notes: Notes = {};
  const values: Held['values'] = new Map();
  const now = networkNow();
  for (const kind of kinds) {
    const held = await kind.read(userId);
    values.set(kind.name, held ?? new Map());
    // Storage that isn't there was cleared, not edited: start its notes afresh.
    const was = held ? saved[kind.name] ?? {} : {};
    const is: Record<string, Note> = Object.create(null);
    for (const [id, value] of held ?? []) {
      if (value === undefined) {
        // Can't be told yet: as it was last seen, until it can.
        if (was[id]) is[id] = was[id];
        continue;
      }
      const seen = kind.look?.(value) ?? lookOf(value);
      const note = was[id];
      const dated = Math.min(kind.at?.(value) || 0, now);
      if (!note) is[id] = { at: dated || UNDATED, look: seen };
      else if (note.look === seen) is[id] = note;
      else if (kind.ownDate) is[id] = { at: dated || UNDATED, look: seen };
      else is[id] = { at: dated > note.at ? dated : Math.max(note.at + 1, now), look: seen };
    }
    for (const [id, note] of Object.entries(was)) {
      if (is[id] || kind.keeps) continue;
      const gone = note.look === null ? note : { at: Math.max(note.at + 1, now), look: null };
      if (gone.at > now - GONE_KEPT_MS) is[id] = gone;
    }
    notes[kind.name] = is;
  }
  if (canonicalJson(notes) !== canonicalJson(saved)) await put('meta', { k: notesKey(userId), v: notes });
  return { notes, values };
}

/** Held here, but it can't be told yet what it is. */
const waits = (held: Map<string, unknown>, id: string) => held.has(id) && held.get(id) === undefined;

/** Every record of this account, deleted ones included, but for those that have to wait. */
export function accountRecords(userId: string, kinds = RECORD_KINDS): Promise<SentRecord[]> {
  return alone(userId, async () => {
    const { notes, values } = await look(userId, kinds);
    return kinds.flatMap(({ name }) => Object.entries(notes[name]).filter(([id]) => !waits(values.get(name)!, id)).map(([id, note]) => ({
      kind: name, id, at: note.at, look: note.look, ...(note.look === null ? {} : { value: values.get(name)!.get(id) }),
    })));
  });
}

function readSent(raw: unknown): SentRecord[] {
  if (!Array.isArray(raw)) return [];
  return (raw as (Partial<SentRecord> | null)[]).filter((r): r is SentRecord => !!r
    && typeof r.kind === 'string' && typeof r.id === 'string' && r.id.length > 0 && r.id.length <= 300 && r.id !== '__proto__'
    && Number.isFinite(r.at) && r.at! > 0);
}

/** Take over what is newer on another device of this account. Returns whether anything changed. */
export function acceptAccountRecords(userId: string, raw: unknown, kinds = RECORD_KINDS): Promise<boolean> {
  const sent = readSent(raw);
  if (sent.length === 0) return Promise.resolve(false);
  return alone(userId, async () => {
    const { notes, values } = await look(userId, kinds);
    const latest = networkNow() + MAX_AHEAD_MS;
    const written = new Map<RecordKind, SentRecord[]>();
    for (const record of sent) {
      const kind = kinds.find((k) => k.name === record.kind);
      if (!kind || record.at > latest) continue;
      const gone = record.value === undefined || record.value === null;
      if (gone && kind.keeps) continue;
      if (gone ? waits(values.get(kind.name)!, record.id) : !kind.valid(userId, record.id, record.value)) continue;
      const mine = notes[kind.name][record.id];
      const here = values.get(kind.name)!.get(record.id);
      const seen = gone ? null : kind.look?.(record.value) ?? lookOf(record.value);
      if (mine?.look === seen) {
        if (record.at > mine.at) mine.at = record.at;
        continue;
      }
      const theirsWins = !mine || record.at > mine.at || (record.at === mine.at && (seen ?? '') > (mine.look ?? ''));
      let next = theirsWins ? record.value : here;
      if (kind.join && !gone && here !== undefined) next = theirsWins ? kind.join(record.value, here) : kind.join(here, record.value);
      if (gone && here === undefined && theirsWins) {
        // Never held here, but a device that was away may still bring it.
        notes[kind.name][record.id] = { at: record.at, look: null };
        continue;
      }
      if (next === here) continue;
      await kind.write(userId, record.id, next ?? null, here);
      written.set(kind, [...(written.get(kind) ?? []), { ...record, at: Math.max(record.at, mine?.at ?? 0) }]);
    }
    for (const [kind, records] of written) {
      // Noted as it was stored: a store may keep a detail of its own.
      const held = (await kind.read(userId)) ?? new Map<string, unknown>();
      for (const { id, at, value } of records) {
        const stored = held.get(id);
        const gone = value === undefined || value === null;
        if (stored === undefined) {
          if (gone) notes[kind.name][id] = { at, look: null };
          continue;
        }
        // Something of both: newer than either, so the other device takes it too.
        const seen = kind.look?.(stored) ?? lookOf(stored);
        const joined = gone || seen !== (kind.look?.(value) ?? lookOf(value));
        notes[kind.name][id] = { at: joined ? at + 1 : at, look: seen };
      }
      kind.changed?.();
    }
    await put('meta', { k: notesKey(userId), v: notes });
    return written.size > 0;
  });
}
