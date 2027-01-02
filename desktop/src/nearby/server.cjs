'use strict'

const { randomBytes, timingSafeEqual } = require('node:crypto')
const { WebSocketServer } = require('ws')
const { NearbyNetwork } = require('./network.cjs')
const { Doors } = require('./doors.cjs')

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
 * (network.cjs). It touches that network only while a page is connected. The same
 * rules are in mobile's NearbyServer.java.
 *
 * It has two ways in. At the plain address there is only this network, for when no
 * server on the internet answers. Under `word` (swarm://local/signaling, `offer`) a page
 * is at the signaling servers of `findDoors` as well: this computer and this network
 * are asked first, then those in their order (doors.cjs). That way opens only
 * while one of them does, so a page that is turned away there goes on as it would
 * without it. The Android app has only the first way so far.
 */
class NearbyServer {
  constructor({ origin, network = {}, holdMs = HOLD_MS, lingerMs = LINGER_MS, findDoors = null, times = {} }) {
    this.origin = origin
    this.findDoors = findDoors
    this.times = times
    this.word = randomBytes(32).toString('hex')
    this.secret = randomBytes(32)
    this.holdMs = holdMs
    this.lingerMs = lingerMs
    /** Peer id to its page's socket. */
    this.pages = new Map()
    this.network = new NearbyNetwork({
      ...network,
      // Only who was let in: a page that still asks the other servers may yet be told that its id is taken.
      ids: () => [...this.pages].filter(([, socket]) => socket.isIn).map(([id]) => id),
      onMessage: (message) => {
        this.pages.get(message.dst)?.doors?.found(message.src)
        this.deliver(message)
      },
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

  /** What the page is told when it asks for swarm://local/signaling. A private tab is somebody else, and gets no way through this computer. */
  offer({ isPrivate = false } = {}) {
    if (isPrivate || !this.findDoors || !this.server?.address()) return null
    return { url: `ws://127.0.0.1:${this.server.address().port}/${this.word}/` }
  }

  /** The way in that was asked for: 'near', 'wide', or null for a word that is not ours. */
  wayIn(pathname) {
    if (pathname === '/peerjs' || pathname === '/') return 'near'
    const asked = Buffer.from(pathname)
    const ours = Buffer.from(`/${this.word}/peerjs`)
    return this.findDoors && asked.length === ours.length && timingSafeEqual(asked, ours) ? 'wide' : null
  }

  welcome(socket, request) {
    const { pathname, searchParams } = new URL(request.url, 'ws://localhost')
    const way = this.wayIn(pathname)
    const id = searchParams.get('id') ?? ''
    const token = searchParams.get('token')
    socket.on('error', () => {})
    const refuse = (type, msg) => {
      socket.send(JSON.stringify({ type, payload: { msg } }))
      socket.close()
    }
    if (!way || !ID.test(id) || this.pages.size >= MOST_PAGES) return refuse('ERROR', 'Not accepted')
    const before = this.pages.get(id)
    // The same page coming back replaces its own old socket.
    if ((before && before.token !== token) || (way === 'near' && !before && this.network.has(id))) return refuse('ID-TAKEN', 'ID is taken')
    before?.terminate()

    socket.token = token
    socket.heardAt = Date.now()
    this.pages.set(id, socket)
    clearTimeout(this.leaving)
    this.network.start()
    socket.on('message', (data) => {
      socket.heardAt = Date.now()
      let message
      try {
        message = JSON.parse(data)
      } catch {
        return
      }
      if (message && PASSED_ON.has(message.type) && typeof message.dst === 'string') {
        const said = { type: message.type, src: id, dst: message.dst, payload: message.payload }
        if (!socket.doors) this.send(said)
        else if (!this.deliver(said)) socket.doors.send(said)
      }
    })
    socket.on('close', () => {
      socket.doors?.stop()
      if (this.pages.get(id) !== socket) return
      this.pages.delete(id)
      this.network.tellIds()
      if (!this.pages.size) {
        this.leaving = setTimeout(() => this.network.stop(), this.lingerMs)
        this.leaving.unref()
      }
    })
    const open = () => {
      socket.isIn = true
      this.network.tellIds()
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ type: 'OPEN' }))
    }
    if (way === 'near') return open()
    socket.doors = new Doors({
      id,
      token,
      secret: this.secret,
      doors: this.findDoors(),
      times: this.times,
      onOpen: open,
      onTaken: () => refuse('ID-TAKEN', 'ID is taken'),
      onAlone: () => refuse('ERROR', 'No signaling server answers'),
      near: (message) => this.network.send(message),
      onMessage: (message) => { if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message)) }
    })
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

  /**
   * Another device holds this id by right: PeerJS ids are one of a kind. A page that is at the servers of the internet
   * goes by their word alone, or anybody on this network could keep it off all of them.
   */
  drop(id) {
    const socket = this.pages.get(id)
    if (!socket?.doors) socket?.close()
  }

  stop() {
    clearInterval(this.sweep)
    clearTimeout(this.leaving)
    this.network.stop()
    for (const socket of this.pages.values()) { socket.doors?.stop(); socket.terminate() }
    this.server?.close()
  }
}

module.exports = { NearbyServer }
