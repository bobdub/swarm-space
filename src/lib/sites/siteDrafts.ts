/**
 * Site drafts: what an author is still working on, kept only on their own devices.
 *
 * Drafts live in their own IndexedDB database. They go to the member's other
 * devices (`account/recordKinds.ts`, `account/accountFiles.ts`) and are never
 * readable to anyone else; a site reaches others only when its author publishes
 * it (`siteStore`), or lets one bot at one draft (`src/lib/hotbox/`). Each
 * account sees its own drafts, and a guest's stay on this device.
 *
 * HotBox Shares and a page's earlier versions live in the same database, so
 * that checking a share and changing its page can be one transaction. Both
 * belong to this device.
 */
import type { SiteContent } from '@/lib/sites/siteDocument';
import { tellSiteWork } from '@/lib/sites/draftChanges';

export interface SiteDraft {
  id: string;
  /** The short address, as typed. */
  name: string;
  content: SiteContent;
  updatedAt: number;
  /** Set for a page its author's device hosts (`src/lib/hosted/`). `content` is then only what visitors see. */
  hosted?: { rules: string };
  /** The published version this draft was last in step with, by its signing time: that alone is how peers order versions. */
  published?: { address: string; updatedAt: number };
  /** Edited since it was last published. */
  changed: boolean;
}

export interface StoredDraft extends SiteDraft {
  owner: string;
  /** The `updatedAt` it came with from another of the author's devices: while they are equal, nothing was written here since. */
  takenAt?: number;
}

export const asDraft = ({ owner: _owner, takenAt: _takenAt, ...draft }: StoredDraft): SiteDraft => draft;

/** Everyone using this browser without an account shares these drafts. */
export const GUEST_DRAFTS = 'guest';

const DB_NAME = 'swarm-site-drafts';
export const DRAFTS = 'drafts';
export const SHARES = 'shares';
export const VERSIONS = 'versions';

let dbPromise: Promise<IDBDatabase> | null = null;

export const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });

export function openSiteDrafts(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 2);
      open.onupgradeneeded = ({ oldVersion }) => {
        if (oldVersion < 1) open.result.createObjectStore(DRAFTS, { keyPath: ['owner', 'id'] }).createIndex('owner', 'owner');
        open.result.createObjectStore(SHARES, { keyPath: 'id' }).createIndex('page', ['owner', 'draftId']);
        open.result.createObjectStore(VERSIONS, { keyPath: 'seq', autoIncrement: true }).createIndex('page', ['owner', 'draftId', 'by']);
      };
      open.onsuccess = () => {
        // Deleting the account wipes every database: don't hold this one open.
        open.result.onversionchange = () => closeSiteDrafts();
        resolve(open.result);
      };
      open.onerror = () => reject(open.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

/** Close the connection; the next call opens it again. */
export function closeSiteDrafts(): void {
  dbPromise?.then((db) => db.close(), () => undefined);
  dbPromise = null;
}

/** The account's drafts, last edited first. */
export async function listDrafts(owner: string): Promise<SiteDraft[]> {
  const db = await openSiteDrafts();
  const records = await new Promise<StoredDraft[]>((resolve, reject) => {
    const all = db.transaction(DRAFTS).objectStore(DRAFTS).index('owner').getAll(owner);
    all.onsuccess = () => resolve(all.result as StoredDraft[]);
    all.onerror = () => reject(all.error);
  });
  return records
    .map(asDraft)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** One draft as it is stored, or undefined. */
export async function getDraft(owner: string, id: string): Promise<SiteDraft | undefined> {
  const db = await openSiteDrafts();
  return new Promise((resolve, reject) => {
    const found = db.transaction(DRAFTS).objectStore(DRAFTS).get([owner, id]);
    found.onsuccess = () => resolve(found.result && asDraft(found.result as StoredDraft));
    found.onerror = () => reject(found.error);
  });
}

export async function saveDraft(owner: string, draft: SiteDraft): Promise<void> {
  const tx = (await openSiteDrafts()).transaction(DRAFTS, 'readwrite');
  tx.objectStore(DRAFTS).put({ ...draft, owner } satisfies StoredDraft);
  await done(tx);
}

/** Every version kept of one page, whoever made it. */
export const versionsOf = (owner: string, id: string) => IDBKeyRange.bound([owner, id], [owner, id, []]);

/** Deletes the draft with its earlier versions, and ends every share of it, in a transaction over all three. */
export function dropDraft(tx: IDBTransaction, owner: string, id: string): void {
  tx.objectStore(DRAFTS).delete([owner, id]);
  for (const [name, range] of [[SHARES, IDBKeyRange.only([owner, id])], [VERSIONS, versionsOf(owner, id)]] as const) {
    const store = tx.objectStore(name);
    const keys = store.index('page').getAllKeys(range);
    keys.onsuccess = () => { for (const key of keys.result) store.delete(key); };
  }
}

export async function deleteDraft(owner: string, id: string): Promise<void> {
  const tx = (await openSiteDrafts()).transaction([DRAFTS, SHARES, VERSIONS], 'readwrite');
  dropDraft(tx, owner, id);
  await done(tx);
  tellSiteWork({ kind: 'shares' });
}

/** Owns no draft: one empty row for each account whose drafts were looked at in this database. */
const LOOKED_AT = ' looked at';

/** False the first time in this database: it is new, or was cleared, so drafts missing from it were not deleted. */
export async function lookedAtBefore(owner: string): Promise<boolean> {
  const tx = (await openSiteDrafts()).transaction(DRAFTS, 'readwrite');
  const store = tx.objectStore(DRAFTS);
  const mark = store.get([LOOKED_AT, owner]);
  mark.onsuccess = () => { if (!mark.result) store.put({ owner: LOOKED_AT, id: owner, content: {} }); };
  await done(tx);
  return !!mark.result;
}

/** The hash of every file that any draft or earlier version on this device uses. */
export async function draftMedia(): Promise<Set<string>> {
  const used = new Set<string>();
  const tx = (await openSiteDrafts()).transaction([DRAFTS, VERSIONS]);
  for (const name of [DRAFTS, VERSIONS]) {
    const walk = tx.objectStore(name).openCursor();
    walk.onsuccess = () => {
      if (!walk.result) return;
      for (const { hash } of (walk.result.value as StoredDraft).content.media ?? []) used.add(hash);
      walk.result.continue();
    };
  }
  await done(tx);
  return used;
}

/** Hand one draft made without an account to the account its author has just opened. */
export async function adoptGuestDraft(owner: string, id: string): Promise<void> {
  const tx = (await openSiteDrafts()).transaction(DRAFTS, 'readwrite');
  const store = tx.objectStore(DRAFTS);
  const found = store.get([GUEST_DRAFTS, id]);
  found.onsuccess = () => {
    if (!found.result) return;
    store.put({ ...(found.result as StoredDraft), owner });
    store.delete([GUEST_DRAFTS, id]);
  };
  await done(tx);
}
