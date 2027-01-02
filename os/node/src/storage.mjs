// The storage of SWARM's engine on SwarmOS: IndexedDB and localStorage, kept in one SQLite file.
//
// The rules of IndexedDB (versions, indexes, cursors, the order of transactions) are fake-indexeddb's, which keeps all it
// has in memory. Here only the keys and the indexes stay in memory. What a transaction changed goes to the file in one
// piece just before the engine hears that it is complete, and every value is read from there when somebody asks for it. So
// gigabytes of pieces take no memory, and a cut of the power leaves each transaction done or not begun. What is complete
// survives it, but for the newest pieces of files and the newest of localStorage, which are not worth a wait on a slow drive.
import fs from 'node:fs'
import path from 'node:path'
import v8 from 'node:v8'
import { createPrivateKey, createPublicKey, createSecretKey, KeyObject } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import * as idb from 'fake-indexeddb'
import { likeStorage } from '../../../src/lib/osNode/likeStorage.mjs'
// fake-indexeddb does not offer its inner parts by name, and package.json holds it at one exact version.
import Database from '../node_modules/fake-indexeddb/build/esm/lib/Database.js'
import Index from '../node_modules/fake-indexeddb/build/esm/lib/Index.js'
import ObjectStore from '../node_modules/fake-indexeddb/build/esm/lib/ObjectStore.js'
import RecordStore from '../node_modules/fake-indexeddb/build/esm/lib/RecordStore.js'

export const TABLES = `
  CREATE TABLE IF NOT EXISTS databases (name TEXT PRIMARY KEY, version REAL NOT NULL) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS stores (id INTEGER PRIMARY KEY AUTOINCREMENT, database TEXT NOT NULL, name TEXT NOT NULL,
    path TEXT NOT NULL, generator REAL, indexes TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS records (id INTEGER PRIMARY KEY, store INTEGER NOT NULL, key TEXT NOT NULL, found TEXT, value BLOB NOT NULL,
    UNIQUE (store, key));
  CREATE TABLE IF NOT EXISTS local (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;`

// ── Keys, as a text that is the same for the same key ──
const part = (key) => {
  if (typeof key === 'string') return key
  if (typeof key === 'number') return Number.isFinite(key) ? (key === 0 ? 0 : key) : { n: String(key) }
  if (key instanceof Date) return { d: key.getTime() }
  if (Array.isArray(key)) return key.map(part)
  const bytes = ArrayBuffer.isView(key) ? Buffer.from(key.buffer, key.byteOffset, key.byteLength) : Buffer.from(key)
  return { b: bytes.toString('base64') }
}
const whole = (said) => {
  if (Array.isArray(said)) return said.map(whole)
  if (typeof said !== 'object') return said
  if ('n' in said) return Number(said.n)
  if ('d' in said) return new Date(said.d)
  const bytes = Buffer.from(said.b, 'base64')
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
}
const toText = (key) => JSON.stringify(part(key))
const fromText = (text) => whole(JSON.parse(text))

// ── Values: what a structured clone holds, and the keys of WebCrypto, which the engine closes its identity with ──
const MARK = '\u0001swarm-key'

