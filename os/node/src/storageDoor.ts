// Serves the node's IndexedDB to SWARM's page (src/lib/osNode/remoteStorage.ts) over a line that is the person's own. The page
// gets what a second window of a browser gets: the same databases under the same rules, beside the engine.
import { speak, type Line } from '@/lib/osNode/wire'
import { CALLS, type Failure, type RangeShape, type StorageAnswer, type StorageAsk, type StoreShape } from '@/lib/osNode/storageWords'
import type { CursorAt } from '@/lib/osNode/remoteStorage'

/** storage.mjs: a transaction that is held stays open while the page thinks, and without it is complete once it rests. */
type Held = IDBTransaction & { hold(): void; release(): void; wake(): void }

const failure = (error: unknown): Failure => ({ name: (error as Error)?.name ?? 'UnknownError', message: (error as Error)?.message ?? '' })
const shapesOf = (database: IDBDatabase, upgrade?: IDBTransaction): StoreShape[] => {
  const names = [...database.objectStoreNames]
  if (!names.length) return []
  const transaction = upgrade ?? database.transaction(names)
  return names.map((name) => {
    const store = transaction.objectStore(name)
    const indexes = [...store.indexNames].map((each) => {
      const { keyPath, multiEntry, unique } = store.index(each)
      return { name: each, keyPath, multiEntry, unique }
    })
    return { name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes }
  })
}
const queryOf = (said: unknown) => {
  const { range, key } = said as { range?: RangeShape; key?: unknown }
  if (!range) return key as IDBValidKey | undefined
  const { lower, upper, lowerOpen, upperOpen } = range
  if (upper === undefined) return IDBKeyRange.lowerBound(lower, lowerOpen)
  return lower === undefined ? IDBKeyRange.upperBound(upper, upperOpen) : IDBKeyRange.bound(lower, upper, lowerOpen, upperOpen)
}

