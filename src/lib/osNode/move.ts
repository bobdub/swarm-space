import { keysOf, learnKey } from './wire';

/**
 * Takes everything SWARM has in the browser over to SwarmOS's node, after the person said yes. It only reads the browser's, which
 * stays as it is. What arrived is read back and compared, piece by piece, and if anything is not the same nothing counts.
 */

/** What is in closed keys, in their order (desktop/src/closedKeys.cjs). */
export type OpenKeys = (keys: CryptoKey[]) => Promise<{ format: 'raw' | 'pkcs8'; bytes: Uint8Array<ArrayBuffer> }[]>;

/** Made and deleted to see whether storing works at all. */
const TRIES = new Set(['__idb_health_check__', '__flux_storage_health__']);
const AT_ONCE = 25;

const reply = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const finished = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onabort = () => reject(transaction.error ?? new Error('It could not be stored'));
});
const after = (key: IDBValidKey | undefined) => (key === undefined ? undefined : IDBKeyRange.lowerBound(key, true));

/** The two do the same. Only what one of them may do can be compared. */
async function isSame(key: CryptoKey, jwk: JsonWebKey): Promise<boolean> {
  const { algorithm, usages, type } = key;
  const text = new TextEncoder().encode('the same');
  const open = (what: JsonWebKey, uses: KeyUsage[]) => crypto.subtle.importKey('jwk', { ...what, ext: true, key_ops: undefined }, algorithm, false, uses);
  const equal = (a: ArrayBuffer, b: ArrayBuffer) => a.byteLength === b.byteLength && new Uint8Array(a).every((byte, at) => byte === new Uint8Array(b)[at]);
  const other = await open(jwk, [...usages]);
  if (type === 'secret' && algorithm.name === 'AES-GCM' && usages.includes('encrypt')) {
    const how = { name: 'AES-GCM', iv: new Uint8Array(12) };
    return equal(await crypto.subtle.encrypt(how, key, text), await crypto.subtle.encrypt(how, other, text));
  }
  if (algorithm.name === 'HMAC' && usages.includes('sign')) return equal(await crypto.subtle.sign('HMAC', key, text), await crypto.subtle.sign('HMAC', other, text));
  if (algorithm.name === 'ECDSA' && usages.includes('sign')) {
    const { d: _, ...open_ } = jwk;
    const how = { name: 'ECDSA', hash: 'SHA-256' };
    return crypto.subtle.verify(how, await open(open_, ['verify']), await crypto.subtle.sign(how, key, text), text);
  }
  if (algorithm.name === 'ECDH' && usages.includes('deriveBits')) {
    const { publicKey } = await crypto.subtle.generateKey(algorithm as EcKeyAlgorithm, false, ['deriveBits']) as CryptoKeyPair;
    return equal(await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, key, 256), await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, other, 256));
  }
  return true;
}

async function learnKeys(values: unknown[], openKeys: OpenKeys): Promise<void> {
  const keys = [...keysOf(values)].filter(({ extractable }) => !extractable);
  if (!keys.length) return;
  const opened = await openKeys(keys);
  if (opened.length !== keys.length) throw new Error('A key could not be read');
  for (const [at, key] of keys.entries()) {
    const { format, bytes } = opened[at];
    const jwk = await crypto.subtle.exportKey('jwk', await crypto.subtle.importKey(format, bytes, key.algorithm, true, [...key.usages]));
    if (!await isSame(key, jwk)) throw new Error('A key was not read right');
    learnKey(key, jwk);
  }
}

/** Whether two values are equal, for everything IndexedDB keeps here. What is in a closed key was compared when it was read. */
function equal(a: unknown, b: unknown, seen = new Map<unknown, unknown>()): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  const kind = Object.prototype.toString.call(a);
  if (kind !== Object.prototype.toString.call(b)) return false;
  if (a instanceof CryptoKey && b instanceof CryptoKey) {
    return JSON.stringify([a.type, a.extractable, [...a.usages].sort(), a.algorithm]) === JSON.stringify([b.type, b.extractable, [...b.usages].sort(), b.algorithm]);
  }
  if (a instanceof Date) return Object.is(a.getTime(), (b as Date).getTime());
  if (a instanceof ArrayBuffer || ArrayBuffer.isView(a)) {
    const bytesOf = (of: unknown) => (of instanceof ArrayBuffer ? new Uint8Array(of) : new Uint8Array((of as Uint8Array).buffer, (of as Uint8Array).byteOffset, (of as Uint8Array).byteLength));
    const [one, other] = [bytesOf(a), bytesOf(b)];
    if (one.length !== other.length) return false;
    for (let at = 0; at < one.length; at++) if (one[at] !== other[at]) return false;
    return true;
  }
  if (a instanceof Map || a instanceof Set) return equal([...a], [...(b as Set<unknown>)], seen);
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => name in b && equal(a[name as keyof typeof a], b[name as keyof typeof b], seen));
}

