'use strict'

// The Publishing Desk's locked box: what is to be shared, and the keys to post it with. One file on this computer.
//
// The passphrase is never kept. scrypt makes a key from it, and that key opens two boxes (AES-256-GCM): the posts, and
// the apps' keys. On Windows the box of keys is also locked to the person's Windows account, so a copy of the file is
// no use on another computer, not even with the passphrase. The posts are not, so they survive a new Windows.
//
// This keeps the box shut for whoever gets the file. It can't stop a program that already runs as the person while the
// box is open: such a program can read what this one can.

const fs = require('node:fs')
const { randomBytes, createCipheriv, createDecipheriv, hkdfSync, scrypt } = require('node:crypto')

const VERSION = 1
/** 128 MB and a good part of a second for each guess. Fixed by VERSION, so a changed file can't ask for less. */
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }
const SHORTEST_PASSPHRASE = 12

const EMPTY_POSTS = { paused: false, cards: [] }
const EMPTY_KEYS = {}

const bytes = (text) => Buffer.from(String(text), 'base64')

function masterKey(passphrase, salt) {
  return new Promise((resolve, reject) => {
    scrypt(String(passphrase).normalize('NFKC'), salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key)))
  })
}

const boxKey = (master, name) => Buffer.from(hkdfSync('sha256', master, '', `swarm-publishing-desk|${VERSION}|${name}`, 32))

function shut(key, name, value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(`${VERSION}|${name}`))
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return { iv: iv.toString('base64'), data: data.toString('base64'), tag: cipher.getAuthTag().toString('base64') }
}

/** Throws when the key is wrong or the box was changed. */
function unlock(key, name, box) {
  const decipher = createDecipheriv('aes-256-gcm', key, bytes(box.iv), { authTagLength: 16 })
  decipher.setAAD(Buffer.from(`${VERSION}|${name}`))
  decipher.setAuthTag(bytes(box.tag))
  return JSON.parse(Buffer.concat([decipher.update(bytes(box.data)), decipher.final()]).toString('utf8'))
}

/** All of it or none: a computer that goes off halfway keeps the file it had. */
function writeWhole(file, text) {
  const next = `${file}.new`
  const handle = fs.openSync(next, 'w', 0o600)
  try {
    fs.writeFileSync(handle, text)
    fs.fsyncSync(handle)
  } finally {
    fs.closeSync(handle)
  }
  for (let tries = 0; ; tries++) {
    try {
      return fs.renameSync(next, file)
    } catch (error) {
      // On Windows a virus scanner can hold a new file for a moment.
      if (tries === 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
  }
}

class Vault {
  /** `system` locks bytes to the person's account on this computer, as { lock(buffer), unlock(buffer) }, or null. */
  constructor(file, { system = null } = {}) {
    this.file = file
    this.system = system
    this.salt = null
    this.boxes = null
    this.posts = null
    this.keys = null
    /** The keys were locked to another Windows account, and have to be given again. */
    this.keysLost = false
  }

  get isOpen() { return this.boxes !== null }

  get exists() { return fs.existsSync(this.file) }

  /** Whether something was still to be sent when it was last saved: the one thing told while it is shut. */
  get waiting() {
    try { return this.read().waiting === true } catch { return false }
  }

  read(file = this.file) {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (kept?.v !== VERSION) throw new Error('This was made by a newer Swarm Browser.')
    return kept
  }

  async create(passphrase) {
    if (this.exists) throw new Error('There is a vault already.')
    if (String(passphrase).length < SHORTEST_PASSPHRASE) throw new Error(`Use at least ${SHORTEST_PASSPHRASE} characters.`)
    const salt = randomBytes(32)
    const master = await masterKey(passphrase, salt)
    if (this.exists) throw new Error('There is a vault already.')
    this.salt = salt
    this.boxes = { posts: boxKey(master, 'posts'), keys: boxKey(master, 'keys') }
    this.save(structuredClone(EMPTY_POSTS), structuredClone(EMPTY_KEYS))
  }

  /** False when the passphrase is wrong. */
  async open(passphrase) {
    const kept = this.read()
    const master = await masterKey(passphrase, bytes(kept.salt))
    const boxes = { posts: boxKey(master, 'posts'), keys: boxKey(master, 'keys') }
    let posts
    try { posts = unlock(boxes.posts, 'posts', kept.posts) } catch { return false }
    let keys = structuredClone(EMPTY_KEYS)
    this.keysLost = false
    try {
      const box = kept.keys.system ? JSON.parse(this.system.unlock(bytes(kept.keys.system)).toString('utf8')) : kept.keys
      keys = unlock(boxes.keys, 'keys', box)
    } catch { this.keysLost = true }
    this.salt = bytes(kept.salt)
    this.boxes = boxes
    this.posts = posts
    this.keys = keys
    return true
  }

  /** Keeps the new state on disk first. When that fails it throws, and nothing has changed. */
  save(posts, keys = this.keys) {
    if (!this.isOpen) throw new Error('The vault is locked.')
    const keysBox = shut(this.boxes.keys, 'keys', keys)
    writeWhole(this.file, JSON.stringify({
      v: VERSION,
      salt: this.salt.toString('base64'),
      waiting: posts.cards.some(({ shares }) => shares.some(({ status }) => status === 'waiting' || status === 'sending')),
      posts: shut(this.boxes.posts, 'posts', posts),
      keys: this.system ? { system: this.system.lock(Buffer.from(JSON.stringify(keysBox))).toString('base64') } : keysBox
    }))
    this.posts = posts
    this.keys = keys
  }

  /** `edit` changes a copy of the posts. */
  change(edit) {
    if (!this.isOpen) throw new Error('The vault is locked.')
    const posts = structuredClone(this.posts)
    const given = edit(posts)
    this.save(posts)
    return given
  }

  setKey(app, key) {
    const keys = structuredClone(this.keys)
    if (key) keys[app] = key
    else delete keys[app]
    this.save(this.posts, keys)
    this.keysLost = false
  }

  lock() {
    for (const key of Object.values(this.boxes ?? {})) key.fill(0)
    this.boxes = this.posts = this.keys = this.salt = null
  }

  /** A copy with the posts only, shut with the same passphrase. No key of any app is in it. */
  backUp(file) {
    if (!this.isOpen) throw new Error('The vault is locked.')
    writeWhole(file, JSON.stringify({ v: VERSION, backup: true, salt: this.salt.toString('base64'), posts: shut(this.boxes.posts, 'posts', this.posts) }))
  }

  /** The cards in a backup, or null when the passphrase is wrong. */
  async readBackup(file, passphrase) {
    const kept = this.read(file)
    if (!kept.posts || !kept.salt) throw new Error('That is not a backup of the Desk.')
    const master = await masterKey(passphrase, bytes(kept.salt))
    try { return unlock(boxKey(master, 'posts'), 'posts', kept.posts).cards } catch { return null }
  }

  /** Throws everything away. */
  forget() {
    this.lock()
    this.keysLost = false
    fs.rmSync(this.file, { force: true })
    fs.rmSync(`${this.file}.new`, { force: true })
  }
}

module.exports = { Vault, SHORTEST_PASSPHRASE }