export function serveStorage(line: Line): void {
  const databases = new Map<number, IDBDatabase>()
  const transactions = new Map<number, Held>()
  let ended = false
  const say = speak<StorageAnswer, StorageAsk>(line, (said) => {
    try { take(said) } catch (error) {
      if ('r' in said) say({ say: 'result', tx: said.tx, r: said.r, error: failure(error) })
      else if ('tx' in said) fail(said.tx, error)
      else if ('id' in said) say({ say: 'refused', id: said.id, error: failure(error) })
    }
  }, (error, unsaid) => {
    // Such as a key that was made never to be taken out. The page hears that, and is not left waiting.
    if (unsaid?.say === 'result') say({ say: 'result', tx: unsaid.tx, r: unsaid.r, error: { name: 'DataCloneError', message: (error as Error).message } })
    else console.error('[storage] The page was not understood:', error)
  })

  /** What can't be answered to one request ends the transaction it was for. */
  function fail(tx: number, error: unknown) {
    const transaction = transactions.get(tx)
    if (!transaction) return say({ say: 'aborted', tx, error: failure(error) })
    try { transaction.abort() } catch { /* it is over already */ }
  }

  function watch(tx: number, transaction: Held) {
    transactions.set(tx, transaction)
    transaction.hold()
    transaction.addEventListener('complete', () => { transactions.delete(tx); say({ say: 'complete', tx }) })
    transaction.addEventListener('abort', () => { transactions.delete(tx); say({ say: 'aborted', tx, error: transaction.error && failure(transaction.error) }) })
  }

  function take(said: StorageAsk) {
    if (said.do === 'open') {
      const { id, name, version } = said
      const request = indexedDB.open(name, version)
      // The number of an upgrade's transaction is its database's below zero, so it meets none of the page's own.
      request.onupgradeneeded = ({ oldVersion, newVersion }) => {
        const transaction = request.transaction as Held
        databases.set(id, request.result)
        watch(-id, transaction)
        say({ say: 'upgrade', id, tx: -id, from: oldVersion, to: newVersion!, stores: shapesOf(request.result, transaction) })
        if (ended) transaction.abort()
      }
      request.onblocked = (event) => say({ say: 'blocked', id, from: event.oldVersion, to: event.newVersion })
      request.onerror = () => { databases.delete(id); say({ say: 'refused', id, error: failure(request.error) }) }
      request.onsuccess = () => {
        const database = request.result
        if (ended) return database.close()
        databases.set(id, database)
        database.onversionchange = (event) => say({ say: 'versionchange', id, from: event.oldVersion, to: event.newVersion })
        say({ say: 'opened', id, version: database.version, stores: shapesOf(database) })
      }
      return
    }
    if (said.do === 'close') {
      databases.get(said.id)?.close()
      databases.delete(said.id)
      return
    }
    if (said.do === 'drop') {
      const { id } = said
      const request = indexedDB.deleteDatabase(said.name)
      request.onblocked = (event) => say({ say: 'blocked', id, from: event.oldVersion, to: event.newVersion })
      request.onerror = () => say({ say: 'refused', id, error: failure(request.error) })
      request.onsuccess = () => say({ say: 'dropped', id })
      return
    }
    if (said.do === 'names') {
      void indexedDB.databases().then((names) => say({ say: 'names', id: said.id, names }))
      return
    }
    if (said.do === 'begin') {
      const database = databases.get(said.id)
      if (!database) throw new DOMException('The database is closed', 'InvalidStateError')
      watch(said.tx, database.transaction(said.stores, said.mode) as Held)
      return
    }

    const transaction = transactions.get(said.tx)
    // It was called off meanwhile, and the page has been told.
    if (!transaction) return
    transaction.wake()
    if (said.do === 'commit') return transaction.release()
    if (said.do === 'abort') return transaction.abort()
    if (said.do === 'shape') {
      const { what, store, args } = said
      if (what === 'createObjectStore' || what === 'deleteObjectStore') (transaction.db[what] as (...args: unknown[]) => unknown)(...args)
      else if (what === 'createIndex' || what === 'deleteIndex') (transaction.objectStore(store)[what] as (...args: unknown[]) => unknown)(...args)
      return
    }

    const { tx, r, what, args } = said
    if (!CALLS.includes(what)) throw new DOMException(`Unknown: ${String(what)}`, 'NotSupportedError')
    const store = transaction.objectStore(said.store)
    const source = said.index === undefined ? store : store.index(said.index)
    const answer = <T>(request: IDBRequest<T>, read = (result: T): unknown => result, isDone = (_: T) => true) => {
      request.onsuccess = () => { if (isDone(request.result)) say({ say: 'result', tx, r, value: read(request.result) }) }
      // The page decides whether its transaction goes on.
      request.onerror = (event) => { event.preventDefault(); say({ say: 'result', tx, r, error: failure(request.error) }) }
    }
    if (what === 'walk') {
      const [query, direction, values, from, skip] = args as [unknown, IDBCursorDirection, boolean, CursorAt | null, number]
      const request = source[values ? 'openCursor' : 'openKeyCursor'](queryOf(query) as IDBKeyRange, direction) as IDBRequest<IDBCursor | null>
      let left = skip
      let isBack = !from
      const back = direction.startsWith('prev') ? -1 : 1
      answer<IDBCursor | null>(request, (at) => at && { key: at.key, primaryKey: at.primaryKey, value: values ? (at as IDBCursorWithValue).value : undefined }, (at) => {
        if (!at || !from) return true
        if (!isBack) {
          // Back to where the page stood, which may be gone by now.
          const apart = indexedDB.cmp(at.key, from.key) * back || (direction.endsWith('unique') ? 0 : indexedDB.cmp(at.primaryKey, from.primaryKey) * back)
          if (apart < 0) { at.continue(indexedDB.cmp(at.key, from.key) ? from.key : undefined); return false }
          isBack = true
          if (apart > 0) left--
        }
        if (from.to !== undefined) {
          if (indexedDB.cmp(at.key, from.to) * back >= 0) return true
          at.continue(from.to)
          return false
        }
        if (left <= 0) return true
        left--
        at.continue()
        return false
      })
      return
    }
    if (what === 'put' || what === 'add') return answer(store[what](args[0], args[1] as IDBValidKey | undefined))
    if (what === 'clear') return answer(store.clear())
    if (what === 'delete') return answer(store.delete(queryOf(args[0])!))
    answer(source[what as 'getAll'](queryOf(args[0]), args[1] as number | undefined) as IDBRequest<unknown>)
  }

  // A page that is gone can't finish what it began.
  line.onEnd(() => {
    ended = true
    for (const transaction of [...transactions.values()]) { try { transaction.abort() } catch { /* it is over already */ } }
    for (const database of databases.values()) database.close()
    databases.clear()
  })
}
