import { speak, type Line } from './wire';
import type { CallName, Failure, RangeShape, StorageAnswer, StorageAsk, StoreShape } from './storageWords';

/**
 * IndexedDB for SWARM's page where SwarmOS's node keeps the storage (os/node/src/storageDoor.ts). It has what SWARM uses, and
 * behaves as a browser's: a transaction goes on while requests come out of it, and is then complete by itself.
 */

const failure = ({ name, message }: Failure) => new DOMException(message, name);
const gone = () => new DOMException('SwarmOS\'s node does not answer', 'UnknownError');

/** Lets every promise that waits on an event go on first, as a browser does before it ends a transaction. */
const channel = new MessageChannel();
const waiting: (() => void)[] = [];
channel.port1.onmessage = () => waiting.shift()?.();
const afterPromises = (work: () => void) => { waiting.push(work); channel.port2.postMessage(0); };

type Names = DOMStringList & string[];
const listOf = (names: Iterable<string>): Names => Object.assign([...names].sort(), {
  contains(this: string[], name: string) { return this.includes(name); },
  item(this: string[], at: number) { return this[at] ?? null; },
}) as unknown as Names;

/** An EventTarget with the `on…` names of old. */
class Source extends EventTarget {
  protected tell(type: string, event: Event = new Event(type)): Event {
    this.dispatchEvent(event);
    return event;
  }
  override dispatchEvent(event: Event): boolean {
    const on = (this as unknown as Record<string, unknown>)[`on${event.type}`];
    if (typeof on === 'function') this.addEventListener(event.type, on as EventListener, { once: true });
    const went = super.dispatchEvent(event);
    if (typeof on === 'function') this.removeEventListener(event.type, on as EventListener);
    return went;
  }
}

class VersionEvent extends Event {
  constructor(type: string, readonly oldVersion: number, readonly newVersion: number | null) { super(type); }
}

class Request<T = unknown> extends Source {
  onsuccess: ((event: Event) => unknown) | null = null;
  onerror: ((event: Event) => unknown) | null = null;
  onblocked: ((event: Event) => unknown) | null = null;
  onupgradeneeded: ((event: Event) => unknown) | null = null;
  result!: T;
  error: DOMException | null = null;
  readyState: IDBRequestReadyState = 'pending';
  constructor(readonly source: Store | Index | null = null, public transaction: Transaction | null = null) { super(); }
  succeed(result: T) { this.readyState = 'done'; this.result = result; this.error = null; this.tell('success'); }
  /** True when nobody said that the transaction may go on. */
  fail(error: DOMException) {
    this.readyState = 'done';
    this.error = error;
    return this.tell('error', new Event('error', { bubbles: true, cancelable: true })).defaultPrevented === false;
  }
  event(event: Event) { this.tell(event.type, event); }
}

const rangeOf = (query: unknown): unknown => (query instanceof IDBKeyRange
  ? { range: { lower: query.lower, upper: query.upper, lowerOpen: query.lowerOpen, upperOpen: query.upperOpen } satisfies RangeShape }
  : { key: query });

/** A cursor fetches some entries at a time. What it stands on may have changed meanwhile only through this transaction. */
class Cursor {
  constructor(private request: Request, private call: (from: CursorAt | null, skip: number) => void, readonly direction: IDBCursorDirection,
    readonly source: Store | Index, readonly key: IDBValidKey, readonly primaryKey: IDBValidKey, readonly value: unknown) {}
  continue(key?: IDBValidKey) { this.go({ key: this.key, primaryKey: this.primaryKey, ...(key !== undefined && { to: key }) }, 1); }
  advance(count: number) { this.go({ key: this.key, primaryKey: this.primaryKey }, count); }
  update(value: unknown) {
    const store = this.source instanceof Index ? this.source.objectStore : this.source;
    return store.put(value, store.keyPath === null ? this.primaryKey : undefined);
  }
  delete() { return (this.source instanceof Index ? this.source.objectStore : this.source).delete(this.primaryKey); }
  private go(from: CursorAt, skip: number) { this.request.readyState = 'pending'; this.call(from, skip); }
}
export interface CursorAt { key: IDBValidKey; primaryKey: IDBValidKey; to?: IDBValidKey }

