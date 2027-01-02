'use strict'

const { randomBytes } = require('node:crypto')
const dgram = require('node:dgram')
const os = require('node:os')
const { WebSocket, WebSocketServer } = require('ws')

/** Swarm Browsers call out here. Equal to NearbyNetwork.java, or phones and computers miss each other. */
const GROUP = '239.255.83.87'
const PORT = 48387
const CALL_MS = 4_000
const LARGEST_MESSAGE = 64 * 1024
const MOST_DEVICES = 32
const MOST_IDS = 64
const NODE = /^[0-9a-f]{32}$/
const PASSED_ON = new Set(['OFFER', 'ANSWER', 'CANDIDATE', 'LEAVE', 'EXPIRE'])

const number = (address) => address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0)

/** Whether an address is on one of the networks this device is on itself. */
function isOnOwnNetwork(address, interfaces = os.networkInterfaces()) {
  const plain = address.replace(/^::ffff:/, '')
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(plain)) return false
  return Object.values(interfaces).flat().some(({ family, address: own, netmask }) => {
    if (family !== 'IPv4') return false
    const size = 2 ** 32 - number(netmask)
    return Math.floor(number(plain) / size) === Math.floor(number(own) / size)
  })
}

/**
 * The other Swarm Browsers on this network. Each calls out by multicast,
 * `{"swarm":1,"node":…,"port":…}`; of two that hear each other the one with
 * the lower node id connects. Over that link go the peer ids each side has,
 * `{"ids":[…]}`, and signaling messages, `{"message":{…}}`. Nothing else is
 * passed on, and what arrives is trusted no more than a public server's word:
 * peers prove who they are over their own encrypted link.
 */
class NearbyNetwork {
  constructor({ ids, onMessage, onTaken, group = GROUP, port = PORT, callMs = CALL_MS }) {
    Object.assign(this, { ids, onMessage, onTaken, group, port, callMs })
    this.node = randomBytes(16).toString('hex')
    /** Node id to its link: a socket with `node` and `ids`. */
    this.links = new Map()
    this.dialing = new Set()
    this.running = false
  }

  start() {
    if (this.running) return
    this.running = true
    const server = new WebSocketServer({
      host: '0.0.0.0',
      port: 0,
      maxPayload: LARGEST_MESSAGE,
      // Browsers always name their origin; Swarm Browser never does here.
      verifyClient: ({ origin, req }) => !origin && isOnOwnNetwork(req.socket.remoteAddress ?? '')
    })
    server.on('error', (error) => console.warn('Nearby devices:', error.message))
    server.on('connection', (socket) => this.join(socket))
    server.on('listening', () => {
      if (this.server === server) this.listen()
    })
    this.server = server
  }

  listen() {
    const radio = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    this.radio = radio
    radio.on('error', (error) => console.warn('Nearby devices:', error.message))
    radio.on('message', (data, from) => this.hear(data, from.address))
    radio.bind(this.port, () => {
      if (this.radio !== radio) return
      this.call()
      this.calling = setInterval(() => this.call(), this.callMs)
      this.calling.unref()
    })
  }

  /** On every network the device is on, which may have changed since the last call. */
  async call() {
    const { radio } = this
    const text = JSON.stringify({ swarm: 1, node: this.node, port: this.server.address().port })
    for (const { family, address } of Object.values(os.networkInterfaces()).flat()) {
      if (family !== 'IPv4') continue
      try {
        radio.addMembership(this.group, address)
      } catch { /* joined before */ }
      try {
        radio.setMulticastInterface(address)
        // One at a time: the socket sends on the network chosen last.
        await new Promise((sent) => radio.send(text, this.port, this.group, sent))
      } catch { /* a network that is going away, or the radio was closed */ }
    }
  }

  hear(data, address) {
    let heard
    try {
      heard = JSON.parse(data)
    } catch {
      return
    }
    if (heard?.swarm !== 1 || !NODE.test(heard.node) || !Number.isInteger(heard.port) || heard.port < 1 || heard.port > 65535) return
    if (heard.node <= this.node || this.links.has(heard.node) || this.dialing.has(heard.node)) return
    if (this.links.size + this.dialing.size >= MOST_DEVICES || !isOnOwnNetwork(address)) return
    this.dialing.add(heard.node)
    const socket = new WebSocket(`ws://${address}:${heard.port}/`, { maxPayload: LARGEST_MESSAGE, handshakeTimeout: this.callMs })
    socket.on('close', () => this.dialing.delete(heard.node))
    this.join(socket)
  }

  join(socket) {
    // Whoever joins must say who they are soon.
    const patience = setTimeout(() => { if (!socket.node) socket.terminate() }, this.callMs * 2)
    patience.unref()
    socket.ids = new Set()
    socket.on('error', () => {})
    socket.on('close', () => {
      clearTimeout(patience)
      if (this.links.get(socket.node) === socket) this.links.delete(socket.node)
    })
    const greet = () => socket.send(JSON.stringify({ node: this.node, ids: this.ids() }))
    if (socket.readyState === WebSocket.OPEN) greet()
    else socket.once('open', greet)
    socket.on('message', (data) => {
      let said
      try {
        said = JSON.parse(data)
      } catch {
        return socket.terminate()
      }
      if (!socket.node) {
        if (!NODE.test(said?.node) || said.node === this.node || this.links.has(said.node) || this.links.size >= MOST_DEVICES) return socket.terminate()
        socket.node = said.node
        this.links.set(said.node, socket)
        this.dialing.delete(said.node)
        // Whoever was let in here since our greeting was told to nobody on this link.
        socket.send(JSON.stringify({ ids: this.ids() }))
      }
      if (Array.isArray(said?.ids)) this.learn(socket, said.ids)
      const message = said?.message
      // A device speaks only for its own peers.
      if (message && PASSED_ON.has(message.type) && typeof message.dst === 'string' && socket.ids.has(message.src)) {
        this.onMessage({ type: message.type, src: message.src, dst: message.dst, payload: message.payload })
      }
    })
  }

  learn(socket, ids) {
    socket.ids = new Set(ids.filter((id) => typeof id === 'string' && id.length <= 128).slice(0, MOST_IDS))
    // Two devices took the same id before they met: the lower node keeps it.
    if (socket.node < this.node) for (const id of this.ids()) if (socket.ids.has(id)) this.onTaken(id)
  }

  tellIds() {
    const text = JSON.stringify({ ids: this.ids() })
    for (const socket of this.links.values()) socket.send(text)
  }

  has(id) {
    return [...this.links.values()].some((socket) => socket.ids.has(id))
  }

  /** False when no device here has that peer. */
  send(message) {
    const socket = [...this.links.values()].find((each) => each.ids.has(message.dst))
    socket?.send(JSON.stringify({ message }))
    return Boolean(socket)
  }

  stop() {
    if (!this.running) return
    this.running = false
    clearInterval(this.calling)
    try { this.radio?.close() } catch { /* never opened */ }
    for (const socket of this.server.clients) socket.terminate()
    for (const socket of this.links.values()) socket.terminate()
    this.server.close()
    this.radio = this.server = null
    this.links.clear()
    this.dialing.clear()
  }
}

module.exports = { NearbyNetwork, isOnOwnNetwork }
