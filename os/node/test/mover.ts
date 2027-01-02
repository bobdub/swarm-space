// A browser whose account goes to the node, for the tests: its storage is a folder of its own, and the keys in it are closed.
//   mover make <folder>          puts an account and more in it
//   mover move <folder> [key]    brings all of it to the node, or reads a key wrong on the way
// One line of JSON out. Two programs, because the page that brings it has none of SWARM's code running.
import net from 'node:net'
import path from 'node:path'
import { KeyObject } from 'node:crypto'

console.log = console.info = console.debug = () => {}
const [what, folder, wrong] = process.argv.slice(2)
process.env.SWARM_NODE_HOME = folder
await import('../src/globals.mjs')
const { lineOf } = await import('../src/door')
const { move } = await import('@/lib/osNode/move')
const { keepInLocal } = await import('@/lib/osNode/remoteLocal')
const { remoteIndexedDB } = await import('@/lib/osNode/remoteStorage')
if (what === 'make') {
  const { put } = await import('@/lib/store')
  const auth = await import('@/lib/auth')

  const user = await auth.createLocalAccount('ada_1', 'Ada', 'zyx87654')
  for (let i = 0; i < 60; i++) await put('chunks', { ref: `chunk-song-${i}`, cipher: 'x'.repeat(5000), iv: String(i), seq: i, total: 60 })
  const other = indexedDB.open('odd', 3)
  other.onupgradeneeded = () => {
    other.result.createObjectStore('loose').put({ at: new Date(5), bytes: new Uint8Array([1, 2, 3]), list: new Map([['a', undefined]]), field: [0, -0, 0.1, -1e-320, NaN, -Infinity] }, ['k', 1])
    other.result.createObjectStore('counted', { keyPath: 'n', autoIncrement: true }).createIndex('by', 'tags', { multiEntry: true })
    other.transaction!.objectStore('counted').add({ tags: ['x', 'y'] })
  }
  await new Promise((resolve) => { other.onsuccess = resolve })
  const kept = indexedDB.open('imagination-recordings', 1)
  await new Promise((resolve) => { kept.onsuccess = resolve })
  process.stdout.write(`${JSON.stringify({ user: user.id })}\n`)
  process.exit(0)
}

const lineFor = (word: string) => {
  const socket = net.connect(path.join(process.env.XDG_RUNTIME_DIR!, 'swarm-node.sock'))
  socket.write(`${JSON.stringify({ ask: word })}\n`)
  return lineOf(socket)
}
const shares: number[] = []
let keys = 0
const said: Record<string, unknown> = {}
try {
  said.moved = await move({ databases: indexedDB, local: localStorage }, {
    databases: remoteIndexedDB(lineFor('storage')), keepLocal: (entries) => keepInLocal(lineFor('local'), entries),
  }, {
    stays: new Set(['imagination-recordings']),
    tell: (share) => shares.push(share),
    openKeys: async (closed) => {
      keys += closed.length
      return closed.map((key) => {
        const secret = KeyObject.from(key)
        const bytes = secret.type === 'secret' ? secret.export() : secret.export({ format: 'der', type: 'pkcs8' })
        if (wrong === 'key') bytes[0] ^= 1
        return { format: secret.type === 'secret' ? 'raw' as const : 'pkcs8' as const, bytes: new Uint8Array(bytes) }
      })
    },
  })
} catch (error) { said.failed = (error as Error).message }
Object.assign(said, { keys, last: shares.at(-1), still: (await indexedDB.databases()).length })
process.stdout.write(`${JSON.stringify(said)}\n`)
process.exit(0)