abstract class Readable {
  abstract readonly transaction: Transaction;
  abstract place(): { store: string; index?: string };
  protected call<T>(what: CallName, args: unknown[]): Request<T> { return this.transaction.call<T>(this as unknown as Store, this.place(), what, args); }
  get(query: unknown) { return this.call('get', [rangeOf(query)]); }
  getKey(query: unknown) { return this.call('getKey', [rangeOf(query)]); }
  getAll(query?: unknown, count?: number) { return this.call('getAll', [rangeOf(query), count]); }
  getAllKeys(query?: unknown, count?: number) { return this.call('getAllKeys', [rangeOf(query), count]); }
  count(query?: unknown) { return this.call('count', [rangeOf(query)]); }
  openCursor(query?: unknown, direction: IDBCursorDirection = 'next') { return this.walk(query, direction, true); }
  openKeyCursor(query?: unknown, direction: IDBCursorDirection = 'next') { return this.walk(query, direction, false); }
  private walk(query: unknown, direction: IDBCursorDirection, values: boolean) {
    const source = this as unknown as Store | Index;
    const request = new Request<Cursor | null>(source, this.transaction);
    const step = (from: CursorAt | null, skip: number) => this.transaction.call(source, this.place(), 'walk', [rangeOf(query), direction, values, from, skip], request, (at) => {
      const found = at as { key: IDBValidKey; primaryKey: IDBValidKey; value: unknown } | null;
      return found && new Cursor(request, step, direction, source, found.key, found.primaryKey, found.value);
    });
    step(null, 0);
    return request;
  }
}

class Index extends Readable {
  constructor(readonly objectStore: Store, readonly name: string, readonly keyPath: string | string[], readonly multiEntry: boolean, readonly unique: boolean) { super(); }
  get transaction() { return this.objectStore.transaction; }
  place() { return { store: this.objectStore.name, index: this.name }; }
}

class Store extends Readable {
  constructor(readonly transaction: Transaction, readonly shape: StoreShape) { super(); }
  get name() { return this.shape.name; }
  get keyPath() { return this.shape.keyPath; }
  get autoIncrement() { return this.shape.autoIncrement; }
  get indexNames() { return listOf(this.shape.indexes.map(({ name }) => name)); }
  place() { return { store: this.name }; }
  // Copied at once, as in a browser: what the caller changes afterwards is not stored.
  put(value: unknown, key?: unknown) { return this.call<IDBValidKey>('put', [structuredClone(value), key]); }
  add(value: unknown, key?: unknown) { return this.call<IDBValidKey>('add', [structuredClone(value), key]); }
  delete(query: unknown) { return this.call<undefined>('delete', [rangeOf(query)]); }
  clear() { return this.call<undefined>('clear', []); }
  index(name: string) {
    const found = this.shape.indexes.find((index) => index.name === name);
    if (!found) throw new DOMException(`No index ${name}`, 'NotFoundError');
    return new Index(this, name, found.keyPath, found.multiEntry, found.unique);
  }
  createIndex(name: string, keyPath: string | string[], { unique = false, multiEntry = false }: IDBIndexParameters = {}) {
    if (this.shape.indexes.some((index) => index.name === name)) throw new DOMException(`There is an index ${name}`, 'ConstraintError');
    this.transaction.change('createIndex', this.name, [name, keyPath, { unique, multiEntry }]);
    this.shape.indexes.push({ name, keyPath, unique, multiEntry });
    return this.index(name);
  }
  deleteIndex(name: string) {
    this.transaction.change('deleteIndex', this.name, [name]);
    this.shape.indexes = this.shape.indexes.filter((index) => index.name !== name);
  }
}

class Transaction extends Source {
  oncomplete: ((event: Event) => unknown) | null = null;
  onerror: ((event: Event) => unknown) | null = null;
  onabort: ((event: Event) => unknown) | null = null;
  error: DOMException | null = null;
  readonly durability = 'default';
  private open = new Map<number, { request: Request; make: (value: unknown) => unknown }>();
  /** `closing`: the page wants no more in it, and its last answers are on their way. */
  private state: 'active' | 'closing' | 'ending' | 'over' = 'active';
  private calledOff = false;
  constructor(readonly db: RemoteDatabase, private line: Talk, readonly id: number, private names: string[], readonly mode: IDBTransactionMode) {
    super();
    this.rest();
  }
  get objectStoreNames() { return this.mode === 'versionchange' ? this.db.objectStoreNames : listOf(this.names); }
  objectStore(name: string) {
    if (this.state === 'over') throw new DOMException('The transaction is over', 'InvalidStateError');
    const shape = this.objectStoreNames.contains(name) ? this.db.shapes.get(name) : undefined;
    if (!shape) throw new DOMException(`No object store ${name}`, 'NotFoundError');
    return new Store(this, shape);
  }
  call<T>(source: Store | Index, place: { store: string; index?: string }, what: CallName, args: unknown[], request = new Request<unknown>(source, this), make = (value: unknown) => value): Request<T> {
    this.mustBeActive();
    if (this.mode === 'readonly' && ['put', 'add', 'delete', 'clear'].includes(what)) throw new DOMException('The transaction only reads', 'ReadOnlyError');
    const r = this.line.number();
    this.open.set(r, { request, make });
    this.line.say({ do: 'call', tx: this.id, r, ...place, what, args });
    return request as Request<T>;
  }
  change(what: 'createObjectStore' | 'deleteObjectStore' | 'createIndex' | 'deleteIndex', store: string, args: unknown[]) {
    if (this.mode !== 'versionchange') throw new DOMException('Only an upgrade changes a database', 'InvalidStateError');
    this.mustBeActive();
    this.line.say({ do: 'shape', tx: this.id, what, store, args });
  }
  commit() { this.mustBeActive(); this.state = 'closing'; this.rest(); }
  abort() {
    if (this.state !== 'active') throw new DOMException('The transaction is over', 'InvalidStateError');
    this.callOff();
  }
  private callOff() {
    this.state = 'ending';
    this.calledOff = true;
    this.line.say({ do: 'abort', tx: this.id });
  }
  private mustBeActive() { if (this.state !== 'active') throw new DOMException('The transaction is over', 'TransactionInactiveError'); }
  private end() { this.state = 'ending'; this.line.say({ do: 'commit', tx: this.id }); }
  /** Complete by itself once nothing is asked any more. */
  private rest() { afterPromises(() => { if (this.goesOn() && this.open.size === 0) this.end(); }); }
  private goesOn() { return this.state === 'active' || this.state === 'closing'; }

