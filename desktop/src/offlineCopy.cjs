'use strict'

const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')

/** Written by build/offlineFiles.ts: { release, id, files: { path: sha256 }, frames: { path: sha256 } }. */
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
  return safe && files['index.html'] ? { release: raw.release, id: raw.id, files } : null
}

async function openCopy(dir) {
  try {
    const list = readList(JSON.parse(await fs.readFile(path.join(dir, LIST), 'utf8')))
    return list && { dir, list }
  } catch {
    return null
  }
}

/** Every complete copy, newest first: the one that came with the app, and those saved since. */
async function copies(bundledDir, savedDir) {
  const names = await fs.readdir(savedDir).catch(() => [])
  const dirs = names.filter((name) => !name.endsWith('.part')).map((name) => path.join(savedDir, name))
  const found = (await Promise.all([bundledDir, ...dirs].map(openCopy))).filter(Boolean)
  return found.sort((a, b) => b.list.release - a.list.release)
}

async function newestCopy(bundledDir, savedDir) {
  return (await copies(bundledDir, savedDir))[0] ?? null
}

/**
 * Answers a request for the app's own address as its host would, from the newest copy.
 * A page opened before an update still finds its files in the older ones.
 */
async function respond(copies, url) {
  let name
  try {
    name = decodeURIComponent(new URL(url).pathname).slice(1)
  } catch {
    return new Response('Bad address', { status: 400 })
  }
  let copy = copies.find(({ list }) => Object.hasOwn(list.files, name))
  if (!copy) {
    // Pages such as /brain have no file: the app itself routes them.
    if (/\.[a-z0-9]{2,5}$/i.test(name)) return new Response('Not found', { status: 404 })
    name = 'index.html'
    copy = copies[0]
  }
  const type = TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream'
  return new Response(await fs.readFile(path.join(copy.dir, name)), {
    headers: { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
  })
}

/**
 * Saves the newest published release, so the app never falls back to an old
 * build that newer data on this device could be too new for. Unchanged files
 * are taken from `current`. The list's signature is proven first (updates.cjs),
 * then every file is checked against it, and the folder gets its final name
 * only once complete. Returns the saved copy, or null when there was nothing newer.
 */
async function saveNewest({ updates, savedDir, current }) {
  const text = await updates.list()
  const list = readList(JSON.parse(text))
  if (!list) throw new Error('The update has no usable file list')
  if (current && list.release <= current.list.release) return null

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

module.exports = { copies, newestCopy, respond, saveNewest, readList }
