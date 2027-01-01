// The SWARM node of SwarmOS, as a program without a browser.
//
//   swarm-node              runs until it is told to stop
//   swarm-node ask <word>   asks the one that runs: status, account (the set-up left one to make), or
//                           sharing '{"on":true,"speed":1,"data":50}'
//
// It is asked through the door (door.ts). SWARM_NODE_LOUD=1 also writes what the engine says to itself.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const run = process.env.XDG_RUNTIME_DIR
if (!run) {
  console.error('XDG_RUNTIME_DIR is not set.')
  process.exit(1)
}
const place = path.join(run, 'swarm-node.sock')
/** The page that was built with this engine. */
const web = path.resolve(process.env.SWARM_NODE_WEB || path.join(import.meta.dirname, '../web'))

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

  // It brings parts of the engine, so it comes after what the engine needs around it.
  const { openDoor } = await import('./door')
  const { serveMesh } = await import('./meshDoor')
  const server = openDoor(place, {
    status: () => engine.status(),
    account: () => { engine.account(); return {} },
    /** Swarm Browser shows the page that came with this engine, as the two share their databases. */
    page: () => (fs.existsSync(path.join(web, 'index.html')) ? { dir: web } : { error: 'none' }),
    sharing: async (choice) => { await engine.share(choice ?? {}); return engine.status().sharing },
  }, { mesh: (line) => serveMesh(line, engine.mesh, engine.attended) })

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
