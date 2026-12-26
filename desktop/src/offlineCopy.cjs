'use strict'

const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')

/** Written by build/offlineFiles.ts: { release, id, files: { path: sha256 } }. */
const LIST = 'offline-files.json'
const DOWNLOADS_AT_ONCE = 6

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
  const safe = Object.entries(raw.files).every(([name, hash]) =>
    /^[\w@.() -]+(\/[\w@.() -]+)*$/.test(name) && !name.split('/').includes('..') && /^[0-9a-f]{64}$/.test(hash))
  return safe && raw.files['index.html'] ? raw : null
}

async function openCopy(dir) {
  try {
    const list = readList(JSON.parse(await fs.readFile(path.join(dir, LIST), 'utf8')))
    return list && { dir, list }
  } catch {
    return null
  }
}

/** The newest complete copy: the one that came with the app, or one saved since. */
async function newestCopy(bundledDir, savedDir) {
  const names = await fs.readdir(savedDir).catch(() => [])
  const dirs = names.filter((name) => !name.endsWith('.part')).map((name) => path.join(savedDir, name))
  const copies = (await Promise.all([bundledDir, ...dirs].map(openCopy))).filter(Boolean)
  return copies.sort((a, b) => b.list.release - a.list.release)[0] ?? null
}

/** Answers a request for the app's own address from a copy, as its host would. */
async function respond(copy, url) {
  let name
  try {
    name = decodeURIComponent(new URL(url).pathname).slice(1)
  } catch {
    return new Response('Bad address', { status: 400 })
  }
  if (!Object.hasOwn(copy.list.files, name)) {
    // Pages such as /brain have no file: the app itself routes them.
    if (/\.[a-z0-9]{2,5}$/i.test(name)) return new Response('Not found', { status: 404 })
    name = 'index.html'
  }
  const type = TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream'
  return new Response(await fs.readFile(path.join(copy.dir, name)), {
    headers: { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
  })
}

/**
 * Saves the release the host serves now, so offline use never falls back to an
 * old build that newer data on this device could be too new for. Unchanged
 * files are taken from `current`. Every file is checked against the list, and
 * the folder gets its final name only once complete. Returns the saved copy,
 * or null when there was nothing newer.
 */
async function saveNewest({ origin, savedDir, current, fetch }) {
  const get = async (name) => {
    const res = await fetch(`${origin}/${name.split('/').map(encodeURIComponent).join('/')}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`)
    return Buffer.from(await res.arrayBuffer())
  }

  const list = readList(JSON.parse((await get(LIST)).toString('utf8')))
  if (!list) throw new Error('The host sent no usable file list')
  if (current && list.release <= current.list.release) return null

  const dir = path.join(savedDir, String(list.release))
  const part = `${dir}.part`
  await fs.rm(part, { recursive: true, force: true })

  const names = Object.keys(list.files)
  const next = async () => {
    for (let name = names.pop(); name !== undefined; name = names.pop()) {
      const target = path.join(part, name)
      await fs.mkdir(path.dirname(target), { recursive: true })
      const old = current?.list.files[name] === list.files[name]
        ? await fs.readFile(path.join(current.dir, name)).catch(() => null)
        : null
      const kept = old && sha256(old) === list.files[name]
      const bytes = kept ? old : await get(name)
      if (name === 'index.html') checkPage(bytes.toString('utf8'), list)
      else if (sha256(bytes) !== list.files[name]) throw new Error(`${name} is not the listed file`)
      await fs.writeFile(target, bytes)
    }
  }
  try {
    await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, next))
    await fs.writeFile(path.join(part, LIST), JSON.stringify(list))
    await fs.rm(dir, { recursive: true, force: true })
    await fs.rename(part, dir)
  } catch (error) {
    names.length = 0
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

/** The host adds its badge to the page, so its hash differs; its scripts must still be this release's. */
function checkPage(html, list) {
  const scripts = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((m) => m[1])
  if (!scripts.length || !scripts.every((name) => Object.hasOwn(list.files, name))) {
    throw new Error('index.html belongs to another release')
  }
}

module.exports = { newestCopy, respond, saveNewest, readList }
