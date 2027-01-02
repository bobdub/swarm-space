// The node's engine with a few words more, for the tests: one line of JSON in, one line out.
import '../src/globals.mjs'
import readline from 'node:readline'

console.log = console.info = console.debug = console.warn = () => {}
process.on('unhandledRejection', () => {})
const { startEngine } = await import('../src/engine')
const store = await import('@/lib/store')
const { getDirectMessenger } = await import('@/lib/chat/directMessages')
const engine = await startEngine()
const { mesh } = engine
const CHUNK = 1_398_104
const heard: unknown[] = []
mesh.onMessage('os-node-test' as never, (from: string, payload: unknown) => heard.push({ from, payload, user: mesh.provenUserId(from) }))

const words: Record<string, (said: { id: string; to: string; n: number; text: string }) => unknown> = {
  status: () => engine.status(),
  account: () => { engine.account(); return true },
  link: ({ to }) => { mesh.connectToPeer(to); return true },
  links: () => mesh.getConnectedPeerIds().map((id: string) => ({ id, user: mesh.provenUserId(id) })),
  tell: ({ to }) => mesh.send('os-node-test' as never, to, { hello: 'from the node' }),
  heard: () => heard,
  /** A private message. */
  write: async ({ to, text }) => Boolean(await getDirectMessenger()?.send(to, text)),
  read: async () => {
    const all = await getDirectMessenger()!.held()
    return all!.length ? (await getDirectMessenger()!.history(all![0].conversationId)).map(({ text }) => text) : []
  },
  /** How far each of those written here has come. */
  written: async () => (await store.getAll<{ status: string }>('direct_messages')).map(({ status }) => status),
  share: () => engine.share({ on: true, speed: 0 }).then(() => true),
  /** Keeps a file of `n` pieces here. */
  keep: async ({ id, n }) => {
    const chunks = Array.from({ length: n }, (_, i) => `chunk-${id}-${i}`)
    for (const [seq, ref] of chunks.entries()) await store.put('chunks', { ref, seq, total: n, size: 1_048_576, iv: 'aaaa', cipher: String(seq % 10).repeat(CHUNK), meta: {} })
    await store.put('manifests', { fileId: id, chunks, originalName: id, size: n * 1_048_576, mime: 'x', createdAt: new Date().toISOString() })
    return n
  },
  /** Asks a peer for the file, and says how many of its pieces are here afterwards. */
  take: async ({ id, to }) => {
    await mesh.ensureManifestAndChunks(id, to).catch(() => {})
    return (await store.getAll<{ ref: string; cipher: string }>('chunks')).filter(({ ref, cipher }) => ref.startsWith(`chunk-${id}-`) && cipher.length === CHUNK).length
  },
  stop: () => { engine.stop(); setImmediate(() => process.exit(0)); return true },
}
for await (const line of readline.createInterface({ input: process.stdin })) {
  const said = JSON.parse(line)
  process.stdout.write(`${JSON.stringify(await words[said.do](said) ?? null)}\n`)
}
