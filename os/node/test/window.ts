// A page of the browser on the node of SwarmOS, for the tests: it has the node's mesh and storage, and no engine of its own.
// One line of JSON in, one line out. It gets what any page has (globals.mjs), and its own empty storage beside the node's.
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

console.log = console.info = console.debug = () => {}
process.env.SWARM_NODE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-window-'))
const { answer } = await import('../src/globals.mjs')
const { lineOf } = await import('../src/door')
const { startBackgroundSharing } = await import('@/lib/p2p/backgroundSharing')
// As the app says it (desktop/src/keepSharing.cjs).
const sharing = { on: false, speed: 1, data: 50, out: true, node: false }
answer('sharing', { offer: () => sharing })
await startBackgroundSharing()
const { remoteMesh } = await import('@/lib/osNode/remoteMesh')
const { remoteIndexedDB } = await import('@/lib/osNode/remoteStorage')
const lineFor = (word: string) => {
  const socket = net.connect(path.join(process.env.XDG_RUNTIME_DIR!, 'swarm-node.sock'))
  socket.write(`${JSON.stringify({ ask: word })}\n`)
  return lineOf(socket)
}
globalThis.indexedDB = remoteIndexedDB(lineFor('storage'))
const store = await import('@/lib/store')
const mesh = await remoteMesh(lineFor('mesh'))

const heard: unknown[] = [], phases: string[] = [], peers: number[] = []
mesh.onMessage('os-node-test', (from, payload) => heard.push({ from, payload, user: mesh.provenUserId(from) }))
mesh.onPhaseChange((phase) => phases.push(phase))
mesh.onPeersChange((list) => peers.push(list.length))

const words: Record<string, (said: { id: string; to: string; on: boolean }) => unknown> = {
  look: () => ({
    phase: mesh.getPhase(), me: mesh.getPeerId(), linked: mesh.getConnectedPeerIds(), stats: mesh.getStats().phase, toggles: mesh.getToggles(),
    server: mesh.getSignalingEndpoint().host, seeders: mesh.getAllFileSeederCounts() instanceof Map, library: mesh.getLibrary().map(({ peerId }) => peerId),
  }),
  who: ({ to }) => mesh.provenUserId(to) ?? null,
  link: ({ to }) => mesh.connectToPeer(to),
  tell: ({ to }) => mesh.send('os-node-test', to, { hello: 'from the window', at: [1, { deep: true }] }),
  heard: () => ({ heard, phases, peers }),
  ping: async ({ to }) => {
    const at = Date.now()
    mesh.pingPeer(to)
    for (;;) {
      const ms = mesh.getPeerRttMs(to, at)
      if (ms !== null) return ms >= 0
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  },
  take: async ({ id, to }) => {
    await mesh.ensureManifestAndChunks(id, to)
    return (await store.getAll<{ ref: string }>('chunks')).filter(({ ref }) => ref.startsWith(`chunk-${id}-`)).length
  },
  auto: ({ on }) => { mesh.setToggle('autoConnect', on); return mesh.getToggles().autoConnect },
  block: ({ to }) => { mesh.blockPeer(to); return mesh.isBlocked(to) },
  stop: () => { mesh.stop(); return mesh.getPhase() },
  open: ({ on }) => { window.dispatchEvent(new CustomEvent('swarm:sharing', { detail: { ...sharing, out: !on } })); return true },
  start: async () => { await mesh.start(); return true },
}
for await (const line of readline.createInterface({ input: process.stdin })) {
  const said = JSON.parse(line)
  process.stdout.write(`${JSON.stringify(await words[said.do](said) ?? null)}\n`)
}
fs.rmSync(process.env.SWARM_NODE_HOME, { recursive: true, force: true })
process.exit(0)
