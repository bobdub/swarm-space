// The SWARM node of SwarmOS, as a program without a browser.
//
//   swarm-node              runs until it is told to stop
//   swarm-node ask <word>   asks the one that runs: status, account (the set-up left one to make), or
//                           sharing '{"on":true,"speed":1,"data":50}'
//
// It is asked through a socket in the person's own runtime folder, which nobody else on the computer can open: one line of
// JSON in, one line out. SWARM_NODE_LOUD=1 also writes what the engine says to itself.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const run = process.env.XDG_RUNTIME_DIR
if (!run) {
  console.error('XDG_RUNTIME_DIR is not set.')
  process.exit(1)
}
const place = path.join(run, 'swarm-node.sock')
const LONGEST = 4096

async function ask(what: string, more?: string) {
  const socket = net.connect(place)
  socket.end(`${JSON.stringify({ ask: what, ...(more ? { choice: JSON.parse(more) } : {}) })}\n`)
  let said = ''
  for await (const part of socket.setEncoding('utf8')) said += part
  process.stdout.write(said)
  process.exitCode = said && !('error' in JSON.parse(said)) ? 0 : 1
}

async function serve() {
  if (!process.env.SWARM_NODE_LOUD) console.log = console.info = console.debug = () => {}
  // As in a page, where a promise or a timer that failed ends nothing else.
  process.on('unhandledRejection', (error) => console.warn('[node] A promise failed:', error))
  process.on('uncaughtException', (error) => console.error('[node] Something failed:', error))

  let engine: Awaited<ReturnType<typeof import('./engine').startEngine>>
  try {
    await import('./globals.mjs') // everything the engine needs around it, before any of it is read
    engine = await (await import('./engine')).startEngine()
  } catch (error) {
    console.error(/locked/i.test(String(error)) ? 'The node runs already.' : error)
    process.exit(1)
  }

  const answers: Record<string, (choice?: object) => unknown> = {
    status: () => engine.status(),
    account: () => { engine.account(); return {} },
    sharing: async (choice) => { await engine.share(choice ?? {}); return engine.status().sharing },
  }
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    let heard = ''
    socket.setEncoding('utf8').on('error', () => socket.destroy()).on('data', async (part) => {
      if (heard.includes('\n')) return
      heard += part
      if (heard.length > LONGEST) return void socket.destroy()
      if (!heard.includes('\n')) return
      let said: unknown
      try {
        const { ask, choice } = JSON.parse(heard.slice(0, heard.indexOf('\n')))
        said = Object.hasOwn(answers, ask) ? await answers[ask](choice) : { error: 'unknown' }
      } catch (error) { said = { error: error instanceof Error ? error.message : 'failed' } }
      socket.end(`${JSON.stringify(said)}\n`)
    })
  })
  // The storage is ours, so a socket that is there was left by a node that is gone.
  fs.rmSync(place, { force: true })
  process.umask(0o077)
  server.listen(place)

  const stop = () => {
    server.close()
    engine.stop()
    process.exit(0)
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

const [word, what = '', more] = process.argv.slice(2)
if (word === 'ask') await ask(what, more).catch((error) => {
  console.error(error.code === 'ENOENT' || error.code === 'ECONNREFUSED' ? 'The node does not run.' : error.message)
  process.exitCode = 1
})
else if (word === undefined) await serve()
else {
  console.error('swarm-node [ask status | ask account | ask sharing <choice>]')
  process.exitCode = 2
}