interface Shape { name: string; version: number; stores: { name: string; keyPath: string | string[] | null; autoIncrement: boolean; count: number; indexes: { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }[] }[] }

async function shapeOf(databases: IDBFactory, name: string): Promise<Shape> {
  const database = await reply(databases.open(name));
  try {
    const stores: Shape['stores'] = [];
    for (const each of database.objectStoreNames) {
      const store = database.transaction(each).objectStore(each);
      const { keyPath, autoIncrement } = store;
      const indexes = [...store.indexNames].map((index) => {
        const { keyPath: path, unique, multiEntry } = store.index(index);
        return { name: index, keyPath: path, unique, multiEntry };
      });
      stores.push({ name: each, keyPath, autoIncrement, indexes, count: await reply(store.count()) });
    }
    return { name, version: database.version, stores };
  } finally { database.close(); }
}

async function make(databases: IDBFactory, { name, version, stores }: Shape): Promise<IDBDatabase> {
  const request = databases.open(name, version);
  request.onupgradeneeded = () => {
    for (const { name: each, keyPath, autoIncrement, indexes } of stores) {
      const store = request.result.createObjectStore(each, { keyPath, autoIncrement });
      for (const { name: index, keyPath: path, unique, multiEntry } of indexes) store.createIndex(index, path, { unique, multiEntry });
    }
  };
  return reply(request);
}

/** Resolves to how many records went over. `to` has to be empty. `tell` hears how far it is, from 0 to 1. */
export async function move(from: { databases: IDBFactory; local: Storage }, to: { databases: IDBFactory; keepLocal: (entries: [string, string][]) => Promise<void> }, { stays = new Set<string>(), openKeys, tell = () => {} }: {
  /** Databases that remain the browser's. */
  stays?: ReadonlySet<string>; openKeys: OpenKeys; tell?: (share: number) => void;
}): Promise<number> {
  if ((await to.databases.databases()).length) throw new Error('SwarmOS has something already');
  const names = (await from.databases.databases()).map(({ name }) => name!).filter((name) => !stays.has(name) && !TRIES.has(name));
  const shapes: Shape[] = [];
  for (const name of names) shapes.push(await shapeOf(from.databases, name));
  const all = shapes.reduce((sum, { stores }) => sum + stores.reduce((more, { count }) => more + count, 0), 0);
  let moved = 0;

  for (const shape of shapes) {
    const [old, next] = [await reply(from.databases.open(shape.name)), await make(to.databases, shape)];
    try {
      for (const { name, keyPath, count } of shape.stores) {
        const read = (database: IDBDatabase, last: IDBValidKey | undefined) => {
          const store = database.transaction(name).objectStore(name);
          return Promise.all([reply(store.getAllKeys(after(last), AT_ONCE)), reply(store.getAll(after(last), AT_ONCE) as IDBRequest<unknown[]>)]);
        };
        let here = 0;
        for (let last: IDBValidKey | undefined; ;) {
          const [keys, values] = await read(old, last);
          if (!keys.length) break;
          await learnKeys(values, openKeys);
          const transaction = next.transaction(name, 'readwrite');
          const store = transaction.objectStore(name);
          keys.forEach((key, at) => { if (keyPath === null) store.put(values[at], key); else store.put(values[at]); });
          await finished(transaction);
          const [theirs, stored] = await read(next, last);
          if (!equal(keys, theirs) || !equal(values, stored)) throw new Error(`Something in ${shape.name} did not arrive as it was`);
          last = keys[keys.length - 1];
          here += keys.length;
          moved += keys.length;
          tell(all ? moved / all : 1);
        }
        if (here !== count) throw new Error(`Something in ${shape.name} changed meanwhile`);
      }
    } finally { old.close(); next.close(); }
  }
  await to.keepLocal(Object.entries(from.local) as [string, string][]);
  return moved;
}
