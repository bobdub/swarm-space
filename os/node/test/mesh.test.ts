// The page's mesh with a made-up one at the other end, for what two real ones can't be made to do (node.test.mjs has those).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import type { StandaloneSwarmMesh } from '@/lib/p2p/swarmMesh.standalone'
import type { Line } from '@/lib/osNode/wire'

const home = process.env.SWARM_NODE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-node-'))
const { storage } = await import('../src/globals.mjs')
after(() => { storage.close(); fs.rmSync(home, { recursive: true, force: true }) })
const { remoteMesh } = await import('@/lib/osNode/remoteMesh')
const { serveMesh } = await import('../src/meshDoor')

/** The one lock the windows of a browser share (meshTab.ts): one holder, a line, and `steal`. */
type Turn = { run: () => unknown; fail: (error: Error) => void }
let holder: Turn | null = null
const waiting: Turn[] = []
const hold = (turn: Turn) => {
  holder = turn
  void Promise.resolve(turn.run()).then(() => { if (holder === turn) { holder = null; const next = waiting.shift(); if (next) hold(next) } })
}
navigator.locks.request = ((_name: string, { steal }: LockOptions, run: () => unknown) => new Promise((_, fail) => {
  const turn = { run, fail }
  if (steal) { holder?.fail(new DOMException('stolen', 'AbortError')); hold(turn) } else if (holder) waiting.push(turn)
  else hold(turn)
})) as LockManager['request']
/** The window that has the lock is closed. */
const freeLock = () => { holder = null; const next = waiting.shift(); if (next) hold(next) }

function madeUp(more: Record<string, unknown> = {}) {
  const sent: unknown[] = []
  const channels = new Set<(peer: string, payload: unknown) => void>()
  const own: Record<string, unknown> = {
    getConnectedPeerIds: () => ['peer-b'],
    getLibrary: () => [],
    getBlockedPeers: () => [],
    getBufferedAmount: () => 0,
    provenUserId: () => 'bob',
    send: async (...said: unknown[]) => { sent.push(said); return true },
    onMessage: (_channel: string, hear: (peer: string, payload: unknown) => void) => { channels.add(hear); return () => channels.delete(hear) },
    getPhase: () => 'online',
    ...more,
  }
  const mesh = new Proxy(own, { get: (_, name: string) => own[name] ?? (name.startsWith('on') ? () => () => {} : () => null) }) as unknown as StandaloneSwarmMesh
  return { mesh, sent, arrive: (payload: unknown) => { for (const hear of [...channels]) hear('peer-b', payload) } }
}
/** A window on it. `close` ends its line. */
async function open(mesh: StandaloneSwarmMesh, attended?: (here: boolean) => void) {
  let node = (_: string) => {}, page = (_: string) => {}
  const ends: (() => void)[] = []
  const onEnd = (listener: () => void) => { ends.push(listener) }
  serveMesh({ send: (text) => setImmediate(() => page(text)), onText: (hear) => { node = hear }, onEnd } satisfies Line, mesh, attended)
  const theirs = await remoteMesh({ send: (text) => setImmediate(() => node(text)), onText: (hear) => { page = hear }, onEnd } satisfies Line)
  return { theirs, close: () => { for (const each of ends) each() } }
}

test('a file that takes long holds up nothing that is said after it', async () => {
  let arrive = () => {}
  const { mesh, sent } = madeUp({ ensureManifestAndChunks: () => new Promise<void>((resolve) => { arrive = resolve }) })
  const { theirs, close } = await open(mesh)
  let there = false
  const file = theirs.ensureManifestAndChunks('film', 'peer-b').then(() => { there = true })
  assert.equal(await theirs.send('chat', 'peer-b', 'hello'), true)
  assert.deepEqual([sent, there], [[['chat', 'peer-b', 'hello']], false])
  arrive()
  await file
  // A node that is gone leaves nobody waiting.
  const never = theirs.ensureManifestAndChunks('film', 'peer-b')
  close()
  await assert.rejects(never)
  assert.deepEqual([theirs.getPhase(), theirs.getConnectedPeerIds()], ['off', []])
  freeLock()
})

