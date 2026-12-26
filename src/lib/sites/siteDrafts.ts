/**
 * Site drafts: what an author is still working on, kept only on this device.
 *
 * Drafts live in their own IndexedDB database and are never sent to a peer; a
 * site reaches others only when its author publishes it (`siteStore`). Each
 * account sees its own drafts.
 */
import type { SiteContent } from '@/lib/sites/siteDocument';

export interface SiteDraft {
  id: string;
  /** The short address, as typed. */
  name: string;
  content: SiteContent;
  updatedAt: number;
  /** The published version this draft was last in step with, by its signing time: that alone is how peers order versions. */
  published?: { address: string; updatedAt: number };
  /** Edited since it was last published. */
  changed: boolean;
}

interface StoredDraft extends SiteDraft {
  owner: string;
}

/** Everyone using this browser without an account shares these drafts. */
export const GUEST_DRAFTS = 'guest';

const DB_NAME = 'swarm-site-drafts';
const DRAFTS = 'drafts';

let dbPromise: Promise<IDBDatabase> | null = null;

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore(DRAFTS, { keyPath: ['owner', 'id'] }).createIndex('owner', 'owner');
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
  const db = await openDb();
  const records = await new Promise<StoredDraft[]>((resolve, reject) => {
    const all = db.transaction(DRAFTS).objectStore(DRAFTS).index('owner').getAll(owner);
    all.onsuccess = () => resolve(all.result as StoredDraft[]);
    all.onerror = () => reject(all.error);
  });
  return records
    .map(({ owner: _owner, ...draft }) => draft)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveDraft(owner: string, draft: SiteDraft): Promise<void> {
  const tx = (await openDb()).transaction(DRAFTS, 'readwrite');
  tx.objectStore(DRAFTS).put({ ...draft, owner } satisfies StoredDraft);
  await done(tx);
}

export async function deleteDraft(owner: string, id: string): Promise<void> {
  const tx = (await openDb()).transaction(DRAFTS, 'readwrite');
  tx.objectStore(DRAFTS).delete([owner, id]);
  await done(tx);
}

/** Hand one draft made without an account to the account its author has just opened. */
export async function adoptGuestDraft(owner: string, id: string): Promise<void> {
  const tx = (await openDb()).transaction(DRAFTS, 'readwrite');
  const store = tx.objectStore(DRAFTS);
  const found = store.get([GUEST_DRAFTS, id]);
  found.onsuccess = () => {
    if (!found.result) return;
    store.put({ ...(found.result as StoredDraft), owner });
    store.delete([GUEST_DRAFTS, id]);
  };
  await done(tx);
}
