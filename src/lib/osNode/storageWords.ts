/** What the page and SwarmOS's node say to each other about IndexedDB. The page asks, the node answers. */
export interface IndexShape { name: string; keyPath: string | string[]; multiEntry: boolean; unique: boolean }
export interface StoreShape { name: string; keyPath: string | string[] | null; autoIncrement: boolean; indexes: IndexShape[] }
export interface RangeShape { lower: unknown; upper: unknown; lowerOpen: boolean; upperOpen: boolean }
export interface Failure { name: string; message: string }

/** `id`: of the open database. `tx`: of the transaction. `r`: of the request. All are the page's own numbers. */
export type StorageAsk =
  | { do: 'open'; id: number; name: string; version?: number }
  | { do: 'close'; id: number }
  | { do: 'drop'; id: number; name: string }
  | { do: 'names'; id: number }
  | { do: 'begin'; id: number; tx: number; stores: string[]; mode: IDBTransactionMode }
  | { do: 'call'; tx: number; r: number; store: string; index?: string; what: CallName; args: unknown[] }
  /** Only while a database is upgraded. */
  | { do: 'shape'; tx: number; what: 'createObjectStore' | 'deleteObjectStore' | 'createIndex' | 'deleteIndex'; store: string; args: unknown[] }
  | { do: 'commit'; tx: number }
  | { do: 'abort'; tx: number };

export const CALLS = ['get', 'getKey', 'getAll', 'getAllKeys', 'count', 'put', 'add', 'delete', 'clear', 'walk'] as const;
export type CallName = (typeof CALLS)[number];

export type StorageAnswer =
  | { say: 'upgrade'; id: number; tx: number; from: number; to: number; stores: StoreShape[] }
  | { say: 'blocked'; id: number; from: number; to: number | null }
  | { say: 'opened'; id: number; version: number; stores: StoreShape[] }
  | { say: 'dropped'; id: number }
  | { say: 'names'; id: number; names: IDBDatabaseInfo[] }
  | { say: 'refused'; id: number; error: Failure }
  | { say: 'versionchange'; id: number; from: number; to: number | null }
  | { say: 'result'; tx: number; r: number; value?: unknown; error?: Failure }
  | { say: 'complete'; tx: number }
  | { say: 'aborted'; tx: number; error: Failure | null };