test('of two windows one is on the mesh, and the other when it is asked to or the first is closed', async () => {
  const said: string[] = []
  const note = (name: string) => () => { said.push(name) }
  const { mesh, sent, arrive } = madeUp({ broadcast: note('broadcast'), connectToPeer: note('connectToPeer'), blockPeer: note('blockPeer') })
  let windows = 0
  const attended = (here: boolean) => { windows += here ? 1 : -1 }
  const first = await open(mesh, attended), second = await open(mesh, attended)
  const heard: string[] = []
  first.theirs.onMessage('chat', () => heard.push('first'))
  second.theirs.onMessage('chat', () => heard.push('second'))
  const look = ({ theirs }: typeof first) => [theirs.isInAnotherTab(), theirs.getPhase(), theirs.getConnectedPeerIds().length]
  assert.deepEqual([look(first), look(second), windows], [[false, 'online', 1], [true, 'off', 0], 1])
  assert.deepEqual([await first.theirs.send('chat', 'peer-b', 1), await second.theirs.send('chat', 'peer-b', 1)], [true, false])
  // Beside the one that is, a window says nothing to others, whatever goes on in it. What a person chooses there counts.
  second.theirs.broadcast('chat', 'here I am')
  assert.equal(second.theirs.connectToPeer('peer-c'), false)
  second.theirs.blockPeer('peer-d')
  await second.theirs.getFileTransferList()
  assert.deepEqual(said, ['blockPeer'])
  first.theirs.broadcast('chat', 'here I am')
  await first.theirs.getFileTransferList()
  assert.deepEqual(said, ['blockPeer', 'broadcast'])

  const say = async () => {
    heard.length = 0
    arrive('hi')
    // Both answer after everything that was said to them before.
    await Promise.all([first, second].map(({ theirs }) => theirs.getFileTransferList()))
    return heard.join()
  }
  assert.equal(await say(), 'first')

  const phases: string[] = []
  first.theirs.onPhaseChange((phase) => phases.push(phase))
  let left = 0
  first.theirs.onBeforeStop(() => { left += 1; void first.theirs.send('chat', 'peer-b', 'goodbye') })
  await second.theirs.useThisTab()
  assert.deepEqual([look(first), look(second)], [[true, 'off', 0], [false, 'online', 1]])
  assert.equal(await say(), 'second')
  assert.equal(windows, 1)
  assert.equal(phases.at(-1), 'off')
  assert.deepEqual([left, sent.at(-1)], [1, ['chat', 'peer-b', 'goodbye']])

  const back = new Promise<void>((resolve) => { first.theirs.onPhaseChange((phase) => { if (phase === 'online') resolve() }) })
  second.close()
  freeLock()
  await back
  assert.deepEqual([look(first), windows], [[false, 'online', 1], 1])
  first.close()
  assert.equal(windows, 0)
  freeLock()
})

test('what is chosen for a file shows at once, and what the node changes later too', async () => {
  const asked: unknown[] = []
  const { mesh } = madeUp({ setFilePref: (...said: unknown[]) => { asked.push(said) } })
  const { theirs, close } = await open(mesh)
  const { StandaloneSwarmMesh } = await import('@/lib/p2p/swarmMesh.standalone')
  /** As the page's copy of localStorage tells it (remoteLocal.ts). */
  const keep = (prefs: object) => {
    localStorage.setItem(StandaloneSwarmMesh.PREFS_KEY, JSON.stringify(prefs))
    window.dispatchEvent(Object.assign(new Event('storage'), { key: StandaloneSwarmMesh.PREFS_KEY }))
  }
  assert.equal(theirs.isFileBlocked('film'), false)
  theirs.setFilePref('film', 'paused', true)
  assert.deepEqual([theirs.isFileBlocked('film'), theirs.getFilePref('film').paused], [true, true])
  await theirs.getFileTransferList()
  assert.deepEqual(asked, [['film', 'paused', true]])
  keep({ film: { paused: true } })
  assert.equal(theirs.isFileBlocked('film'), true)
  keep({ film: { paused: false, hostFirst: true } })
  assert.deepEqual([theirs.isFileBlocked('film'), theirs.isHostFirst('film')], [false, true])
  close()
  freeLock()
})
