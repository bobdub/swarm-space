'use strict'

const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { HOSTED, current: address } = require('./origin.cjs')

/** Written by build/offlineFiles.ts: { release, id, hosts, files: { path: sha256 }, frames: { path: sha256 } }. */
const LIST = 'offline-files.json'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2'
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** A list we can trust to name only files inside its own folder, or null. */
function readList(raw) {
  if (!raw || !Number.isSafeInteger(raw.release) || typeof raw.id !== 'string') return null
  if (!raw.files || typeof raw.files !== 'object') return null
  // Kept apart only for older apps, which would refuse the whole release over them.
  const files = { ...raw.files, ...raw.frames }
  const safe = Object.entries(files).every(([name, hash]) =>
    /^[\w@.() -]+(\/[\w@.() -]+)*$/.test(name) && !name.split('/').includes('..') && /^[0-9a-f]{64}$/.test(hash))
  // Releases from before the app had its own address don't name any.
  const hosts = Array.isArray(raw.hosts) ? raw.hosts : [new URL(HOSTED).host]
  return safe && files['index.html'] ? { release: raw.release, id: raw.id, hosts, files } : null
}

/** Under an address it doesn't know, a release would run the test network, not the member's. */
const fits = (list) => list.hosts.includes(new URL(address()).host)

async function openCopy(dir) {
  try {
    const list = readList(JSON.parse(await fs.readFile(path.join(dir, LIST), 'utf8')))
    return list && { dir, list }
  } catch {
    return null
  }
}

/** Every complete copy that fits the address in use, newest first: the one that came with the app, and those saved since. */
async function copies(bundledDir, savedDir) {
  const names = await fs.readdir(savedDir).catch(() => [])
  const dirs = names.filter((name) => !name.endsWith('.part')).map((name) => path.join(savedDir, name))
  const found = (await Promise.all([bundledDir, ...dirs].map(openCopy))).filter((copy) => copy && fits(copy.list))
  return found.sort((a, b) => b.list.release - a.list.release)
}

async function newestCopy(bundledDir, savedDir) {
  return (await copies(bundledDir, savedDir))[0] ?? null
}

/** Which file of the site a path means, or null for a path that can't be read. Pages such as /brain have none: the app itself routes them. */
function fileFor(pathname) {
  try {
    const name = decodeURIComponent(pathname).slice(1)
    return /\.[a-z0-9]{2,5}$/i.test(name) ? name : 'index.html'
  } catch {
    return null
  }
}

/** A file as the site's host would send it. */
function send(name, bytes) {
  return new Response(bytes, {
    headers: {
      'content-type': TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    }
  })
}

/** The file's bytes, or null if it is gone or no longer what the list says. */
async function readFile({ dir, list }, name) {
  const bytes = await fs.readFile(path.join(dir, name)).catch(() => null)
  if (!bytes?.length) return null
  if (sha256(bytes) === list.files[name]) return bytes
  // Copies saved by apps up to 1.7 have the host's badge in this one file, before its end.
  return name === 'index.html' && /lovable-badge[^]*<\/html>\s*$/.test(bytes.toString()) ? bytes : null
}

/**
 * Finds a file of the site, newest copy first, so a page opened before an update still
 * finds its own. The page itself comes only from the newest: an older build could spoil
 * newer data. `listed` tells a file that is damaged from one that never was.
 */
async function find(copies, name) {
  const having = copies.filter(({ list }) => Object.hasOwn(list.files, name))
  for (const copy of name === 'index.html' ? having.slice(0, 1) : having) {
    const bytes = await readFile(copy, name)
    if (bytes) return { bytes, listed: true }
  }
  return { bytes: null, listed: having.length > 0 }
}

/**
 * Saves the newest published release, so the app never falls back to an old
 * build that newer data on this device could be too new for. Unchanged files
 * are taken from `current`. The list's signature is proven first (updates.cjs),
 * then every file is checked against it, and the folder gets its final name
 * only once complete. Returns the saved copy, or null when there was nothing newer that fits.
 */
async function saveNewest({ updates, savedDir, current }) {
  const text = await updates.list()
  const list = readList(JSON.parse(text))
  if (!list) throw new Error('The update has no usable file list')
  if (!fits(list) || (current && list.release <= current.list.release)) return null

  const dir = path.join(savedDir, String(list.release))
  const part = `${dir}.part`
  await fs.rm(part, { recursive: true, force: true })

  const write = async (name, bytes) => {
    const target = path.join(part, name)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, bytes)
  }
  try {
    const missing = new Set()
    for (const [name, hash] of Object.entries(list.files)) {
      const old = current?.list.files[name] === hash
        ? await fs.readFile(path.join(current.dir, name)).catch(() => null)
        : null
      if (old && sha256(old) === hash) await write(name, old)
      else missing.add(name)
    }
    if (missing.size) {
      for await (const [name, bytes] of updates.files(list.release, [...missing])) {
        if (!missing.has(name)) continue
        if (sha256(bytes) !== list.files[name]) throw new Error(`${name} is not the listed file`)
        await write(name, bytes)
        missing.delete(name)
      }
    }
    if (missing.size) throw new Error(`The update lacks ${[...missing][0]}`)
    await fs.writeFile(path.join(part, LIST), text)
    await fs.rm(dir, { recursive: true, force: true })
    await fs.rename(part, dir)
  } catch (error) {
    await fs.rm(part, { recursive: true, force: true }).catch(() => {})
    throw error
  }

  // The app may have gone offline meanwhile and be running from `current`: that
  // one goes with the next update.
  const keep = [dir, current?.dir]
  for (const name of await fs.readdir(savedDir)) {
    if (!keep.includes(path.join(savedDir, name))) await fs.rm(path.join(savedDir, name), { recursive: true, force: true }).catch(() => {})
  }
  return { dir, list }
}

module.exports = { copies, newestCopy, fileFor, find, send, sha256, saveNewest, readList }
