// The SWARM node of SwarmOS, as a program without a browser.
//
//   swarm-node              runs until it is told to stop
//   swarm-node move         the same, and first takes over the account of Swarm Browser, whose page brings it (src/swarmos.ts). It is
//                           on SWARM only once all of it is here. Otherwise it ends, and nothing has changed
//   swarm-node ask <word>   asks the one that runs: status, account (the set-up left one to make), or
//                           sharing '{"on":true,"speed":1,"data":50}'
//
// It is asked through the door (door.ts). SWARM_NODE_LOUD=1 also writes what the engine says to itself.
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const run = process.env.XDG_RUNTIME_DIR
if (!run) {
  console.error('XDG_RUNTIME_DIR is not set.')
  process.exit(1)
}
const place = path.join(run, 'swarm-node.sock')
/** The page that was built with this engine. */
const web = path.resolve(process.env.SWARM_NODE_WEB || path.join(import.meta.dirname, '../web'))

/**
 * The account lives in SwarmOS while this is there. It says where the node is, and Swarm Browser goes by it (desktop/src/osNode.cjs):
 * written last, so that an account half on its way still lives in the browser.
 */
const lives = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'swarmos-engine')
function live() {
  const here = `${path.dirname(web)}\n`
  if (fs.existsSync(lives) && fs.readFileSync(lives, 'utf8') === here) return
  fs.mkdirSync(path.dirname(lives), { recursive: true })
  fs.writeFileSync(`${lives}.new`, here, { flush: true })
  fs.renameSync(`${lives}.new`, lives)
}

async function ask(what: string, more?: string) {
  const socket = net.connect(place)
  socket.end(`${JSON.stringify({ ask: what, ...(more ? { choice: JSON.parse(more) } : {}) })}\n`)
  let said = ''
  for await (const part of socket.setEncoding('utf8')) said += part
  process.stdout.write(said)
  process.exitCode = said && !('error' in JSON.parse(said)) ? 0 : 1
}

async function serve(moving = false) {
  if (!process.env.SWARM_NODE_LOUD) console.log = console.info = console.debug = () => {}
  // As in a page, where a promise or a timer that failed ends nothing else.
  process.on('unhandledRejection', (error) => console.warn('[node] A promise failed:', error))
  process.on('uncaughtException', (error) => console.error('[node] Something failed:', error))

  if (moving && fs.existsSync(lives)) {
    console.error('The account lives in SwarmOS already.')
    process.exit(1)
  }
  let engine: Awaited<ReturnType<typeof import('./engine').startEngine>> | null = null
  const begin = async () => {
    engine = await (await import('./engine')).startEngine()
    live()
  }
  let around: typeof import('./globals.mjs')
  try {
    around = await import('./globals.mjs') // everything the engine needs around it, before any of it is read
    // What an earlier try left. The storage is open to this node alone by now, so no other has it.
    if (moving) around.storage.empty()
    else await begin()
  } catch (error) {
    console.error(/locked/i.test(String(error)) ? 'The node runs already.' : error)
    process.exit(1)
  }

  // It brings parts of the engine, so it comes after what the engine needs around it.
  const { openDoor } = await import('./door')
  const { serveMesh } = await import('./meshDoor')
  const server = openDoor(place, {
    status: () => engine?.status() ?? { moving: true },
    account: () => { engine?.account(); return {} },
    /** Everything is here, and was compared (src/lib/osNode/move.ts). */
    moved: async () => {
      if (engine) return { error: 'not moving' }
      around.storage.settle()
      live()
      await begin()
      return {}
    },
    unmoved: () => {
      if (engine) return { error: 'not moving' }
      around.storage.empty()
      setTimeout(stop, 100)
      return {}
    },
    /** Swarm Browser shows the page that came with this engine, as the two share their databases. */
    page: () => (fs.existsSync(path.join(web, 'index.html')) ? { dir: web } : { error: 'none' }),
    sharing: async (choice) => {
      if (!engine) return { error: 'moving' }
      await engine.share(choice ?? {})
      return engine.status().sharing
    },
  }, { mesh: (line) => { if (engine) serveMesh(line, engine.mesh, engine.attended) } })

  const stop = () => {
    server.close()
    if (engine) engine.stop()
    else around.storage.close()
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
else if (word === 'move') await serve(true)
else {
  console.error('swarm-node [move | ask status | ask account | ask sharing <choice>]')
  process.exitCode = 2
}
