/**
 * burnVaultStore — this device's record of content retired to the Burn Vault.
 *
 * Keyed by content hash (file id or torrent manifest id). While listed, the
 * content is not enrolled into a peer vault again and the mesh neither pulls
 * nor seeds it. Device-local, like Stop Support and Delete Sync.
 *
 * Storage: its own IndexedDB database (`swarm-burn-vault`) is the durable
 * record; a localStorage mirror lets the mesh check synchronously.
 */
import { networkScoped } from "@/lib/blockchain/network";
import { useSyncExternalStore } from "react";

/** Vault address burned coins are transferred into; never spendable again. */
export const BURN_VAULT_ADDRESS = "vault:burn:global";

export interface BurnedContentEntry {
  contentHash: string;
  name?: string;
  size: number;
  mime?: string;
  /** Peer vault the content was held in. */
  fromPeerId?: string;
  /** Wallet coin moved into the Burn Vault, when the content was on one. */
  coinId?: string;
  burnedAt: number;
}

const DB_NAME = networkScoped("swarm-burn-vault");
const STORE = "burned";
const MIRROR_KEY = networkScoped("swarm:burn-vault:v1");
const MAX_ENTRIES = 5000;

type Listener = () => void;
let entries = new Map<string, BurnedContentEntry>();
let snapshot: BurnedContentEntry[] = [];
const listeners = new Set<Listener>();
let hydrated: Promise<void> | null = null;

function normalize(raw: unknown): BurnedContentEntry | null {
  const r = raw as Partial<BurnedContentEntry> | null;
  if (!r || typeof r.contentHash !== "string" || !r.contentHash) return null;
  return {
    contentHash: r.contentHash,
    name: typeof r.name === "string" ? r.name.slice(0, 200) : undefined,
    size: typeof r.size === "number" && r.size > 0 ? r.size : 0,
    mime: typeof r.mime === "string" ? r.mime : undefined,
    fromPeerId: typeof r.fromPeerId === "string" ? r.fromPeerId : undefined,
    coinId: typeof r.coinId === "string" ? r.coinId : undefined,
    burnedAt: typeof r.burnedAt === "number" ? r.burnedAt : Date.now(),
  };
}

function rebuild(): void {
  snapshot = [...entries.values()].sort((a, b) => b.burnedAt - a.burnedAt);
}

function writeMirror(): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (entries.size === 0) localStorage.removeItem(MIRROR_KEY);
    else localStorage.setItem(MIRROR_KEY, JSON.stringify(snapshot.slice(0, MAX_ENTRIES)));
  } catch { /* quota: IndexedDB still holds it */ }
}

function emit(): void {
  for (const fn of listeners) { try { fn(); } catch { /* noop */ } }
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB_NAME, 1); } catch { return resolve(null); }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "contentHash" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

async function dbWrite(op: (s: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const t = db.transaction(STORE, "readwrite");
      op(t.objectStore(STORE));
      t.oncomplete = () => resolve();
      t.onerror = () => resolve();
      t.onabort = () => resolve();
    } catch { resolve(); }
  });
  try { db.close(); } catch { /* noop */ }
}

async function dbAll(): Promise<BurnedContentEntry[]> {
  const db = await openDb();
  if (!db) return [];
  const rows = await new Promise<unknown[]>((resolve) => {
    try {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as unknown[]) ?? []);
      req.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
  try { db.close(); } catch { /* noop */ }
  return rows.map(normalize).filter((e): e is BurnedContentEntry => !!e);
}

// Synchronous boot from the mirror so the first mesh check already knows.
try {
  if (typeof localStorage !== "undefined") {
    const parsed = JSON.parse(localStorage.getItem(MIRROR_KEY) || "[]");
    if (Array.isArray(parsed)) for (const raw of parsed) {
      const e = normalize(raw);
      if (e) entries.set(e.contentHash, e);
    }
  }
} catch { /* start empty */ }
rebuild();

export function hydrateBurnVault(): Promise<void> {
  if (!hydrated) {
    hydrated = dbAll().then((rows) => {
      let grew = false;
      const stored = new Set(rows.map((r) => r.contentHash));
      for (const r of rows) if (!entries.has(r.contentHash)) { entries.set(r.contentHash, r); grew = true; }
      for (const e of entries.values()) if (!stored.has(e.contentHash)) void dbWrite((s) => s.put(e));
      if (grew) { rebuild(); writeMirror(); emit(); }
    }).catch(() => {});
  }
  return hydrated;
}

export function isContentBurned(contentHash: string | null | undefined): boolean {
  return Boolean(contentHash) && entries.has(contentHash as string);
}

export async function recordBurnedContent(entry: BurnedContentEntry): Promise<void> {
  if (!entry.contentHash) return;
  entries.set(entry.contentHash, entry);
  rebuild();
  writeMirror();
  emit();
  await dbWrite((s) => s.put(entry));
}

/** Undo a burn record that did not go through (nothing was removed). */
export async function forgetBurnedContent(contentHash: string): Promise<void> {
  if (!entries.delete(contentHash)) return;
  rebuild();
  writeMirror();
  emit();
  await dbWrite((s) => s.delete(contentHash));
}

export function listBurnedContent(): BurnedContentEntry[] {
  return snapshot;
}

function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useBurnedContent(): BurnedContentEntry[] {
  return useSyncExternalStore(subscribe, listBurnedContent, listBurnedContent);
}

export function _resetBurnVaultForTest(): void {
  entries = new Map();
  rebuild();
  listeners.clear();
  hydrated = null;
  try { localStorage.removeItem(MIRROR_KEY); } catch { /* noop */ }
}