/** The value with every CryptoKey as plain data, or the value itself when it has none. */
function plain(value, seen = new Map()) {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value
  if (value instanceof CryptoKey) {
    const key = KeyObject.from(value)
    const bytes = key.type === 'secret' ? key.export() : key.export({ format: 'der', type: key.type === 'private' ? 'pkcs8' : 'spki' })
    return { [MARK]: 1, kind: key.type, bytes, algorithm: value.algorithm, extractable: value.extractable, usages: [...value.usages] }
  }
  if (value instanceof Blob) throw new DOMException('SwarmOS keeps no Blob', 'DataCloneError')
  if (seen.has(value)) return seen.get(value)
  seen.set(value, value)
  if (value instanceof Map || value instanceof Set) {
    for (const each of value instanceof Map ? [...value.keys(), ...value.values()] : value) {
      if (plain(each, seen) !== each) throw new DOMException('SwarmOS keeps no key inside a Map or a Set', 'DataCloneError')
    }
    return value
  }
  let copy = null
  for (const [name, each] of Object.entries(value)) {
    const said = plain(each, seen)
    if (said !== each) {
      copy ??= Array.isArray(value) ? [...value] : { ...value }
      copy[name] = said
    }
  }
  if (copy) seen.set(value, copy)
  return copy ?? value
}
/** Puts the keys back in their places. */
function alive(value, seen = new Set()) {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || seen.has(value)) return value
  if (value[MARK]) {
    const bytes = Buffer.from(value.bytes)
    const key = value.kind === 'secret' ? createSecretKey(bytes)
      : value.kind === 'private' ? createPrivateKey({ key: bytes, format: 'der', type: 'pkcs8' })
        : createPublicKey({ key: bytes, format: 'der', type: 'spki' })
    return key.toCryptoKey(value.algorithm, value.extractable, value.usages)
  }
  seen.add(value)
  for (const name of Object.keys(value)) {
    const each = value[name]
    if (typeof each === 'object' && each !== null) {
      const said = alive(each, seen)
      if (said !== each) value[name] = said
    }
  }
  return value
}
// Not v8.serialize: what it gives back shares one large buffer, and a browser gives each typed array its own.
function toBytes(value) {
  const writer = new v8.Serializer()
  writer.writeHeader()
  writer.writeValue(plain(value))
  return writer.releaseBuffer()
}
function fromBytes(bytes) {
  const reader = new v8.Deserializer(bytes)
  reader.readHeader()
  const value = reader.readValue()
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(MARK) ? alive(value) : value
}

// ── What changed in a store since its last transaction: the text of the key → its record, or null when it went ──
for (const name of ['put', 'delete', 'clear']) {
  const before = RecordStore.prototype[name]
  RecordStore.prototype[name] = function (...args) {
    const gave = before.apply(this, args)
    if (this.changed) {
      if (name === 'put') this.changed.set(toText(args[0].key), args[0])
      else for (const record of gave) this.changed.set(toText(record.key), null)
    }
    return gave
  }
}

