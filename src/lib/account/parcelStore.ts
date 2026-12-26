/**
 * parcelStore — the sealed account parcels this browser holds, its own and
 * those it carries for other members (`accountParcels.ts`). What is held is
 * listed apart from the parcels, so asking what there is never reads them all.
 */
import type { IdentityProof } from '@/lib/p2p/identityProof';

export interface Parcel {
  owner: string;
  /** Which of the owner's devices sealed it. */
  device: string;
  at: number;
  iv: string;
  /** Sealed, base64. */
  data: string;
  proof: IdentityProof;
}
export interface ParcelLine { owner: string; device: string; at: number; size: number; /** What was sealed, to skip sealing the same again. Own parcels only. */ print?: string }

export interface ParcelStore {
  list(): Promise<ParcelLine[]>;
  get(owner: string, device: string): Promise<Parcel | undefined>;
  put(parcel: Parcel, print?: string): Promise<void>;
  drop(owner: string, device: string): Promise<void>;
  /** This browser's id among one member's devices. Another account here has another, or carriers could tell the two belong together. */
  deviceId(owner: string): Promise<string>;
}

const LINES = 'lines';
const PARCELS = 'parcels';
let opening: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('swarm-account-parcels', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(LINES, { keyPath: ['owner', 'device'] });
      open.result.createObjectStore(PARCELS, { keyPath: ['owner', 'device'] });
      open.result.createObjectStore('own');
    };
    open.onsuccess = () => {
      // Deleting the account wipes every database: don't hold this one open.
      open.result.onversionchange = () => { open.result.close(); opening = null; };
      resolve(open.result);
    };
    open.onerror = () => { opening = null; reject(open.error); };
  });
  return opening;
}

async function ask<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  const tx = (await openDb()).transaction(stores, mode);
  const request = work(tx);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onabort = () => reject(tx.error);
  });
}

export const parcelStore: ParcelStore = {
  list: async () => (await ask<ParcelLine[]>([LINES], 'readonly', (tx) => tx.objectStore(LINES).getAll())) ?? [],
  get: (owner, device) => ask<Parcel>([PARCELS], 'readonly', (tx) => tx.objectStore(PARCELS).get([owner, device])),
  put: async (parcel, print) => {
    await ask([LINES, PARCELS], 'readwrite', (tx) => {
      tx.objectStore(PARCELS).put(parcel);
      tx.objectStore(LINES).put({ owner: parcel.owner, device: parcel.device, at: parcel.at, size: parcel.data.length, print } satisfies ParcelLine);
    });
  },
  drop: async (owner, device) => {
    await ask([LINES, PARCELS], 'readwrite', (tx) => {
      tx.objectStore(PARCELS).delete([owner, device]);
      tx.objectStore(LINES).delete([owner, device]);
    });
  },
  deviceId: async (owner) => {
    const key = `device:${owner}`;
    // Adding, then reading: two tabs starting together end up with the one id.
    await ask(['own'], 'readwrite', (tx) => {
      const store = tx.objectStore('own');
      const held = store.get(key);
      held.onsuccess = () => { if (!held.result) store.put(crypto.randomUUID(), key); };
    });
    return (await ask<string>(['own'], 'readonly', (tx) => tx.objectStore('own').get(key)))!;
  },
};
