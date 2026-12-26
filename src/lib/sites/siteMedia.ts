/**
 * The pictures, sounds, videos and fonts of members' sites held on this device,
 * each known by the SHA-256 of its bytes. A site lists its files by that hash,
 * so any peer can supply one and nobody can swap it. This only stores bytes;
 * `siteStore` decides which belong here.
 */
import { networkScoped } from '@/lib/blockchain/network';
import { arrayBufferToBase64 } from '@/lib/crypto';
import type { SiteMedia } from './siteDocument';
import { hashBytes } from './siteRecord';

interface StoredFile { hash: string; bytes: Uint8Array; addedAt: number }

const DB_NAME = networkScoped('swarm-site-media');
const FILES = 'files';
/** A file just added in the editor may not be in a saved draft yet. */
const UNUSED_GRACE_MS = 60 * 60_000;

/** What is stored, so that asking needs no wait. */
let held = new Set<string>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(FILES, { keyPath: 'hash' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (files: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(FILES, mode);
      const req = work(tx.objectStore(FILES));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}

/** Learn what is stored, again after another tab changed it. */
export async function hydrateMedia(): Promise<void> {
  held = new Set((await run('readonly', (files) => files.getAllKeys())) as string[]);
}

export const hasMedia = (hash: string): boolean => held.has(hash);

/** Store a file and give its hash. */
export async function putMedia(bytes: Uint8Array): Promise<string> {
  const hash = await hashBytes(bytes);
  await run('readwrite', (files) => { files.put({ hash, bytes, addedAt: Date.now() } satisfies StoredFile); });
  held.add(hash);
  return hash;
}

export async function readMedia(hash: string): Promise<Uint8Array | null> {
  const file = await run<StoredFile | undefined>('readonly', (files) => files.get(hash));
  return file?.bytes ?? null;
}

/** Delete every file that `used` doesn't name. */
export async function dropUnusedMedia(used: ReadonlySet<string>): Promise<void> {
  const before = Date.now() - UNUSED_GRACE_MS;
  const gone: string[] = [];
  await run('readwrite', (files) => {
    const walk = files.openCursor();
    walk.onsuccess = () => {
      const cursor = walk.result;
      if (!cursor) return;
      const { hash, addedAt } = cursor.value as StoredFile;
      if (!used.has(hash) && addedAt < before) { cursor.delete(); gone.push(hash); }
      cursor.continue();
    };
  });
  for (const hash of gone) held.delete(hash);
}

/** By name, each file held here as an address that works inside a site's frame. A missing one is left out. */
export async function mediaUrls(media: readonly SiteMedia[] = []): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  for (const { name, type, hash } of media) {
    const bytes = await readMedia(hash);
    if (bytes) urls.set(name, `data:${type};base64,${arrayBufferToBase64(bytes.slice().buffer)}`);
  }
  return urls;
}
