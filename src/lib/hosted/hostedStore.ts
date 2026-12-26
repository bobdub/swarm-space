/**
 * What an author's device keeps to host a page: the view and rules as they
 * were last published, the vault's limits, and every win. In a database of its
 * own that nothing sends to a peer.
 */
import { networkScoped } from '@/lib/blockchain/network';
import type { SiteContent } from '@/lib/sites/siteDocument';

export interface VaultLimits {
  /** The most one win pays, in micros, and what a plain win pays. */
  maxMicros: number;
  /** Wins one player may be paid for on this page. */
  perPlayer: number;
  /** Between two paid wins of one player. */
  cooldownMs: number;
}

export interface PageVaultSetup extends VaultLimits {
  /** The vault's record (`tokenHolds/`). */
  recordId: string;
  assetId: string;
  ticker: string;
}

export interface HostedRow {
  /** `name~authorId` */
  address: string;
  owner: string;
  view: SiteContent;
  rules: string;
  /** New each time the page is published: players on an older one start again. */
  stamp: string;
  vault?: PageVaultSetup;
}

/** A win worth paying. Written down before it is sent, so nothing is lost or paid twice. */
export interface HostedWin {
  /** `<vault record>:<player>:<which of their wins>`: the same win has the same id on every device. */
  id: string;
  address: string;
  recordId: string;
  to: string;
  /** Counts a player's wins from 1. */
  nth: number;
  assetId: string;
  ticker: string;
  micros: number;
  at: number;
  paid: boolean;
}

const DB_NAME = networkScoped('swarm-hosted-pages');
const PAGES = 'pages';
const WINS = 'wins';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore(PAGES, { keyPath: 'address' });
        open.result.createObjectStore(WINS, { keyPath: 'id' }).createIndex('address', 'address');
      };
      open.onsuccess = () => {
        // Deleting the account wipes every database: don't hold this one open.
        open.result.onversionchange = () => { open.result.close(); dbPromise = null; };
        resolve(open.result);
      };
      open.onerror = () => reject(open.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

async function read<T>(store: string, ask: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const req = ask(db.transaction(store).objectStore(store));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

async function write(store: string, change: (s: IDBObjectStore) => void): Promise<void> {
  const tx = (await openDb()).transaction(store, 'readwrite');
  change(tx.objectStore(store));
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

const listeners = new Set<() => void>();
let tabs: BroadcastChannel | null | undefined;

function channel(): BroadcastChannel | null {
  if (tabs === undefined) {
    try {
      tabs = new BroadcastChannel(DB_NAME);
      tabs.onmessage = () => tellHere();
    } catch { tabs = null; }
  }
  return tabs;
}
const tellHere = () => { for (const fn of [...listeners]) fn(); };

/** Something about the hosted pages or their wins changed, in any tab. */
export function hostedChanged(): void {
  try { channel()?.postMessage(''); } catch { /* closed: this tab still hears it */ }
  tellHere();
}
export function subscribeHosted(fn: () => void): () => void {
  channel();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The page this account hosts from this device, or undefined. */
export async function getHosted(address: string, owner: string | undefined): Promise<HostedRow | undefined> {
  const row = await read<HostedRow | undefined>(PAGES, (s) => s.get(address));
  return row && row.owner === owner ? row : undefined;
}

/** Change a page's row in one transaction; `change` returns undefined to delete it. */
export async function changeHosted(address: string, change: (row: HostedRow | undefined) => HostedRow | undefined): Promise<void> {
  await write(PAGES, (store) => {
    const found = store.get(address);
    found.onsuccess = () => {
      const next = change(found.result as HostedRow | undefined);
      if (next) store.put(next);
      else store.delete(address);
    };
  });
  hostedChanged();
}

export const publishHosted = (page: Pick<HostedRow, 'address' | 'owner' | 'view' | 'rules'>): Promise<void> =>
  changeHosted(page.address, (row) => ({ ...row, ...page, stamp: crypto.randomUUID() }));

export const winsOn = (address: string): Promise<HostedWin[]> => read(WINS, (s) => s.index('address').getAll(address));
export const allWins = (): Promise<HostedWin[]> => read(WINS, (s) => s.getAll());
export async function saveWin(win: HostedWin): Promise<void> {
  await write(WINS, (s) => { s.put(win); });
  hostedChanged();
}
