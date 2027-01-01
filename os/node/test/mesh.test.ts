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

test('a file that takes long holds up nothing that is said after it', { timeout: 20_000 }, async () => {
  const sent: unknown[] = []
  let arrive = () => {}
  const own: Record<string, unknown> = {
    getConnectedPeerIds: () => ['peer-b'],
    getLibrary: () => [],
    getBufferedAmount: () => 0,
    provenUserId: () => 'bob',
    ensureManifestAndChunks: () => new Promise<void>((resolve) => { arrive = resolve }),
    send: async (...said: unknown[]) => { sent.push(said); return true },
    getPhase: () => 'online',
  }
  const mesh = new Proxy(own, { get: (_, name: string) => own[name] ?? (name.startsWith('on') ? () => () => {} : () => null) }) as unknown as StandaloneSwarmMesh
  let node = (_: string) => {}, page = (_: string) => {}
  const ends: (() => void)[] = []
  const end = (listener: () => void) => { ends.push(listener) }
  serveMesh({ send: (text) => setImmediate(() => page(text)), onText: (hear) => { node = hear }, onEnd: end } satisfies Line, mesh)
  const theirs = await remoteMesh({ send: (text) => setImmediate(() => node(text)), onText: (hear) => { page = hear }, onEnd: end } satisfies Line)

  let there = false
  const file = theirs.ensureManifestAndChunks('film', 'peer-b').then(() => { there = true })
  assert.equal(await theirs.send('chat', 'peer-b', 'hello'), true)
  assert.deepEqual([sent, there], [[['chat', 'peer-b', 'hello']], false])
  arrive()
  await file
  // A node that is gone leaves nobody waiting.
  const never = theirs.ensureManifestAndChunks('film', 'peer-b')
  for (const each of ends) each()
  await assert.rejects(never)
  assert.deepEqual([theirs.getPhase(), theirs.getConnectedPeerIds()], ['off', []])
})
