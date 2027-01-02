/**
 * Personal recognition records. Only fixed badge ids are saved, encrypted at
 * rest per account. No health information, goals, comments, or peer identities.
 * Never broadcast these on the public mesh or reward them with currency.
 */
import { networkScoped } from '@/lib/blockchain/network';
import { badgeById } from './path';

export const BECOMING_EVENT = 'becoming-progress-updated';
export type BecomingRecord = { id: string };
interface SealedBadge { owner: string; key: string; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }
const DB = networkScoped('swarm-becoming');
const BADGES = 'badges';
const KEYS = 'keys';
const enc = new TextEncoder();
const dec = new TextDecoder();
let opening: Promise<IDBDatabase> | null = null;

const request = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const finished = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = () => reject(tx.error);
  tx.onerror = () => reject(tx.error);
});
function db(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(BADGES, { keyPath: ['owner', 'key'] }).createIndex('owner', 'owner');
        req.result.createObjectStore(KEYS);
      };
      req.onsuccess = () => { req.result.onversionchange = () => closeBecoming(); resolve(req.result); };
      req.onerror = () => reject(req.error);
    });
    opening.catch(() => { opening = null; });
  }
  return opening;
}
export function closeBecoming(): void {
  opening?.then(connection => connection.close(), () => undefined);
  opening = null;
}
async function hash(s: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
const ownerOf = (account: string) => hash('becoming:owner:' + account);
const recordKey = (owner: string, id: string) => hash('becoming:badge:' + owner + ':' + id);
const boundTo = (owner: string, key: string) => enc.encode('becoming:v1:' + owner + ':' + key);
async function encryptionKey(connection: IDBDatabase, owner: string): Promise<CryptoKey> {
  const existing = await request(connection.transaction(KEYS).objectStore(KEYS).get(owner));
  if (existing) return existing as CryptoKey;
  const generated = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const tx = connection.transaction(KEYS, 'readwrite');
  const done = finished(tx);
  const store = tx.objectStore(KEYS);
  const raced = await request(store.get(owner));
  if (!raced) store.add(generated, owner);
  await done;
  return (raced ?? generated) as CryptoKey;
}
export function validBecomingRecord(id: string, value: unknown): value is BecomingRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Partial<BecomingRecord>;
  return Object.keys(value).length === 1 && v.id === id && !!badgeById(id);
}
/** If unreadable, callers must not treat a record as missing. */
export async function becomingOf(account: string): Promise<{ records: BecomingRecord[]; unreadable: number }> {
  if (!account) throw new Error('A member account is required.');
  const owner = await ownerOf(account);
  const connection = await db();
  const rows = await request(connection.transaction(BADGES).objectStore(BADGES).index('owner').getAll(owner)) as SealedBadge[];
  if (!rows.length) return { records: [], unreadable: 0 };
  const key = await encryptionKey(connection, owner);
  const records: BecomingRecord[] = [];
  for (const row of rows) {
    try {
      const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: row.iv, additionalData: boundTo(owner, row.key) }, key, row.data);
      const parsed: unknown = JSON.parse(dec.decode(data));
      const id = parsed && typeof parsed === 'object' && 'id' in parsed ? String(parsed.id) : '';
      if (validBecomingRecord(id, parsed) && row.key === await recordKey(owner, id)) records.push(parsed);
    } catch { /* leave the unreadable original alone */ }
  }
  return { records, unreadable: rows.length - records.length };
}
/** Add-only: concurrent tabs and older paired devices cannot erase a milestone. */
export async function keepBecoming(account: string, record: BecomingRecord): Promise<void> {
  if (!account || !validBecomingRecord(record.id, record)) throw new Error('Invalid milestone.');
  const owner = await ownerOf(account);
  const key = await recordKey(owner, record.id);
  const connection = await db();
  const secret = await encryptionKey(connection, owner);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: boundTo(owner, key) }, secret, enc.encode(JSON.stringify(record)));
  const tx = connection.transaction(BADGES, 'readwrite');
  const done = finished(tx);
  const store = tx.objectStore(BADGES);
  const current = await request(store.get([owner, key]));
  if (!current) store.add({ owner, key, iv, data } satisfies SealedBadge);
  await done;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(BECOMING_EVENT));
}
