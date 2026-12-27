/**
 * npcPersistence — throttled IndexedDB snapshots of the villagers' stores.
 *
 * Who lives in the village comes from the shared clock (`villageRoster.ts`),
 * never from here: only what each villager has gathered on this device
 * (water, food, wood…) is saved, by name, under 'stores'.
 *
 * Honors the project core rule: throttled writes (≥ 2.5 m project rule).
 * Uses non-destructive cross-tab upgrade handling — never deletes the
 * existing DB on `VersionError`. Releases before the shared roster kept a
 * village of their own per device under 'roster': its stores are read once
 * where there are no new ones, and the record itself is left as it was.
 */
import type { Npc } from './npcTypes';
import { getInventory, type Inventory } from './npcChemistry';

/** Villager name → its stores. */
export type SavedStores = Record<string, Partial<Inventory>>;

function storesOf(roster: readonly Npc[]): SavedStores {
  return Object.fromEntries(roster.map((n) => [n.name, { ...getInventory(n.id) }]));
}

const DB_NAME = 'swarm-npcs';
const STORE = 'roster';
const STORES_KEY = 'stores';
/** The per-device village of older releases. Read only. */
const OLD_ROSTER_KEY = 'roster';
const VERSION = 1;
const SAVE_THROTTLE_MS = 2.5 * 60 * 1000;

let lastSaveAt = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingRoster: Npc[] | null = null;

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB_NAME, VERSION); } catch { return resolve(null); }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { try { db.close(); } catch { /* noop */ } };
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

async function dbPut(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
  try { db.close(); } catch { /* noop */ }
}

async function dbGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  const out = await new Promise<T | null>((resolve) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => resolve(null);
  });
  try { db.close(); } catch { /* noop */ }
  return out;
}

/** Schedule a throttled save of the villagers' stores. Coalesces bursts. */
export function scheduleNpcStoresSave(roster: Npc[]): void {
  const now = Date.now();
  const elapsed = now - lastSaveAt;
  if (elapsed >= SAVE_THROTTLE_MS) {
    lastSaveAt = now;
    void dbPut(STORES_KEY, storesOf(roster));
    return;
  }
  // Keep the newest roster so the deferred save isn't minutes stale.
  pendingRoster = roster;
  if (saveTimer !== null) return;
  const wait = SAVE_THROTTLE_MS - elapsed;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    lastSaveAt = Date.now();
    const latest = pendingRoster ?? roster;
    pendingRoster = null;
    void dbPut(STORES_KEY, storesOf(latest));
  }, wait);
}

/** Force a save right now (used on visibilitychange / beforeunload). */
export function flushNpcStoresSave(roster: Npc[]): void {
  if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; }
  pendingRoster = null;
  lastSaveAt = Date.now();
  void dbPut(STORES_KEY, storesOf(roster));
}

/** The saved stores by villager name, or null when nothing was saved. */
export async function loadNpcStores(): Promise<SavedStores | null> {
  const stores = await dbGet<SavedStores>(STORES_KEY);
  if (stores) return stores;
  const old = await dbGet<Array<{ name: string; inventory?: Partial<Inventory> }>>(OLD_ROSTER_KEY);
  if (!Array.isArray(old)) return null;
  return Object.fromEntries(old.flatMap((n) => (n.inventory ? [[n.name, n.inventory]] : [])));
}
