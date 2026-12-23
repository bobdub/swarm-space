/**
 * The Raven · private, per-member saves (task 3).
 *
 * One encrypted record per member in this device's IndexedDB. Nothing here
 * talks to a server, peer, file share, public post or wallet.
 *
 * Isolation:
 * - member: records and keys are addressed by a SHA-256 of the owner id, so
 *   the owner id never sits in the store in plain text. The owner is also
 *   bound into the AES-GCM additional data and checked after decryption, so
 *   one member's record cannot be read back as another's.
 * - schema version: the object store name carries VOYAGE_VERSION.
 * - device: IndexedDB is per browser profile, and each key is a
 *   non-extractable AES-GCM key created on this device.
 *
 * Limitation (be honest about it): the default key source keeps a separate
 * key per member on the device. That stops accidental cross-reading between
 * two accounts sharing a browser, but anyone with the browser profile can use
 * those keys. Real isolation needs a key unlocked by the member's own account
 * secret. Swarm Space should pass one in through `configureSaves({ keys })`.
 * Until then the UI labels the save as device-local.
 */

import { VOYAGE_VERSION, type Voyage } from "./voyage"

export type SaveErrorCode = "denied" | "stale" | "locked" | "corrupt" | "unavailable"

export class SaveError extends Error {
  readonly code: SaveErrorCode
  readonly cause?: unknown
  constructor(code: SaveErrorCode, message: string = code, options?: { cause?: unknown }) {
    super(message)
    if (options) this.cause = options.cause
    this.name = "SaveError"
    this.code = code
  }
}

export interface StoredVoyage {
  revision: number
  value: Voyage
}

/** Supplies the encryption key for a member. Return null when the key is unavailable (locked). */
export interface KeySource {
  keyFor(ownerHash: string): Promise<CryptoKey | null>
}

interface SaveConfig {
  indexedDB: IDBFactory | null
  subtle: SubtleCrypto | null
  keys: KeySource | null
  dbName: string
}

const DB_VERSION = 1
const RECORDS = `voyages-v${VOYAGE_VERSION}`
const KEYS = "keys"

const defaults = (): SaveConfig => ({
  indexedDB: typeof indexedDB === "undefined" ? null : indexedDB,
  subtle: globalThis.crypto?.subtle ?? null,
  keys: null,
  dbName: "raven-private-saves",
})

let config: SaveConfig = defaults()
let dbPromise: Promise<IDBDatabase> | null = null

/** Swap storage, crypto or the key source (tests, or Swarm Space account keys). Pass nothing to reset. */
export function configureSaves(overrides: Partial<SaveConfig> = {}): void {
  dbPromise?.then((db) => db.close(), () => undefined)
  dbPromise = null
  config = { ...defaults(), ...overrides }
}

/** True when this browser can keep an encrypted private save at all. */
export function savesSupported(): boolean {
  return !!config.indexedDB && !!config.subtle
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

function openDb(): Promise<IDBDatabase> {
  const factory = config.indexedDB
  if (!factory) return Promise.reject(new SaveError("unavailable", "storage unavailable"))
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let open: IDBOpenDBRequest
      try {
        open = factory.open(config.dbName, DB_VERSION)
      } catch (cause) {
        reject(new SaveError("denied", "storage denied", { cause }))
        return
      }
      open.onupgradeneeded = () => {
        const db = open.result
        if (!db.objectStoreNames.contains(RECORDS)) db.createObjectStore(RECORDS)
        if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS)
      }
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(new SaveError("denied", "storage denied", { cause: open.error }))
      open.onblocked = () => reject(new SaveError("denied", "storage blocked"))
    })
    dbPromise.catch(() => {
      dbPromise = null // let a retry try again
    })
  }
  return dbPromise
}

function subtle(): SubtleCrypto {
  if (!config.subtle) throw new SaveError("unavailable", "encryption unavailable")
  return config.subtle
}

const enc = new TextEncoder()
const dec = new TextDecoder()

