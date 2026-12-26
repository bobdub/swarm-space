/**
 * NotePad: private notes, kept only on the member's own devices.
 *
 * Each note is one AES-GCM record in its own IndexedDB database. It never goes
 * into a post, a coin or a backup. The one other reader is the mirror between
 * a member's own devices (`account/recordKinds.ts`): straight to a device that
 * has proved it holds the account's key, or through other peers in a parcel
 * only that key opens (`account/accountParcels.ts`).
 *
 * Each account has its own key, made on this device and non-extractable, and
 * its records are addressed by a hash of the account id. The account and note
 * id are bound into the encryption, so one record can't be passed off as
 * another. This keeps notes unreadable at rest and apart between accounts; it
 * does not stop someone who can already run this app in this browser profile.
 */

export interface Note {
  id: string;
  text: string;
  updatedAt: number;
}

interface StoredNote {
  owner: string;
  id: string;
  iv: Uint8Array;
  data: ArrayBuffer;
}

/** Everyone using this browser without an account shares these notes: guest ids last only for a tab. */
export const GUEST_NOTES = 'guest';

const DB_NAME = 'swarm-notepad';
const NOTES = 'notes';
const KEYS = 'keys';

const enc = new TextEncoder();
const dec = new TextDecoder();
let dbPromise: Promise<IDBDatabase> | null = null;

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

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
        const db = open.result;
        db.createObjectStore(NOTES, { keyPath: ['owner', 'id'] }).createIndex('owner', 'owner');
        db.createObjectStore(KEYS);
      };
      open.onsuccess = () => {
        // Deleting the account wipes every database: don't hold this one open.
        open.result.onversionchange = () => closeNotepad();
        resolve(open.result);
      };
      open.onerror = () => reject(open.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

/** Close the connection; the next call opens it again. */
export function closeNotepad(): void {
  dbPromise?.then((db) => db.close(), () => undefined);
  dbPromise = null;
}

async function ownerHash(owner: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(`notepad:${owner}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function keyFor(db: IDBDatabase, owner: string): Promise<CryptoKey> {
  const existing = await req(db.transaction(KEYS).objectStore(KEYS).get(owner));
  if (existing) return existing as CryptoKey;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const store = db.transaction(KEYS, 'readwrite').objectStore(KEYS);
  // Another tab may have made one in the meantime: keep the first.
  const raced = await req(store.get(owner));
  if (raced) return raced as CryptoKey;
  await req(store.add(key, owner));
  return key;
}

const boundTo = (owner: string, id: string) => enc.encode(`notepad|1|${owner}|${id}`);

/** The account's notes, newest first, and how many could not be read (they are left as they are). */
export async function listNotes(account: string): Promise<{ notes: Note[]; unreadable: number }> {
  const owner = await ownerHash(account);
  const db = await openDb();
  const records = (await req(db.transaction(NOTES).objectStore(NOTES).index('owner').getAll(owner))) as StoredNote[];
  if (!records.length) return { notes: [], unreadable: 0 };
  const key = await keyFor(db, owner);
  const notes: Note[] = [];
  for (const record of records) {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: record.iv as Uint8Array<ArrayBuffer>, additionalData: boundTo(owner, record.id) },
        key,
        record.data,
      );
      const { text, updatedAt } = JSON.parse(dec.decode(plain)) as Note;
      notes.push({ id: record.id, text, updatedAt });
    } catch { /* counted below */ }
  }
  notes.sort((a, b) => b.updatedAt - a.updatedAt);
  return { notes, unreadable: records.length - notes.length };
}

export async function saveNote(account: string, note: Note): Promise<void> {
  const owner = await ownerHash(account);
  const db = await openDb();
  const key = await keyFor(db, owner);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // Encrypt first: a transaction closes if it waits on anything else.
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: boundTo(owner, note.id) },
    key,
    enc.encode(JSON.stringify({ text: note.text, updatedAt: note.updatedAt })),
  );
  const tx = db.transaction(NOTES, 'readwrite');
  tx.objectStore(NOTES).put({ owner, id: note.id, iv, data } satisfies StoredNote);
  await done(tx);
}

export async function deleteNote(account: string, id: string): Promise<void> {
  const owner = await ownerHash(account);
  const db = await openDb();
  const tx = db.transaction(NOTES, 'readwrite');
  tx.objectStore(NOTES).delete([owner, id]);
  await done(tx);
}
