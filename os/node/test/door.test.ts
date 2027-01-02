// The page's IndexedDB with the node's storage at the other end: what SWARM relies on in a browser's.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { after, test } from 'node:test'
import os from 'node:os'
import type { Line } from '@/lib/osNode/wire'

const home = process.env.SWARM_NODE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-node-'))
const { storage } = await import('../src/globals.mjs')
after(() => { storage.close(); fs.rmSync(home, { recursive: true, force: true }) })
const { remoteIndexedDB } = await import('@/lib/osNode/remoteStorage')
const { serveStorage } = await import('../src/storageDoor')
const { lineOf, openDoor } = await import('../src/door')

/** Two ends of a line, that says things later and in order, as a socket does. */
function pair(): { page: Line; node: Line; end: () => void } {
  const side = () => ({ texts: [] as ((text: string) => void)[], ends: [] as (() => void)[] })
  const a = side(), b = side()
  const line = (mine: typeof a, theirs: typeof a): Line => ({
    send: (text) => setImmediate(() => theirs.texts.forEach((each) => each(text))),
    onText: (listener) => mine.texts.push(listener),
    onEnd: (listener) => mine.ends.push(listener),
  })
  return { page: line(a, b), node: line(b, a), end: () => [...a.ends, ...b.ends].forEach((each) => each()) }
}
function open() {
  const line = pair()
  serveStorage(line.node)
  return { idb: remoteIndexedDB(line.page), end: line.end }
}
const done = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
const over = (tx: IDBTransaction) => new Promise<string>((resolve) => { tx.oncomplete = () => resolve('complete'); tx.onabort = () => resolve(tx.error?.name ?? 'aborted') })
const openDb = (idb: IDBFactory, name: string, version?: number, upgrade?: (db: IDBDatabase, tx: IDBTransaction, event: IDBVersionChangeEvent) => void) => {
  const request = idb.open(name, version)
  request.onupgradeneeded = (event) => upgrade?.(request.result, request.transaction!, event)
  return done(request)
}
const people = (idb: IDBFactory, name: string) => openDb(idb, name, 1, (db) => {
  const store = db.createObjectStore('people', { keyPath: 'id' })
  store.createIndex('town', 'town')
  store.createIndex('mail', 'mail', { unique: true })
  store.put({ id: 'first', town: 'Rome', mail: 'f' })
  db.createObjectStore('log', { autoIncrement: true })
})

test('the page and the engine see the same databases', async () => {
  const { idb } = open()
  const db = await people(idb, 'same')
  assert.deepEqual([...db.objectStoreNames], ['log', 'people'])
  const value = { id: 'ada', town: 'Turin', mail: 'a', bytes: new Uint8Array([1, 2]), at: new Date(5), map: new Map([[1, new Set(['x'])]]), none: undefined, far: Infinity, $: 'mine' }
  const tx = db.transaction(['people', 'log'], 'readwrite')
  const key = done(tx.objectStore('log').add('one'))
  tx.objectStore('people').put(value)
  assert.equal(await over(tx), 'complete')
  assert.equal(await key, 1)

  const engine = await openDb(indexedDB, 'same')
  assert.deepEqual(await done(engine.transaction('people').objectStore('people').get('ada')), value)
  const theirs = engine.transaction('people', 'readwrite')
  theirs.objectStore('people').put({ id: 'bob', town: 'Turin', mail: 'b' })
  await over(theirs)
  const store = db.transaction('people').objectStore('people')
  assert.deepEqual(await done(store.index('town').getAllKeys('Turin')), ['ada', 'bob'])
  assert.deepEqual(await done(store.get('ada')), value)
  assert.deepEqual((await done(store.index('mail').get('b'))).id, 'bob')
  assert.equal(await done(store.count(IDBKeyRange.bound('a', 'b'))), 1)
  assert.deepEqual(await done(store.getAllKeys(IDBKeyRange.lowerBound('ada', true), 1)), ['bob'])
  assert.ok((await idb.databases()).some(({ name, version }) => name === 'same' && version === 1))
})

test('a transaction goes on while its answers ask more, and nobody writes in between', async () => {
  const { idb } = open()
  const db = await openDb(idb, 'count', 1, (db) => { db.createObjectStore('n').put(0, 'n') })
  const engine = await openDb(indexedDB, 'count')
  const add = async (from: IDBDatabase) => {
    const tx = from.transaction('n', 'readwrite'), store = tx.objectStore('n'), ended = over(tx)
    const n = await done(store.get('n') as IDBRequest<number>)
    await Promise.resolve().then(() => {}).then(() => {})
    store.put(n + 1, 'n')
    return ended
  }
  const ends = await Promise.all(Array.from({ length: 40 }, (_, i) => add(i % 2 ? db : engine)))
  assert.ok(ends.every((end) => end === 'complete'))
  assert.equal(await done(db.transaction('n').objectStore('n').get('n')), 40)
  const ending = db.transaction('n'), late = ending.objectStore('n')
  await over(ending)
  assert.throws(() => late.get('n'), { name: 'TransactionInactiveError' })
})

