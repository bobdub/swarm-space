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
const { setTimeout: wait } = require('node:timers/promises')
const { WebSocketServer } = require('ws')
const { keysIn } = require('./closedKeys.cjs')

/** What a line can be, as in os/node/src/door.ts. */
const LINES = ['storage', 'local', 'mesh']
/** Three lines for each window. */
const AT_ONCE = 60
/** A piece of a file, or a page with its pictures, is far below this. */
const LARGEST = 256 * 1024 * 1024
/** When this much waits for one side, the other is not read from for now. */
const MUCH = 8 * 1024 * 1024
const ANSWER_MS = 5_000
/** How long what a page put in its history may take to get here. */
const KEYS_MS = 20_000
const WORD = /^keys-[0-9a-f-]{36}$/

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

class OsNode {
  /**
   * `origin` is the one address whose page may use it. `lives` is the file in which SwarmOS says that the account lives in it, and
   * where its node is (os/node/src/main.ts). `entries` gives what Chromium wrote of the history of this app's pages.
   */
  constructor({ origin, lives, entries = () => [], run = process.env.XDG_RUNTIME_DIR }) {
    this.origin = origin
    this.lives = lives
    this.entries = entries
    this.place = process.platform === 'linux' && run ? path.join(run, 'swarm-node.sock') : null
    this.word = randomBytes(32).toString('hex')
    this.listening = null
    this.server = null
  }

  /** Asks the node one thing, and gives back the answer, or null when there is no node or it doesn't know. */
  ask(what, choice, ms = ANSWER_MS) {
    if (!this.place) return Promise.resolve(null)
    return new Promise((resolve) => {
      let heard = ''
      const socket = net.connect(this.place)
      const end = (said) => { socket.destroy(); resolve(said) }
      socket.setTimeout(ms, () => end(null))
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
   * the one that has the account doesn't run, and null without one. Where the account lives in SwarmOS this app never starts an engine of its
   * own, for as long as the node is there: that one would be somebody else, with what this browser had before.
   */
  async page() {
    if (!this.place) return null
    const said = await this.ask('page')
    if (typeof said?.dir === 'string' && path.isAbsolute(said.dir)) return { dir: said.dir }
    return this.hasAccount() || await this.runs() ? { wait: true } : null
  }

  hasAccount() {
    try {
      const node = fs.readFileSync(this.lives, 'utf8').trim()
      return path.isAbsolute(node) && fs.existsSync(node)
    } catch { return false }
  }

  /** `swarm://local/node`: where the page speaks with the node. A private tab is nobody, and gets nothing. */
  async offer({ isPrivate = false } = {}) {
    const said = isPrivate ? null : await this.ask('status')
    return said && { url: `ws://127.0.0.1:${await this.listen()}/${this.word}`, moving: said.moving === true }
  }

  /**
   * What the page says while it brings the account from this browser to SwarmOS (src/swarmos.ts): that it is done, that it failed, or
   * that it needs what is in keys no script can read. At any other time nothing is listened to.
   */
  async take(body, { isPrivate = false } = {}) {
    if (isPrivate || (await this.ask('status'))?.moving !== true) return null
    let said
    try { said = JSON.parse(body) } catch { return null }
    if (said?.moved === null) return this.ask('unmoved')
    if (Number.isSafeInteger(said?.moved)) return this.ask('moved', undefined, 0)
    if (!Number.isSafeInteger(said?.keys) || !WORD.test(said.word)) return null
    for (const end = Date.now() + KEYS_MS; Date.now() < end; await wait(50)) {
      for (const entry of this.entries()) {
        const keys = keysIn(entry, said.word, said.keys)
        if (keys) return { keys }
      }
    }
    return null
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
      if (!said) return otherwise()
      service.follow(said)
      return { ...said, out: service.offer().out }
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