export async function hashOwner(owner: string): Promise<string> {
  const digest = await subtle().digest("SHA-256", enc.encode(`raven:${owner}`))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

/** Default key source: one non-extractable AES-GCM key per member, created on first use, kept on this device. */
const deviceKeys: KeySource = {
  async keyFor(ownerHash) {
    const db = await openDb()
    const existing = await req(db.transaction(KEYS).objectStore(KEYS).get(ownerHash))
    if (existing) return existing as CryptoKey
    const key = await subtle().generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
    const tx = db.transaction(KEYS, "readwrite")
    const store = tx.objectStore(KEYS)
    // Another tab may have created a key in the meantime: keep the first one.
    const raced = await req(store.get(ownerHash))
    if (raced) return raced as CryptoKey
    await req(store.add(key, ownerHash))
    return key
  },
}

async function keyFor(ownerHash: string): Promise<CryptoKey> {
  let key: CryptoKey | null
  try {
    key = await (config.keys ?? deviceKeys).keyFor(ownerHash)
  } catch (cause) {
    if (cause instanceof SaveError) throw cause
    throw new SaveError("locked", "key unavailable", { cause })
  }
  if (!key) throw new SaveError("locked", "key unavailable")
  return key
}

/** What sits in IndexedDB. Only the revision and ciphertext; no goals, labels or owner in plain text. */
interface SavedRecord {
  v: number
  revision: number
  iv: Uint8Array
  data: ArrayBuffer
}

interface Plain {
  owner: string
  revision: number
  value: Voyage
}

const aad = (ownerHash: string, revision: number) => enc.encode(`raven|${VOYAGE_VERSION}|${ownerHash}|${revision}`)

function isVoyage(x: unknown): x is Voyage {
  const v = x as Voyage
  return (
    !!v && typeof v === "object" && v.version === VOYAGE_VERSION && typeof v.day === "string" &&
    Array.isArray(v.goals) && Array.isArray(v.completed) && Array.isArray(v.stars) && Array.isArray(v.steps) &&
    typeof v.mainGoal === "string"
  )
}

async function getRecord(db: IDBDatabase, ownerHash: string): Promise<SavedRecord | undefined> {
  try {
    return (await req(db.transaction(RECORDS).objectStore(RECORDS).get(ownerHash))) as SavedRecord | undefined
  } catch (cause) {
    throw new SaveError("denied", "storage denied", { cause })
  }
}

/**
 * Read the member's voyage. Null when they have no save yet.
 * Throws SaveError: "locked" (no key), "corrupt" (unreadable; the record is left untouched),
 * "denied" or "unavailable" (storage).
 */
export async function readVoyage(owner: string): Promise<StoredVoyage | null> {
  const ownerHash = await hashOwner(owner)
  const db = await openDb()
  const record = await getRecord(db, ownerHash)
  if (!record) return null
  const key = await keyFor(ownerHash)
  let plain: Plain
  try {
    const bytes = await subtle().decrypt(
      { name: "AES-GCM", iv: record.iv as Uint8Array<ArrayBuffer>, additionalData: aad(ownerHash, record.revision) },
      key,
      record.data,
    )
    plain = JSON.parse(dec.decode(bytes)) as Plain
  } catch (cause) {
    throw new SaveError("corrupt", "save unreadable", { cause })
  }
  if (plain.owner !== owner || plain.revision !== record.revision || !isVoyage(plain.value)) {
    throw new SaveError("corrupt", "save unreadable")
  }
  return { revision: record.revision, value: plain.value }
}

/**
 * Write the member's voyage if the stored revision still equals `expectedRevision`
 * (0 when there is no save yet). Returns the new revision.
 * Throws SaveError "stale" when someone else wrote first, and leaves the store untouched.
 */
export async function writeVoyage(owner: string, value: Voyage, expectedRevision: number): Promise<number> {
  if (!isVoyage(value)) throw new TypeError("not a voyage")
  const ownerHash = await hashOwner(owner)
  const db = await openDb()
  const key = await keyFor(ownerHash)
  const revision = expectedRevision + 1
  const plain: Plain = { owner, revision, value }
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  // Encrypt first: an IndexedDB transaction closes if it waits on anything else.
  const data = await subtle().encrypt(
    { name: "AES-GCM", iv, additionalData: aad(ownerHash, revision) },
    key,
    enc.encode(JSON.stringify(plain)),
  )
  const record: SavedRecord = { v: VOYAGE_VERSION, revision, iv, data }

  // Compare and write in one transaction so two tabs cannot both win.
  let stale = false
  try {
    const tx = db.transaction(RECORDS, "readwrite")
    const store = tx.objectStore(RECORDS)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      tx.onerror = () => reject(tx.error)
    })
    const current = store.get(ownerHash)
    current.onsuccess = () => {
      const found = (current.result as SavedRecord | undefined)?.revision ?? 0
      if (found !== expectedRevision) {
        stale = true
        tx.abort()
        return
      }
      store.put(record, ownerHash)
    }
    await done
  } catch (cause) {
    if (stale) throw new SaveError("stale", "stale save: another write came first")
    throw new SaveError("denied", "storage denied", { cause })
  }
  return revision
}

/** Delete a member's save and key on this device. */
export async function deleteVoyage(owner: string): Promise<void> {
  const ownerHash = await hashOwner(owner)
  const db = await openDb()
  const tx = db.transaction([RECORDS, KEYS], "readwrite")
  tx.objectStore(RECORDS).delete(ownerHash)
  tx.objectStore(KEYS).delete(ownerHash)
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}