test('what fails or is called off leaves nothing, unless the page says to go on', async () => {
  const { idb } = open()
  const db = await people(idb, 'fails')
  const tx = db.transaction('people', 'readwrite'), ended = over(tx)
  tx.objectStore('people').put({ id: 'x', town: 'Bonn', mail: 'x' })
  tx.objectStore('people').put({ id: 'y', town: 'Bonn', mail: 'x' })
  assert.equal(await ended, 'ConstraintError')
  const stays = db.transaction('people', 'readwrite'), stayed = over(stays)
  stays.objectStore('people').put({ id: 'x', town: 'Bonn', mail: 'x' })
  stays.objectStore('people').add({ id: 'x', town: 'Bonn', mail: 'z' }).onerror = (event) => event.preventDefault()
  assert.equal(await stayed, 'complete')
  const closed = db.transaction('people', 'readwrite'), closes = over(closed)
  closed.objectStore('people').add({ id: 'twice', town: 'Bonn', mail: '1' })
  closed.objectStore('people').add({ id: 'twice', town: 'Bonn', mail: '2' })
  closed.commit()
  assert.throws(() => closed.objectStore('people').clear(), { name: 'TransactionInactiveError' })
  assert.equal(await closes, 'ConstraintError')
  const off = db.transaction('people', 'readwrite'), ends = over(off)
  const lost = done(off.objectStore('people').clear()).catch((error) => error.name)
  off.abort()
  assert.equal(await ends, 'aborted')
  assert.equal(await lost, 'AbortError')
  assert.deepEqual(await done(db.transaction('people').objectStore('people').getAllKeys()), ['first', 'x'])
  assert.throws(() => db.transaction('people').objectStore('people').put({ id: 'z' }), { name: 'ReadOnlyError' })
  assert.throws(() => db.transaction('nothing'), { name: 'NotFoundError' })
  db.close()
  await assert.rejects(openDb(idb, 'fails', 2, () => { throw new Error('no') }), { name: 'AbortError' })
  assert.equal((await openDb(idb, 'fails')).version, 1)
})

test('cursors go both ways, over what changes under them', async () => {
  const { idb } = open()
  const db = await openDb(idb, 'walk', 1, (db) => { const s = db.createObjectStore('s', { keyPath: 'id' }); s.createIndex('kind', 'kind'); for (let id = 0; id < 9; id++) s.put({ id, kind: id % 3 }) })
  const walk = (source: IDBObjectStore | IDBIndex, query: IDBKeyRange | null, direction: IDBCursorDirection, each: (cursor: IDBCursorWithValue) => void) => new Promise<unknown[]>((resolve) => {
    const seen: unknown[] = []
    const request = source.openCursor(query, direction)
    request.onsuccess = () => { const cursor = request.result; if (!cursor) return resolve(seen); seen.push([cursor.key, cursor.primaryKey]); each(cursor) }
  })
  const store = (mode?: IDBTransactionMode) => db.transaction('s', mode).objectStore('s')
  assert.deepEqual(await walk(store().index('kind'), IDBKeyRange.lowerBound(1), 'next', (c) => c.continue()), [[1, 1], [1, 4], [1, 7], [2, 2], [2, 5], [2, 8]])
  assert.deepEqual(await walk(store(), null, 'prev', (c) => c.advance(4)), [[8, 8], [4, 4], [0, 0]])
  assert.deepEqual(await walk(store(), null, 'next', (c) => c.continue((c.key as number) + 3)), [[0, 0], [3, 3], [6, 6]])
  assert.deepEqual(await walk(store('readwrite'), IDBKeyRange.upperBound(5, true), 'next', (c) => { if (c.value.id % 2) c.delete(); else c.update({ ...c.value, kind: 'even' }); c.continue() }), [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]])
  assert.deepEqual(await done(store().index('kind').getAllKeys('even')), [0, 2, 4])
  assert.deepEqual(await done(store().getAllKeys()), [0, 2, 4, 5, 6, 7, 8])
})

