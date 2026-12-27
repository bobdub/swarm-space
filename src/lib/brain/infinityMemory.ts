/**
 * Infinity Memory — passive piggyback store.
 *
 * Collects text that ALREADY reached this device (local posts, posts synced
 * from peers, comments, Brain chat). It never initiates mesh traffic.
 * Writes are queued and flushed in idle time so connection and render paths
 * are untouched. Own IndexedDB database; never touches user data stores.
 */

import { holdNpcLine, isNpcEcho } from './npc/talk/echo';

/** What people wrote. */
export type HumanMemoryKind = 'post' | 'comment' | 'chat';
/** `npc`: a villager's own line, tagged where it is made, so nothing learns it as somebody's words. */
export type MemoryKind = HumanMemoryKind | 'npc';

export interface MemoryPiece {
  id: string;
  kind: MemoryKind;
  text: string;
  ts: number;
  authorHash: string;
  /** True when the text was already fed to the learner live. */
  learned?: boolean;
  /**
   * True when the author was not shy (stamped `infinityLearn`). Pieces stored
   * before consent stamps existed lack it and are never learned or linked.
   */
  consented?: boolean;
}

export const MEMORY_MAX_PIECES = 2000;
/** Villagers' lines kept, apart from people's: they never push a person's words out. */
export const NPC_MAX_PIECES = 200;
export const MEMORY_MAX_TEXT = 1000;
const DB_NAME = 'infinity-memory';
const STORE = 'pieces';
const FLUSH_DELAY_MS = 5000;

/** Short, non-reversible-at-a-glance author tag (FNV-1a). */
export function hashAuthor(author: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < author.length; i++) {
    h ^= author.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** `consented` is required: callers store only items whose author was not shy. */
export interface MemoryInput { id: string; kind: HumanMemoryKind; text: string; author?: string; ts?: number; learned?: boolean; consented: true }

export function toPiece(input: MemoryInput): MemoryPiece | null {
  const text = (input.text ?? '').trim();
  if (!input.id || text.length < 2) return null;
  return {
    id: input.id,
    kind: input.kind,
    text: text.slice(0, MEMORY_MAX_TEXT),
    ts: input.ts ?? Date.now(),
    authorHash: hashAuthor(input.author ?? 'anon'),
    learned: Boolean(input.learned),
    consented: input.consented === true,
  };
}

/**
 * A villager's line as it is stored: never `learned` and never `consented`,
 * which every reader that feeds the learner asks for, older releases included.
 */
export function toNpcPiece(input: { id: string; npcId: string; text: string; ts?: number }): MemoryPiece | null {
  const piece = toPiece({ id: `npc:${input.id}`, kind: 'chat', text: input.text, author: input.npcId, ts: input.ts, consented: true });
  return piece && { ...piece, kind: 'npc', learned: false, consented: false };
}

type Aged = { id: string; ts: number; kind?: MemoryKind };
const oldestBeyond = (pieces: Aged[], max: number): string[] =>
  (pieces.length <= max ? [] : [...pieces].sort((a, b) => a.ts - b.ts).slice(0, pieces.length - max).map((p) => p.id));

/** Keep the newest `max` pieces, villagers' lines counted apart; returns ids to evict. */
export function selectEvictions(pieces: Aged[], max = MEMORY_MAX_PIECES): string[] {
  return [
    ...oldestBeyond(pieces.filter((p) => p.kind !== 'npc'), max),
    ...oldestBeyond(pieces.filter((p) => p.kind === 'npc'), NPC_MAX_PIECES),
  ];
}

/** Private content (walled / paywalled / encrypted) never enters memory. */
export function isPrivatePost(post: Record<string, unknown>): boolean {
  return Boolean(
    post.walled || post.isWalled || post.paywall || post.paywalled || post.encrypted ||
    post.walledCoinId || post.unlockFee || post.visibility === 'private',
  );
}

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' }).createIndex('ts', 'ts');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { /* wait; never delete */ };
  });
  return dbPromise;
}

const queue = new Map<string, MemoryPiece>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const run = () => { void flushMemory(); };
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
    if (ric) ric(run, { timeout: 10000 }); else run();
  }, FLUSH_DELAY_MS);
}

