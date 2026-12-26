'use strict'

const { WebSocketServer } = require('ws')
const { NearbyNetwork } = require('./network.cjs')

const LARGEST_MESSAGE = 64 * 1024
const MOST_PAGES = 32
/** PeerJS sends a heartbeat every 5 s. */
const SILENT_MS = 60_000
/** How long a message waits for someone who is still being found. */
const HOLD_MS = 5_000
/** After the last page leaves, the local network is left alone again. */
const LINGER_MS = 30_000
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const PASSED_ON = new Set(['OFFER', 'ANSWER', 'CANDIDATE', 'LEAVE', 'EXPIRE'])

/**
 * A PeerJS signaling server for this device's own pages, on the loopback
 * address. It speaks PeerJS's protocol, and passes messages for anyone it does
 * not have itself to the Swarm Browsers it finds on the local network
 * (network.cjs). It touches that network only while a page is connected, which
 * is only when no server on the internet answers. The same rules are in
 * mobile's NearbyServer.java.
 */
class NearbyServer {
  constructor({ origin, network = {}, holdMs = HOLD_MS, lingerMs = LINGER_MS }) {
    this.origin = origin
    this.holdMs = holdMs
    this.lingerMs = lingerMs
    /** Peer id to its page's socket. */
    this.pages = new Map()
    this.network = new NearbyNetwork({
      ...network,
      ids: () => [...this.pages.keys()],
      onMessage: (message) => this.deliver(message),
      onTaken: (id) => this.drop(id)
    })
  }

  /** Resolves to the port. */
  start() {
    this.server = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      maxPayload: LARGEST_MESSAGE,
      // Any website could try this address; only the app's own pages may use it.
      verifyClient: ({ origin }) => origin === this.origin
    })
    this.server.on('connection', (socket, request) => this.welcome(socket, request))
    this.sweep = setInterval(() => {
      for (const socket of this.pages.values()) if (Date.now() - socket.heardAt > SILENT_MS) socket.terminate()
    }, SILENT_MS / 4)
    this.sweep.unref()
    return new Promise((resolve, reject) => {
      this.server.once('listening', () => {
        this.server.on('error', () => {})
        resolve(this.server.address().port)
      })
      this.server.once('error', reject)
    })
  }

  welcome(socket, request) {
    const id = new URL(request.url, 'ws://localhost').searchParams.get('id') ?? ''
    const token = new URL(request.url, 'ws://localhost').searchParams.get('token')
    socket.on('error', () => {})
    const refuse = (type, msg) => {
      socket.send(JSON.stringify({ type, payload: { msg } }))
      socket.close()
    }
    if (!ID.test(id) || this.pages.size >= MOST_PAGES) return refuse('ERROR', 'Not accepted')
    const before = this.pages.get(id)
    // The same page coming back replaces its own old socket.
    if ((before && before.token !== token) || (!before && this.network.has(id))) return refuse('ID-TAKEN', 'ID is taken')
    before?.terminate()

    socket.token = token
    socket.heardAt = Date.now()
    this.pages.set(id, socket)
    clearTimeout(this.leaving)
    this.network.start()
    this.network.tellIds()
    socket.on('message', (data) => {
      socket.heardAt = Date.now()
      let message
      try {
        message = JSON.parse(data)
      } catch {
        return
      }
      if (message && PASSED_ON.has(message.type) && typeof message.dst === 'string') {
        this.send({ type: message.type, src: id, dst: message.dst, payload: message.payload })
      }
    })
    socket.on('close', () => {
      if (this.pages.get(id) !== socket) return
      this.pages.delete(id)
      this.network.tellIds()
      if (!this.pages.size) {
        this.leaving = setTimeout(() => this.network.stop(), this.lingerMs)
        this.leaving.unref()
      }
    })
    socket.send(JSON.stringify({ type: 'OPEN' }))
  }

  /** To a page of this device. */
  deliver(message) {
    const socket = this.pages.get(message.dst)
    socket?.send(JSON.stringify(message))
    return Boolean(socket)
  }

  send(message) {
    if (this.deliver(message) || this.network.send(message)) return
    if (message.type !== 'OFFER') return
    // Somebody new on the network is heard of within seconds.
    setTimeout(() => {
      if (this.deliver(message) || this.network.send(message)) return
      this.deliver({ type: 'EXPIRE', src: message.dst, dst: message.src })
    }, this.holdMs).unref()
  }

  /** Another device holds this id by right: PeerJS ids are one of a kind. */
  drop(id) {
    this.pages.get(id)?.close()
  }

  stop() {
    clearInterval(this.sweep)
    clearTimeout(this.leaving)
    this.network.stop()
    for (const socket of this.pages.values()) socket.terminate()
    this.server?.close()
  }
}

module.exports = { NearbyServer }