test('a newer version asks the others to close, and a page that is gone holds nobody up', async () => {
  const one = open(), two = open()
  const db = await people(one.idb, 'versions')
  let asked = 0
  db.onversionchange = (event) => { asked = event.newVersion!; db.close() }
  const newer = await openDb(two.idb, 'versions', 2, (db, tx, event) => { assert.equal(event.oldVersion, 1); db.deleteObjectStore('log'); tx.objectStore('people').deleteIndex('mail'); db.createObjectStore('extra') })
  assert.equal(asked, 2)
  assert.deepEqual([...newer.objectStoreNames], ['extra', 'people'])
  assert.deepEqual([...newer.transaction('people').objectStore('people').indexNames], ['town'])
  await assert.rejects(openDb(one.idb, 'versions', 1), { name: 'VersionError' })

  const tx = newer.transaction('people', 'readwrite'), ended = over(tx)
  await done(tx.objectStore('people').put({ id: 'half' }))
  tx.objectStore('people').put({ id: 'half2' })
  two.end()
  assert.equal(await ended, 'UnknownError')
  const engine = await openDb(indexedDB, 'versions', 3)
  assert.deepEqual(await done(engine.transaction('people').objectStore('people').getAllKeys()), ['first'])
  await assert.rejects(openDb(two.idb, 'versions'), { name: 'UnknownError' })
  engine.close()
  await done(one.idb.deleteDatabase('versions'))
  assert.ok(!(await indexedDB.databases()).some(({ name }) => name === 'versions'))
})

test('keys go over, those that may not be taken out too, and what can not go over is refused', async () => {
  const { idb } = open()
  const db = await openDb(idb, 'keys', 1, (db) => { db.createObjectStore('k') })
  const engine = await openDb(indexedDB, 'keys')
  const iv = new Uint8Array(12)
  for (const extractable of [true, false]) {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt'])
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new Uint8Array([7]))
    const opens = async (theirs: { key: CryptoKey }) => {
      assert.deepEqual(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, theirs.key, sealed)), new Uint8Array([7]))
      assert.equal(theirs.key.extractable, extractable)
    }
    const tx = db.transaction('k', 'readwrite')
    tx.objectStore('k').put({ key }, 1)
    assert.equal(await over(tx), 'complete')
    await opens(await done(engine.transaction('k').objectStore('k').get(1)))
    await opens(await done(db.transaction('k').objectStore('k').get(1)))
  }
  const no = db.transaction('k', 'readwrite'), ended = over(no)
  no.objectStore('k').put({ blob: new Blob(['x']) }, 2)
  assert.equal(await ended, 'DataCloneError')
  const own = engine.transaction('k', 'readwrite')
  own.objectStore('k').put({ search: /x/ }, 3)
  await over(own)
  await assert.rejects(done(db.transaction('k').objectStore('k').get(3)), { name: 'DataCloneError' })
})

test('the door answers questions, keeps others out, and is the storage of a page', async () => {
  const place = path.join(home, 'door.sock')
  const server = openDoor(place, { status: () => ({ fine: 'yes' }) })
  const ask = (text: string) => new Promise<string>((resolve) => {
    let heard = ''
    const socket = net.connect(place, () => socket.write(text))
    socket.setEncoding('utf8').on('data', (part) => { heard += part }).on('close', () => resolve(heard)).on('error', () => {})
  })
  assert.equal(await ask('{"ask":"status"}\n'), '{"fine":"yes"}\n')
  assert.equal(await ask('{"ask":"toString"}\n'), '{"error":"unknown"}\n')
  assert.match(await ask('nonsense\n'), /error/)
  assert.equal(await ask('x'.repeat(300_000)), '')
  assert.equal(fs.statSync(place).mode & 0o077, 0)

  const socket = net.connect(place)
  socket.write('{"ask":"storage"}\n')
  const idb = remoteIndexedDB(lineOf(socket))
  const db = await openDb(idb, 'door', 1, (db) => { db.createObjectStore('chunks', { keyPath: 'ref' }) })
  const cipher = 'ä\n'.repeat(700_000)
  for (let i = 0; i < 20; i++) {
    const tx = db.transaction('chunks', 'readwrite')
    tx.objectStore('chunks').put({ ref: `c${i}`, cipher })
    assert.equal(await over(tx), 'complete')
  }
  const all = await done(db.transaction('chunks').objectStore('chunks').getAll())
  assert.ok(all.length === 20 && all.every((each) => each.cipher === cipher))
  const gone = over(db.transaction('chunks', 'readwrite'))
  const closed = new Promise<void>((resolve) => { db.onclose = () => resolve() })
  socket.destroy()
  assert.equal(await gone, 'UnknownError')
  await closed
  server.close()
})