/** Opens the storage in `folder`, which only this person reads. Throws when another engine has it open. */
export function openStorage(folder) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  fs.chmodSync(folder, 0o700)
  const file = path.join(folder, 'swarm.db')
  fs.closeSync(fs.openSync(file, 'a', 0o600))
  const sql = new DatabaseSync(file)
  // One engine at a time: two with one identity would be two people on SWARM.
  sql.exec('PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; BEGIN IMMEDIATE; COMMIT')
  sql.exec(TABLES)

  const readValue = sql.prepare('SELECT value FROM records WHERE store = ? AND key = ?')
  const putRecord = sql.prepare(`INSERT INTO records (store, key, found, value) VALUES (?, ?, ?, ?)
    ON CONFLICT (store, key) DO UPDATE SET found = excluded.found, value = excluded.value`)
  const putFound = sql.prepare('UPDATE records SET found = ? WHERE store = ? AND key = ?')
  const dropRecord = sql.prepare('DELETE FROM records WHERE store = ? AND key = ?')
  const putGenerator = sql.prepare('UPDATE stores SET generator = ? WHERE id = ?')

  /** From here on the record's value is read from the file. */
  const letGo = (record, store, text) => Object.defineProperty(record, 'value', {
    enumerable: true,
    configurable: true,
    get: () => {
      const row = readValue.get(store, text)
      if (!row) throw new DOMException('The value is gone from the drive', 'UnknownError')
      return fromBytes(row.value)
    },
  })

  const shapeOf = (raw) => JSON.stringify([...raw.rawIndexes.values()].map(({ name, keyPath, multiEntry, unique }) => ({ name, keyPath, multiEntry, unique })))
  /** The places of a value in the store's indexes, so that they are there at the next start without reading the value. */
  const foundIn = (raw, value) => {
    if (raw.rawIndexes.size === 0) return null
    const found = {}
    for (const index of raw.rawIndexes.values()) {
      const key = index.getIndexKey(value)
      if (key !== undefined) found[index.name] = part(key)
    }
    return JSON.stringify(found)
  }

  function load(database) {
    for (const row of sql.prepare('SELECT * FROM stores WHERE database = ? ORDER BY id').all(database.name)) {
      const raw = new ObjectStore(database, row.name, JSON.parse(row.path), row.generator !== null)
      if (raw.keyGenerator) raw.keyGenerator.num = row.generator
      for (const { name, keyPath, multiEntry, unique } of JSON.parse(row.indexes)) {
        const index = new Index(raw, name, keyPath, multiEntry, unique)
        index.initialized = true
        raw.rawIndexes.set(name, index)
      }
      for (const { key: text, found } of sql.prepare('SELECT key, found FROM records WHERE store = ?').iterate(row.id)) {
        const key = fromText(text)
        raw.records.put(letGo({ key }, row.id, text))
        for (const [name, said] of Object.entries(found ? JSON.parse(found) : {})) {
          const index = raw.rawIndexes.get(name)
          const at = whole(said)
          for (const each of index.multiEntry && Array.isArray(at) ? at : [at]) index.records.put({ key: each, value: key })
        }
      }
      raw.kept = { id: row.id, shape: row.indexes }
      raw.records.changed = new Map()
      database.rawObjectStores.set(row.name, raw)
    }
  }

  /** Every database of the engine. Its records are looked up when it is first opened. */
  class Databases extends Map {
    asleep = new Set()
    get(name) {
      const database = super.get(name)
      if (database && this.asleep?.delete(name)) load(database)
      return database
    }
    delete(name) {
      sql.exec('BEGIN')
      try {
        sql.prepare('DELETE FROM records WHERE store IN (SELECT id FROM stores WHERE database = ?)').run(name)
        sql.prepare('DELETE FROM stores WHERE database = ?').run(name)
        sql.prepare('DELETE FROM databases WHERE name = ?').run(name)
        sql.exec('COMMIT')
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
      this.asleep.delete(name)
      return super.delete(name)
    }
  }

  /** Writes what one transaction changed. All of it is in the file after this, or none when it throws. */
  function keep(transaction) {
    const database = transaction.db._rawDatabase
    const upgrade = transaction.mode === 'versionchange'
    const raws = upgrade ? [...database.rawObjectStores.values()] : [...transaction._scope].map((name) => database.rawObjectStores.get(name))
    if (!upgrade && !raws.some((raw) => raw?.records.changed.size)) return
    const after = []
    // FULL waits until the drive has it. A piece can be fetched again, and there are many.
    const isBulk = !upgrade && [...transaction._scope].every((name) => name === 'chunks')
    sql.exec(`PRAGMA synchronous = ${isBulk ? 'NORMAL' : 'FULL'}`)
    sql.exec('BEGIN')
    try {
      if (upgrade) {
        sql.prepare('INSERT INTO databases (name, version) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET version = excluded.version').run(database.name, database.version)
        const stay = new Set(raws.map((raw) => raw.kept?.id))
        for (const { id } of sql.prepare('SELECT id FROM stores WHERE database = ?').all(database.name)) {
          if (stay.has(id)) continue
          sql.prepare('DELETE FROM records WHERE store = ?').run(id)
          sql.prepare('DELETE FROM stores WHERE id = ?').run(id)
        }
      }
      for (const raw of raws) {
        if (!raw) continue
        let { id } = raw.kept ?? {}
        let changed = raw.records.changed
        if (upgrade) {
          const shape = shapeOf(raw)
          if (id === undefined) {
            id = Number(sql.prepare('INSERT INTO stores (database, name, path, generator, indexes) VALUES (?, ?, ?, ?, ?)')
              .run(database.name, raw.name, JSON.stringify(raw.keyPath), raw.keyGenerator?.num ?? null, shape).lastInsertRowid)
            changed = new Map([...raw.records.values()].map((record) => [toText(record.key), record]))
          } else {
            sql.prepare('UPDATE stores SET name = ?, indexes = ? WHERE id = ?').run(raw.name, shape, id)
            if (shape !== raw.kept.shape) {
              for (const record of raw.records.values()) {
                const text = toText(record.key)
                if (!changed.has(text)) putFound.run(foundIn(raw, record.value), id, text)
              }
            }
          }
          after.push(() => { raw.kept = { id, shape } })
        }
        for (const [text, record] of changed) {
          if (!record) dropRecord.run(id, text)
          else {
            const { value } = record
            putRecord.run(id, text, foundIn(raw, value), toBytes(value))
            after.push(() => letGo(record, id, text))
          }
        }
        if (raw.keyGenerator) putGenerator.run(raw.keyGenerator.num, id)
        after.push(() => { raw.records.changed = new Map() })
      }
      sql.exec('COMMIT')
    } catch (error) {
      if (sql.isTransaction) sql.exec('ROLLBACK')
      throw error
    }
    finally { sql.exec('PRAGMA synchronous = NORMAL') }
    for (const each of after) each()
  }

  const Transaction = idb.IDBTransaction.prototype
  const { _abort: abort, _markFinished: finish, _start: start } = Transaction
  // For a page that asks over a line (storageDoor.ts): its transaction waits for the next word, and not for the next moment.
  Transaction.hold = function () { this.held = true }
  Transaction.release = function () {
    this.held = false
    if (this.rests) this._start()
  }
  /** An upgrade is put to sleep once `upgradeneeded` was heard here, and the page has only begun then. */
  Transaction.wake = function () { if (this.held && this._state === 'inactive') this._state = 'active' }
  Transaction._start = function () {
    this.rests = Boolean(this.held && this._state !== 'finished' && this._state !== 'committing' && this._requests.every(({ request }) => request.readyState === 'done'))
    if (!this.rests) return start.call(this)
    this._started = true
  }
  const exec = Transaction._execRequestAsync
  Transaction._execRequestAsync = function (said) {
    const request = exec.call(this, said)
    if (this.rests) {
      this.rests = false
      setImmediate(() => this._start())
    }
    return request
  }
  Transaction._abort = function (name) {
    this.gone = true
    return abort.call(this, name)
  }
  Transaction._markFinished = function () {
    if (this.mode !== 'readonly' && this._state !== 'finished') {
      if (!this.gone) {
        try { keep(this) } catch (error) {
          console.error('[storage] A transaction was not kept:', error)
          const full = /full|too big/i.test(error?.message ?? '')
          return this._abort(full ? 'QuotaExceededError' : error?.name === 'DataCloneError' ? 'DataCloneError' : 'UnknownError')
        }
      } else {
        // All of it was taken back in memory already, and nothing of it went to the file.
        for (const raw of this.db._rawDatabase.rawObjectStores.values()) {
          if (raw.kept && (this.mode === 'versionchange' || this._scope.has(raw.name))) raw.records.changed = new Map()
        }
      }
    }
    return finish.call(this)
  }

  /** Comes back once everything so far is on the drive itself, and not on its way there. */
  const settle = () => {
    if (holds) {
      const log = fs.openSync(`${file}-wal`, 'r')
      try { fs.fsyncSync(log) } finally { fs.closeSync(log) }
      return
    }
    const { busy } = sql.prepare('PRAGMA wal_checkpoint(FULL)').get()
    if (busy) throw new Error('The storage could not be written out')
  }

  /**
   * Leaves the file itself as it is now, for a backup that takes long, and goes on beside it (swarm.db-wal). Gives back how to end
   * that. Nobody else can open the file, so nobody else can write to it either.
   */
  let holds = 0
  const hold = () => {
    if (!holds) {
      settle()
      sql.exec('PRAGMA wal_autocheckpoint = 0')
    }
    holds++
    let held = true
    return () => {
      if (!held) return
      held = false
      if (--holds || !sql.isOpen) return
      sql.exec('PRAGMA wal_autocheckpoint = 1000')
      sql.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
    }
  }

  /** Nothing is kept any more. Only for before anything was opened, or after all of it was closed. */
  const empty = () => {
    for (const name of [...databases.keys()]) databases.delete(name)
    localStorage.clear()
  }

  const databases = new Databases()
  for (const { name, version } of sql.prepare('SELECT name, version FROM databases').all()) {
    databases.set(name, new Database(name, version))
    databases.asleep.add(name)
  }
  idb.indexedDB._databases = databases

  const listeners = new Set()
  const localStorage = openLocal(sql, (key, value) => { for (const each of listeners) each(key, value) })
  /** Hears of each change of localStorage, whoever makes it. Gives back how to stop. */
  const onLocal = (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }

  return { idb, localStorage, onLocal, file, sql, settle, hold, empty, close: () => sql.close() }
}

/** localStorage, or sessionStorage without `sql`. `changed` hears of each change just before it shows. */
export function openLocal(sql, changed = () => {}) {
  const kept = new Map(sql ? sql.prepare('SELECT key, value FROM local').all().map(({ key, value }) => [key, value]) : [])
  const put = sql?.prepare('INSERT INTO local (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
  const drop = sql?.prepare('DELETE FROM local WHERE key = ?')
  return likeStorage(kept, (key, value) => {
    if (key === null) sql?.exec('DELETE FROM local')
    else if (value === null) drop?.run(key)
    else put?.run(key, value)
    changed(key, value)
  })
}
