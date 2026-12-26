/**
 * pendingBuildsStore — staged ghosts waiting to be built.
 *
 * A staged ghost is a *local, private* intent: only its owner sees it, it
 * goes to nobody but their own devices (`account/recordKinds.ts`), and it
 * holds no field body. When the owner finishes
 * the press-and-hold, the completion path calls
 * `getBuilderBlockEngine().placeBlock(...)` via `placePrefabAtHit` — still
 * the single writer to the lattice — and the pending record is dropped.
 *
 * Position is stored as a unit direction in its world's own frame plus a vertical
 * offset, exactly like placements, so a staged ghost stays glued to the
 * turning planet instead of drifting in world space.
 *
 * Throttled IDB writes per the project browser-performance rule.
 */
import type { Vec3 } from '@/lib/brain/earth';
import type { LandWorldId } from '@/lib/brain/worldGround';
import { ownsPendingBuild } from '@/lib/world/buildOwnership';

const DB_NAME = 'swarm-pending-builds';
const STORE = 'pending';
const DB_VERSION = 1;
const KEY = 'local';

export interface PendingBuild {
  ownerId?: string;
  universeKey?: string;
  id: string;
  prefabId: string;
  /** Unit direction of the ground cell under the ghost, in its world's frame (Earth-local on the Earth). */
  localDir: Vec3;
  /** The world it waits on, when that is not the Earth. */
  world?: LandWorldId;
  /** Yaw around the local surface normal, radians. */
  yaw: number;
  /** Vertical stack offset above the local surface, metres. */
  upOffset: number;
  createdAt: number;
}

type Listener = (list: PendingBuild[]) => void;

const items = new Map<string, PendingBuild>();
const listeners = new Set<Listener>();
let hydrated = false;
let writeTimer: number | null = null;
/** Changes not stored yet; null for one taken away. */
const dirty = new Map<string, PendingBuild | null>();
let tabs: BroadcastChannel | null | undefined;

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch { return resolve(null); }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      // Non-destructive cross-tab upgrade per project rule.
      db.onversionchange = () => { try { db.close(); } catch { /* noop */ } };
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

async function atStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, held: PendingBuild[] | undefined) => T): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  const done = await new Promise<T | undefined>((resolve) => {
    let out: T | undefined;
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    const req = store.get(KEY);
    req.onsuccess = () => { out = work(store, Array.isArray(req.result) ? req.result as PendingBuild[] : undefined); };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => resolve(undefined);
    tx.onabort = () => resolve(undefined);
  });
  try { db.close(); } catch { /* noop */ }
  return done;
}

/** Put the changes made here among what is stored, which another tab may have added to. */
async function flush(): Promise<void> {
  if (writeTimer !== null) { clearTimeout(writeTimer); writeTimer = null; }
  const changes = [...dirty];
  if (changes.length === 0) return;
  const stored = await atStore('readwrite', (store, held) => {
    const all = new Map((held ?? []).map((rec) => [rec.id, rec]));
    for (const [id, rec] of changes) { if (rec) all.set(id, rec); else all.delete(id); }
    store.put([...all.values()], KEY);
    return true;
  });
  if (!stored) return;
  for (const [id, rec] of changes) if (dirty.get(id) === rec) dirty.delete(id);
  try { channel()?.postMessage(''); } catch { /* closed */ }
}

/** Show what is stored, with the changes made here on top. */
function show(stored: PendingBuild[]): void {
  items.clear();
  for (const rec of stored) if (rec && typeof rec.id === 'string' && Array.isArray(rec.localDir)) items.set(rec.id, rec);
  for (const [id, rec] of dirty) { if (rec) items.set(id, rec); else items.delete(id); }
  notify();
}

/** Tells this browser's other tabs that something was stored. */
function channel(): BroadcastChannel | null {
  if (tabs === undefined) {
    try {
      tabs = new BroadcastChannel(DB_NAME);
      tabs.onmessage = () => { if (hydrated) void atStore('readonly', (_s, held) => held ?? []).then((held) => { if (held) show(held); }); };
    } catch { tabs = null; }
  }
  return tabs;
}

function change(id: string, rec: PendingBuild | null): void {
  if (rec) items.set(id, rec); else items.delete(id);
  dirty.set(id, rec);
  if (writeTimer === null) {
    const timer = typeof window !== 'undefined' ? window.setTimeout : setTimeout;
    writeTimer = timer(() => { writeTimer = null; void flush(); }, 1200) as unknown as number;
  }
  notify();
}

/** This member's ghosts, for their other devices; null when none were ever stored here. */
export async function pendingBuildsOf(ownerId: string): Promise<PendingBuild[] | null> {
  await hydratePendingBuilds();
  await flush();
  const held = await atStore('readonly', (_store, all) => all ?? null);
  return held?.filter((rec) => rec.ownerId === ownerId) ?? null;
}

/** A ghost staged, moved, built or cleared away on another of the member's devices. */
export async function takePendingBuild(id: string, rec: PendingBuild | null): Promise<void> {
  change(id, rec);
  await flush();
}

function notify(): void {
  const snap = listPendingBuilds();
  for (const fn of listeners) {
    try { fn(snap); } catch { /* noop */ }
  }
}

export function listPendingBuilds(): PendingBuild[] {
  return [...items.values()].sort((a, b) => a.createdAt - b.createdAt);
}

export function getPendingBuild(id: string): PendingBuild | undefined {
  return items.get(id);
}

export function stagePendingBuild(
  input: Omit<PendingBuild, 'id' | 'createdAt'> & { id?: string; ownerId: string; universeKey: string },
): PendingBuild {
  const rec: PendingBuild = {
    ownerId: input.ownerId,
    universeKey: input.universeKey,
    id: input.id ?? `pending:${input.prefabId}:${Date.now().toString(36)}:${Math.floor(Math.random() * 1e6).toString(36)}`,
    prefabId: input.prefabId,
    localDir: input.localDir,
    ...(input.world && input.world !== 'earth' ? { world: input.world } : null),
    yaw: input.yaw ?? 0,
    upOffset: input.upOffset ?? 0,
    createdAt: Date.now(),
  };
  change(rec.id, rec);
  return rec;
}

export function updatePendingBuild(id: string, patch: Partial<Pick<PendingBuild, 'localDir' | 'yaw' | 'upOffset'>>, actorId: string, universeKey: string): void {
  const cur = items.get(id);
  if (!cur || !ownsPendingBuild(cur, actorId, universeKey)) return;
  change(id, { ...cur, ...patch });
}

export function removePendingBuild(id: string, actorId: string, universeKey: string): void {
  const cur = items.get(id);
  if (!cur || !ownsPendingBuild(cur, actorId, universeKey)) return;
  change(id, null);
}

export function subscribePendingBuilds(fn: Listener): () => void {
  listeners.add(fn);
  try { fn(listPendingBuilds()); } catch { /* noop */ }
  return () => { listeners.delete(fn); };
}

export async function hydratePendingBuilds(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  channel();
  show(await atStore('readonly', (_store, held) => held) ?? []);
}

export function _resetPendingBuildsForTest(): void {
  if (writeTimer !== null) clearTimeout(writeTimer);
  writeTimer = null;
  items.clear();
  dirty.clear();
  listeners.clear();
  hydrated = false;
}
