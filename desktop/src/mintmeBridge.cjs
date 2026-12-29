'use strict'

// The MintMe miner's way from SWARM's page to the Personal Server on this computer (SwarmOS, personal-server-run).
//
// The page has no line to this process and may not be handed the server's password for a WebSocket, which could only
// carry it in its address. So this process holds the line to the server, and gives the page a place of its own to
// connect to: on this computer only, at a port and under a word that are made anew each time the app starts, and
// open to SWARM's page alone. What the page says there goes to the server's /mintme-bridge, and from there to the
// one pool it knows. Nothing here can be pointed anywhere else.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomBytes, timingSafeEqual } = require('node:crypto')
const { WebSocket, WebSocketServer } = require('ws')

/** As in personal-server-run and src/lib/blockchain/mintmeMiner/stratum.ts (MINTME_POOL_LOW_DIFF). */
const BRIDGE = '/mintme-bridge'
const POOL = 'pool.webchain.network:2222'
/** The ports `personal-server create` chooses from. */
const FIRST_PORT = 7777
const LAST_PORT = 7799
/** One miner needs one line. The second is for the moment in which it moves from one receiving address to the next. */
const AT_ONCE = 2
const LARGEST_SAID = 64 * 1024
const LARGEST_LINE = 512 * 1024
/** What the page may say before the server has answered. */
const MOST_WAITING = 16

const settingsDir = () => path.join(os.homedir(), '.config', 'swarmos-personal-server')

/**
 * The Personal Server that is mounted on this computer, as { port, password }, or null. `personal-server` keeps the
 * name of the mounted one in "mounted", and each one's password and port in "servers/<name>".
 */
function mountedServer(dir = settingsDir()) {
  try {
    const name = fs.readFileSync(path.join(dir, 'mounted'), 'utf8').trim()
    if (!name || name !== path.basename(name) || name.startsWith('.')) return null
    const [password = '', said = ''] = fs.readFileSync(path.join(dir, 'servers', name), 'utf8').split('\n')
    const port = Number(said.trim())
    // Only what a header can carry, as `personal-server` asks of a password.
    if (!/^[!-~]{1,128}$/.test(password) || !Number.isInteger(port) || port < FIRST_PORT || port > LAST_PORT) return null
    return { port, password }
  } catch {
    return null
  }
}

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

class MintMeBridge {
  /** `origin` is the one address whose page may mine through here. `find` gives the mounted server. */
  constructor({ origin, find = mountedServer }) {
    this.origin = origin
    this.find = find
    this.word = randomBytes(32).toString('hex')
    this.listening = null
    this.server = null
  }

  /** What the page is told when it asks where to mine: `{ url }`, or null without a Personal Server on this computer. */
  async offer() {
    if (!this.find()) return null
    try {
      const port = await this.listen()
      return { url: `ws://127.0.0.1:${port}/${this.word}` }
    } catch (error) {
      console.warn('The MintMe bridge did not open:', error.message)
      return null
    }
  }

  /** Opens the place for the page once, and gives its port. */
  listen() {
    this.listening ??= new Promise((resolve, reject) => {
      const server = new WebSocketServer({
        host: '127.0.0.1',
        port: 0,
        maxPayload: LARGEST_SAID,
        perMessageDeflate: false,
        verifyClient: ({ origin, req }) => this.known(origin, req.url) && server.clients.size < AT_ONCE
      })
      server.once('error', (error) => { this.listening = null; reject(error) })
      server.once('listening', () => { this.server = server; resolve(server.address().port) })
      server.on('connection', (page) => this.join(page))
    })
    return this.listening
  }

  /** Only SWARM's own page, which this process answers itself, and only with the word it was given. */
  known(origin, url) {
    return origin === this.origin && typeof url === 'string' && same(url, `/${this.word}`)
  }

  /** Joins the page's line to the mounted server's bridge. */
  join(page) {
    const found = this.find()
    if (!found) return page.close(1011, 'no Personal Server is mounted')
    const server = new WebSocket(`ws://127.0.0.1:${found.port}${BRIDGE}?pool=${encodeURIComponent(POOL)}`, {
      headers: { Authorization: `Bearer ${found.password}` },
      maxPayload: LARGEST_LINE,
      perMessageDeflate: false,
      followRedirects: false,
      handshakeTimeout: 20_000
    })
    let waiting = []
    const end = (code, why) => {
      if (page.readyState === WebSocket.OPEN) page.close(code, why)
      if (server.readyState === WebSocket.CONNECTING) server.terminate()
      else if (server.readyState === WebSocket.OPEN) server.close()
    }
    page.on('message', (said, isBinary) => {
      if (isBinary) return end(1003, 'text only')
      if (!waiting) return server.send(said.toString('utf8'))
      if (waiting.push(said.toString('utf8')) > MOST_WAITING) end(1008, 'the server has not answered yet')
    })
    server.on('open', () => {
      for (const said of waiting) server.send(said)
      waiting = null
    })
    server.on('message', (said, isBinary) => {
      if (isBinary) return end(1011, 'the server sent what is no text')
      if (page.readyState === WebSocket.OPEN) page.send(said.toString('utf8'))
    })
    // The server's words for a refusal stay here: among them is whether the password was right.
    server.on('unexpected-response', (_request, response) => {
      response.resume()
      end(1011, 'the Personal Server refused')
    })
    server.on('error', () => end(1011, 'the Personal Server can not be reached'))
    server.on('close', () => end(1001, 'the pool closed the line'))
    page.on('error', () => end(1011, ''))
    page.on('close', () => end(1000, ''))
  }

  close() {
    if (!this.server) return
    for (const page of this.server.clients) page.terminate()
    this.server.close()
    this.server = null
    this.listening = null
  }
}

module.exports = { MintMeBridge, mountedServer, POOL }
