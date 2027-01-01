// What SWARM's engine finds around it in a browser, for the time it runs without one. Import this before the engine.
//
//   SWARM_NODE_HOME   the folder of its storage, otherwise ~/.local/share/swarmos-node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as rtc from 'node-datachannel/polyfill'
import { openLocal, openStorage } from './storage.mjs'

export const home = process.env.SWARM_NODE_HOME || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'swarmos-node')
export const storage = openStorage(home)

const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true, enumerable: true })
for (const [name, value] of Object.entries(storage.idb)) if (name.startsWith('IDB') || name === 'indexedDB') set(name, value)
for (const [name, value] of Object.entries(rtc)) if (name.startsWith('RTC')) set(name, value)
set('localStorage', storage.localStorage)
set('sessionStorage', openLocal())

// The engine hears its own events on `window`.
const events = new EventTarget()
for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent']) set(name, events[name].bind(events))
set('window', globalThis)
set('self', globalThis)
// Swarm Browser's own address, so the two are the same to the engine and to those it links to.
set('location', new URL('https://swarm.localhost/'))

/** One holder at a time for each name, in the order they asked. There is one engine, so nobody else can hold one. */
const held = new Map()
const locks = {
  async request(name, options, work) {
    if (typeof options === 'function') [options, work] = [{}, options]
    const before = held.get(name)
    if (before && options.ifAvailable) return work(null)
    const turn = (async () => {
      await before?.catch(() => {})
      options.signal?.throwIfAborted()
      return work({ name, mode: options.mode ?? 'exclusive' })
    })()
    held.set(name, turn)
    try { return await turn } finally { if (held.get(name) === turn) held.delete(name) }
  },
  query: async () => ({ held: [...held.keys()].map((name) => ({ name })), pending: [] }),
}
/** What the drive has, and not a browser's share of it. */
async function estimate() {
  const { bavail, bsize } = fs.statfsSync(home)
  const usage = ['', '-wal'].reduce((sum, end) => sum + (fs.statSync(storage.file + end, { throwIfNoEntry: false })?.size ?? 0), 0)
  return { usage, quota: usage + bavail * bsize }
}
set('navigator', {
  userAgent: `Mozilla/5.0 (X11; Linux) SwarmOS Node/${process.versions.node}`,
  platform: 'Linux',
  language: 'en',
  languages: ['en'],
  onLine: true,
  hardwareConcurrency: os.availableParallelism(),
  locks,
  storage: { estimate, persist: async () => true, persisted: async () => true },
})

// In Swarm Browser the page asks its own address for what the app knows (swarm://local/<service>). Here the node answers.
const services = new Map()
export const answer = (name, service) => services.set(name, service)
const web = globalThis.fetch
set('fetch', async (what, options = {}) => {
  const url = new URL(what instanceof Request ? what.url : String(what), location.href)
  if (url.origin !== location.origin) return web(what, options)
  const name = url.searchParams.get('local')
  const service = url.pathname === '/' && name ? services.get(name) : null
  const said = (options.method ?? 'GET') === 'POST' ? await service?.take?.(String(options.body)) : await service?.offer()
  return said ? Response.json(said) : new Response(null, { status: 404 })
})