  result(r: number, value: unknown, error?: Failure) {
    const found = this.open.get(r);
    if (!found || this.calledOff) return;
    this.open.delete(r);
    if (!error) found.request.succeed(found.make(value));
    else {
      const why = failure(error);
      const ends = found.request.fail(why);
      this.tell('error', new Event('error', { bubbles: true }));
      if (ends && this.goesOn()) { this.error = why; this.callOff(); }
    }
    this.rest();
  }
  over(error: DOMException | null | undefined) {
    if (this.state === 'over') return;
    this.state = 'over';
    if (error === undefined) { this.tell('complete'); return; }
    this.error ??= error;
    for (const { request } of this.open.values()) request.fail(new DOMException('The transaction was called off', 'AbortError'));
    this.open.clear();
    this.tell('abort', new Event('abort', { bubbles: true }));
  }
}

class RemoteDatabase extends Source {
  onversionchange: ((event: Event) => unknown) | null = null;
  onclose: ((event: Event) => unknown) | null = null;
  onabort: ((event: Event) => unknown) | null = null;
  onerror: ((event: Event) => unknown) | null = null;
  shapes = new Map<string, StoreShape>();
  upgrade: Transaction | null = null;
  private closed = false;
  constructor(private line: Talk, private id: number, readonly name: string, public version: number, stores: StoreShape[]) { super(); this.take(stores); }
  take(stores: StoreShape[]) { this.shapes = new Map(stores.map((shape) => [shape.name, shape])); }
  get objectStoreNames() { return listOf(this.shapes.keys()); }
  transaction(stores: string | Iterable<string>, mode: IDBTransactionMode = 'readonly') {
    if (this.closed || this.upgrade) throw new DOMException('The database is closing', 'InvalidStateError');
    const names = typeof stores === 'string' ? [stores] : [...stores];
    if (!names.length) throw new DOMException('No object stores', 'InvalidAccessError');
    for (const name of names) if (!this.shapes.has(name)) throw new DOMException(`No object store ${name}`, 'NotFoundError');
    const tx = this.line.number();
    this.line.say({ do: 'begin', id: this.id, tx, stores: names, mode });
    return this.line.transactions(tx, new Transaction(this, this.line, tx, names, mode));
  }
  createObjectStore(name: string, { keyPath = null, autoIncrement = false }: IDBObjectStoreParameters = {}) {
    if (!this.upgrade) throw new DOMException('Only an upgrade changes a database', 'InvalidStateError');
    if (this.shapes.has(name)) throw new DOMException(`There is an object store ${name}`, 'ConstraintError');
    this.upgrade.change('createObjectStore', name, [name, { keyPath, autoIncrement }]);
    this.shapes.set(name, { name, keyPath, autoIncrement, indexes: [] });
    return this.upgrade.objectStore(name);
  }
  deleteObjectStore(name: string) {
    if (!this.upgrade || !this.shapes.has(name)) throw new DOMException(`No object store ${name}`, 'NotFoundError');
    this.upgrade.change('deleteObjectStore', name, [name]);
    this.shapes.delete(name);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.line.say({ do: 'close', id: this.id });
  }
  event(event: Event) { if (!this.closed) this.tell(event.type, event); }
  lost() { if (!this.closed) { this.closed = true; this.tell('close'); } }
}

interface Talk {
  say(said: StorageAsk): void;
  number(): number;
  transactions(id: number, transaction: Transaction): Transaction;
}

