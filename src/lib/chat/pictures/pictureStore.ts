/**
 * The sealed chat pictures held on this device, by the hash of their bytes.
 * Without the line that names a picture nothing here can be opened. The store
 * has a fixed size: the oldest pictures of rooms make way first, those of
 * direct messages and saved chats last.
 */
import { networkScoped } from '@/lib/blockchain/network';

interface Info { hash: string; size: number; addedAt: number; keep: boolean }

const DB_NAME = networkScoped('swarm-chat-pictures');
const BYTES = 'bytes';
const INFO = 'info';
export const PICTURE_STORE_MAX_BYTES = 200 * 1024 * 1024;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(BYTES);
      req.result.createObjectStore(INFO, { keyPath: 'hash' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction([BYTES, INFO], mode);
      const req = work(tx);
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function putPicture(hash: string, sealed: Uint8Array, keep = false, maxBytes = PICTURE_STORE_MAX_BYTES): Promise<void> {
  await run('readwrite', (tx) => {
    const info = tx.objectStore(INFO);
    const bytes = tx.objectStore(BYTES);
    const all = info.getAll() as IDBRequest<Info[]>;
    all.onsuccess = () => {
      const others = all.result.filter((p) => p.hash !== hash);
      const before = all.result.find((p) => p.hash === hash);
      let total = others.reduce((sum, p) => sum + p.size, sealed.length);
      for (const old of others.sort((a, b) => Number(a.keep) - Number(b.keep) || a.addedAt - b.addedAt)) {
        if (total <= maxBytes) break;
        total -= old.size;
        info.delete(old.hash);
        bytes.delete(old.hash);
      }
      bytes.put(sealed, hash);
      info.put({ hash, size: sealed.length, addedAt: Date.now(), keep: keep || !!before?.keep } satisfies Info);
    };
  });
}

export async function readPicture(hash: string): Promise<Uint8Array | null> {
  return await run<Uint8Array | undefined>('readonly', (tx) => tx.objectStore(BYTES).get(hash)) ?? null;
}

export async function hasPicture(hash: string): Promise<boolean> {
  return await run('readonly', (tx) => tx.objectStore(INFO).count(hash)) === 1;
}

/** Let these outlast the pictures of rooms. */
export async function keepPictures(hashes: readonly string[]): Promise<void> {
  if (!hashes.length) return;
  await run('readwrite', (tx) => {
    const info = tx.objectStore(INFO);
    for (const hash of hashes) {
      const req = info.get(hash) as IDBRequest<Info | undefined>;
      req.onsuccess = () => { if (req.result) info.put({ ...req.result, keep: true }); };
    }
  });
}

export async function dropPicture(hash: string): Promise<void> {
  await run('readwrite', (tx) => {
    tx.objectStore(BYTES).delete(hash);
    tx.objectStore(INFO).delete(hash);
  });
}