export function enqueueMemory(input: MemoryInput): void {
  if (isNpcEcho(input.text ?? '')) return;
  enqueue(() => toPiece(input));
}

/** Store what a villager said, tagged as such. */
export function rememberNpcLine(input: { id: string; npcId: string; text: string; ts?: number }): void {
  holdNpcLine(input.text);
  enqueue(() => toNpcPiece(input));
}

/** Hold the villagers' lines stored here, so what repeats them is known after a reload. */
export async function recallNpcLines(): Promise<void> {
  for (const p of (await readNpcLines()).reverse()) holdNpcLine(p.text);
}

function enqueue(make: () => MemoryPiece | null): void {
  try {
    if (typeof indexedDB === 'undefined') return;
    const piece = make();
    if (!piece) return;
    const prev = queue.get(piece.id);
    if (prev?.learned) piece.learned = true;
    queue.set(piece.id, piece);
    scheduleFlush();
  } catch { /* passive — never throw into callers */ }
}

export async function flushMemory(): Promise<void> {
  if (queue.size === 0) return;
  const batch = [...queue.values()];
  queue.clear();
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const p of batch) store.put(p);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const all = await readAllKeys(db);
    const evict = selectEvictions(all);
    if (evict.length) {
      const tx = db.transaction(STORE, 'readwrite');
      for (const id of evict) tx.objectStore(STORE).delete(id);
    }
  } catch { /* best effort */ }
}

function readAllKeys(db: IDBDatabase): Promise<Aged[]> {
  return new Promise((resolve) => {
    const out: Aged[] = [];
    const req = db.transaction(STORE).objectStore(STORE).index('ts').openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return resolve(out);
      const v = c.value as MemoryPiece;
      out.push({ id: v.id, ts: v.ts, kind: v.kind });
      c.continue();
    };
    req.onerror = () => resolve(out);
  });
}

/** Read the newest pieces people wrote (for Phase 2 learning). Villagers' lines are left out. */
export function readMemory(limit = 500): Promise<MemoryPiece[]> {
  return readNewest(limit, (p) => p.kind !== 'npc');
}

/** The newest lines villagers said here. */
export function readNpcLines(limit = NPC_MAX_PIECES): Promise<MemoryPiece[]> {
  return readNewest(limit, (p) => p.kind === 'npc');
}

async function readNewest(limit: number, wanted: (p: MemoryPiece) => boolean): Promise<MemoryPiece[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const out: MemoryPiece[] = [];
      const req = db.transaction(STORE).objectStore(STORE).index('ts').openCursor(null, 'prev');
      req.onsuccess = () => {
        const c = req.result;
        if (!c || out.length >= limit) return resolve(out);
        if (wanted(c.value as MemoryPiece)) out.push(c.value as MemoryPiece);
        c.continue();
      };
      req.onerror = () => resolve(out);
    });
  } catch {
    return [];
  }
}

/** Oldest pieces people wrote strictly newer than `afterTs`, ascending (for paging forward). */
export async function readMemorySince(afterTs: number, limit = 200): Promise<MemoryPiece[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const out: MemoryPiece[] = [];
      const range = IDBKeyRange.lowerBound(afterTs, true);
      const req = db.transaction(STORE).objectStore(STORE).index('ts').openCursor(range, 'next');
      req.onsuccess = () => {
        const c = req.result;
        if (!c || out.length >= limit) return resolve(out);
        if ((c.value as MemoryPiece).kind !== 'npc') out.push(c.value as MemoryPiece);
        c.continue();
      };
      req.onerror = () => resolve(out);
    });
  } catch {
    return [];
  }
}

/** Mark pieces as learned so they are never re-ingested. */
export async function markLearned(ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const id of ids) {
        const r = store.get(id);
        r.onsuccess = () => { const v = r.result as MemoryPiece | undefined; if (v) { v.learned = true; store.put(v); } };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch { /* best effort */ }
}

/** True if the id is already stored (used by backfill to avoid rewrites). */
export async function hasMemory(ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE);
      const store = tx.objectStore(STORE);
      for (const id of ids) {
        const r = store.getKey(id);
        r.onsuccess = () => { if (r.result !== undefined) found.add(id); };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch { /* ignore */ }
  return found;
}