/** `indexedDB` with the storage at the other end of `line`. When the line ends, what was open fails as if the drive was pulled. */
export function remoteIndexedDB(line: Line): IDBFactory {
  let last = 0;
  let over = false;
  const databases = new Map<number, RemoteDatabase>();
  const transactions = new Map<number, Transaction>();
  const asked = new Map<number, { request: Request; name: string }>();
  const listing = new Map<number, { resolve: (names: IDBDatabaseInfo[]) => void; reject: (error: unknown) => void }>();

  const say = speak<StorageAsk, StorageAnswer>(line, hear, (error, unsaid) => {
    // A value that can't go over fails its own request, and not the line.
    if (unsaid?.do === 'call') hear({ say: 'result', tx: unsaid.tx, r: unsaid.r, error: { name: 'DataCloneError', message: (error as Error).message } });
    else console.error('[storage] SwarmOS was not understood:', error);
  });
  const talk: Talk = {
    say,
    number: () => ++last,
    transactions: (id, transaction) => { transactions.set(id, transaction); return transaction; },
  };

  function hear(said: StorageAnswer): void {
    switch (said.say) {
      case 'names': listing.get(said.id)?.resolve(said.names); listing.delete(said.id); return;
      case 'versionchange': databases.get(said.id)?.event(new VersionEvent('versionchange', said.from, said.to)); return;
      case 'result': transactions.get(said.tx)?.result(said.r, said.value, said.error); return;
      case 'complete':
      case 'aborted': {
        const transaction = transactions.get(said.tx);
        transactions.delete(said.tx);
        transaction?.over(said.say === 'complete' ? undefined : said.error && failure(said.error));
        return;
      }
    }
    const open = asked.get(said.id);
    if (!open) return;
    const { request, name } = open;
    switch (said.say) {
      case 'blocked': request.event(new VersionEvent('blocked', said.from, said.to)); return;
      case 'upgrade': {
        const database = new RemoteDatabase(talk, said.id, name, said.to, said.stores);
        databases.set(said.id, database);
        database.upgrade = new Transaction(database, talk, said.tx, [], 'versionchange');
        transactions.set(said.tx, database.upgrade);
        request.result = database;
        request.transaction = database.upgrade;
        request.readyState = 'done';
        // An upgrade that throws is called off, as in a browser. An EventTarget keeps the error to itself, so it is looked for.
        const { onupgradeneeded } = request;
        request.onupgradeneeded = (event) => {
          try { onupgradeneeded?.call(request, event); } catch (error) {
            console.error('[storage] The upgrade failed:', error);
            database.upgrade?.abort();
          }
        };
        request.event(new VersionEvent('upgradeneeded', said.from, said.to));
        return;
      }
      case 'opened': {
        const database = databases.get(said.id) ?? new RemoteDatabase(talk, said.id, name, said.version, said.stores);
        database.upgrade = null;
        database.take(said.stores);
        databases.set(said.id, database);
        request.transaction = null;
        asked.delete(said.id);
        request.succeed(database);
        return;
      }
      case 'dropped': asked.delete(said.id); request.succeed(undefined); return;
      case 'refused': asked.delete(said.id); databases.delete(said.id); request.result = undefined; request.transaction = null; request.fail(failure(said.error)); return;
    }
  }

  line.onEnd(() => {
    over = true;
    for (const transaction of transactions.values()) transaction.over(gone());
    for (const { request } of asked.values()) request.fail(gone());
    for (const { reject } of listing.values()) reject(gone());
    for (const database of databases.values()) database.lost();
    for (const each of [transactions, asked, listing, databases]) each.clear();
  });

  const ask = (name: string, said: (id: number) => StorageAsk) => {
    const request = new Request();
    const id = ++last;
    if (over) setTimeout(() => request.fail(gone()));
    else {
      asked.set(id, { request, name });
      say(said(id));
    }
    return request;
  };
  return {
    open: (name: string, version?: number) => {
      if (version !== undefined && !(version >= 1)) throw new TypeError('A version is 1 or more');
      return ask(name, (id) => ({ do: 'open', id, name, ...(version !== undefined && { version: Math.floor(version) }) }));
    },
    deleteDatabase: (name: string) => ask(name, (id) => ({ do: 'drop', id, name })),
    databases: () => new Promise<IDBDatabaseInfo[]>((resolve, reject) => {
      if (over) return reject(gone());
      const id = ++last;
      listing.set(id, { resolve, reject });
      say({ do: 'names', id });
    }),
    // The keys are compared by the browser's own, which knows their order.
    cmp: (a: unknown, b: unknown) => nativeCompare(a, b),
  } as unknown as IDBFactory;
}

const native = globalThis.indexedDB;
const nativeCompare = (a: unknown, b: unknown) => native.cmp(a, b);
