'use strict'

// SwarmOS can be on SWARM by itself (os/node). Then this app is a window on it: SWARM's page gets its storage, its connections
// and its identity from the node, and starts no engine of its own, as two engines with one account would be two people.
//
// The node has a door only this person can open (os/node/src/door.ts). The page can't open it, so it gets a place on this
// computer that opens to it alone, under a word made anew each time the app starts (as in mintmeBridge.cjs), and what the two
// say is passed on as it is. The page comes from the node's package too, because page and engine share their databases.

const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { randomBytes, timingSafeEqual } = require('node:crypto')
const { WebSocketServer } = require('ws')

/** What a line can be, as in os/node/src/door.ts. */
const LINES = ['storage', 'local', 'mesh']
/** Three lines for each window. */
const AT_ONCE = 60
/** A piece of a file, or a page with its pictures, is far below this. */
const LARGEST = 256 * 1024 * 1024
/** When this much waits for one side, the other is not read from for now. */
const MUCH = 8 * 1024 * 1024
const ANSWER_MS = 5_000

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

class OsNode {
  /** `origin` is the one address whose page may use it. `remembers` is a file that keeps where the node's page was. */
  constructor({ origin, remembers, run = process.env.XDG_RUNTIME_DIR }) {
    this.origin = origin
    this.remembers = remembers
    this.place = process.platform === 'linux' && run ? path.join(run, 'swarm-node.sock') : null
    this.word = randomBytes(32).toString('hex')
    this.listening = null
    this.server = null
  }

  /** Asks the node one thing, and gives back the answer, or null when there is no node or it doesn't know. */
  ask(what, choice) {
    if (!this.place) return Promise.resolve(null)
    return new Promise((resolve) => {
      let heard = ''
      const socket = net.connect(this.place)
      const end = (said) => { socket.destroy(); resolve(said) }
      socket.setTimeout(ANSWER_MS, () => end(null))
      socket.setEncoding('utf8').on('data', (part) => { heard += part }).on('error', () => end(null)).on('end', () => {
        try {
          const said = JSON.parse(heard)
          end(said && typeof said === 'object' && !('error' in said) ? said : null)
        } catch { end(null) }
      })
      socket.end(`${JSON.stringify({ ask: what, ...(choice && { choice }) })}\n`)
    })
  }

  /** Whether a node is there, also one that is too busy to answer. A socket that a stopped one left refuses. */
  runs() {
    if (!this.place) return Promise.resolve(false)
    return new Promise((resolve) => {
      const socket = net.connect(this.place)
      const end = (there) => { socket.destroy(); resolve(there) }
      socket.once('connect', () => end(true)).on('error', (error) => end(!['ENOENT', 'ECONNREFUSED'].includes(error.code)))
    })
  }

  /**
   * Where this app's page comes from: { dir } for the folder the node names, { wait: true } while a node runs and names none, or
   * one that was here before doesn't run, and null without one. An app that was its window once never starts an engine of its own by itself, for
   * as long as SwarmOS has the node: that one would be somebody else, with what this browser had before.
   */
  async page() {
    if (!this.place) return null
    const said = await this.ask('page')
    if (typeof said?.dir === 'string' && path.isAbsolute(said.dir)) {
      if (this.before() !== said.dir) fs.writeFileSync(this.remembers, said.dir)
      return { dir: said.dir }
    }
    const before = this.before()
    return (before && fs.existsSync(before)) || await this.runs() ? { wait: true } : null
  }

  before() {
    try { return fs.readFileSync(this.remembers, 'utf8') } catch { return null }
  }

  /** `swarm://local/node`: where the page speaks with the node. A private tab is nobody, and gets nothing. */
  async offer({ isPrivate = false } = {}) {
    if (isPrivate || !(await this.ask('status'))) return null
    return { url: `ws://127.0.0.1:${await this.listen()}/${this.word}` }
  }

  /** A service of this app that the node has itself, such as the account of the set-up: offered only while there is no node. */
  without(service) {
    const ours = async (isPrivate) => isPrivate || !(await this.runs())
    return {
      offer: async ({ isPrivate = false } = {}) => ((await ours(isPrivate)) ? service.offer({ isPrivate }) : null),
      take: async (body, { isPrivate = false } = {}) => ((await ours(isPrivate)) ? service.take(body, { isPrivate }) : null)
    }
  }

  /** What is shared and how fast (keepSharing.cjs). With a node that is the node's choice, and only whether a window is open is this app's. */
  sharing(service) {
    const withNode = async (isPrivate, choice, otherwise) => {
      const said = isPrivate ? null : await this.ask('sharing', choice)
      return said ? { ...said, out: service.offer().out } : otherwise()
    }
    return {
      offer: async ({ isPrivate = false } = {}) => withNode(isPrivate, {}, () => service.offer({ isPrivate })),
      take: async (body, { isPrivate = false } = {}) => {
        let choice
        try { choice = JSON.parse(body) } catch { return null }
        if (!choice || typeof choice !== 'object') return null
        // The node says nothing to a choice that is none. That must not end up as this app's own.
        return withNode(isPrivate, choice, async () => (!isPrivate && await this.runs() ? null : service.take(body, { isPrivate })))
      }
    }
  }

  listen() {
    this.listening ??= new Promise((resolve, reject) => {
      const server = new WebSocketServer({
        host: '127.0.0.1',
        port: 0,
        maxPayload: LARGEST,
        perMessageDeflate: false,
        verifyClient: ({ origin, req }) => this.lineAt(origin, req.url) !== null && server.clients.size < AT_ONCE
      })
      server.once('error', (error) => { this.listening = null; reject(error) })
      server.once('listening', () => { this.server = server; resolve(server.address().port) })
      server.on('connection', (page, request) => this.join(page, this.lineAt(this.origin, request.url)))
    })
    return this.listening
  }

  /** Which line is asked for, or null for anybody but SWARM's own page with the word it was given. */
  lineAt(origin, url) {
    if (origin !== this.origin || typeof url !== 'string') return null
    return LINES.find((line) => same(url, `/${this.word}/${line}`)) ?? null
  }

  /** One message of the page is one line of the node's. */
  join(page, line) {
    const node = net.connect(this.place)
    node.write(`${JSON.stringify({ ask: line })}\n`)
    const end = () => { node.destroy(); page.close() }
    page.on('message', (said, isBinary) => {
      const text = said.toString('utf8')
      if (isBinary || text.includes('\n')) return end()
      if (!node.write(`${text}\n`) && node.writableLength > MUCH) {
        page.pause()
        node.once('drain', () => page.resume())
      }
    })
    let parts = []
    node.setEncoding('utf8').on('data', (part) => {
      let from = 0
      for (let at = part.indexOf('\n'); at >= 0; at = part.indexOf('\n', from)) {
        page.send(parts.join('') + part.slice(from, at), () => { if (page.bufferedAmount <= MUCH) node.resume() })
        parts = []
        from = at + 1
      }
      if (from < part.length) parts.push(part.slice(from))
      if (page.bufferedAmount > MUCH) node.pause()
    })
    node.on('error', end).on('close', end)
    page.on('error', end).on('close', end)
  }

  close() {
    if (!this.server) return
    for (const page of this.server.clients) page.terminate()
    this.server.close()
    this.server = null
    this.listening = null
  }
}

module.exports = { OsNode }
