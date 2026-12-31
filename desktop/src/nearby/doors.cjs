'use strict'

const { createHmac } = require('node:crypto')
const { WebSocket } = require('ws')

const LARGEST_MESSAGE = 64 * 1024
/** How long a server may take to let somebody in. */
const PATIENCE_MS = 7_000
/** Once one server on the internet is open, the others get this long before the page goes on. */
const GRACE_MS = 1_500
const HEARTBEAT_MS = 5_000
/** A line that says nothing for this long, not even to a ping, is dead: the computer slept, or changed networks. */
const SILENT_MS = 45_000
const RETRY_MS = [2_000, 5_000, 15_000, 60_000, 120_000]
/** With no server on the internet for this long, the page is told, and looks for a way by itself. */
const ALONE_MS = 20_000
/** Who is there answers within a second or two. After this long the next door is asked, so nobody can hide a peer by saying that they have it. */
const ANSWER_MS = 6_000
const MOST_KEPT = 64
const MOST_WAYS = 512
const PASSED_ON = new Set(['OFFER', 'ANSWER', 'CANDIDATE', 'LEAVE', 'EXPIRE'])

/** PeerJS's own server, where every website and phone is. The last to be asked, and never left out. */
const CLOUD = { id: 'peerjs-cloud', url: 'wss://0.peerjs.com/', home: true }

/** A peer's own id. There is one of each, wherever it is. */
const OWN_ID = /^peer-/

const remember = (map, key, value) => {
  map.delete(key)
  map.set(key, value)
  if (map.size > MOST_WAYS) map.delete(map.keys().next().value)
}

/**
 * One peer id at several signaling servers at once. Servers don't know each other's peers, so being at one only would
 * hide this peer from everybody else. The doors are asked in their order: an OFFER goes to the first, and when that one
 * says that the peer is not there (EXPIRE), or nobody answers, it goes to the next with everything that belongs to it.
 * Never to two at once, or somebody who is at both would answer twice.
 *
 * Before all of them comes the local network (`near`, which gives back whether it has that peer).
 *
 * Names that anybody may take, such as the lobby's (src/lib/p2p/lobbyBeacon.ts), are asked for at PeerJS Cloud first: a
 * newcomer has to meet everybody there, and not whoever took the same name at a smaller server.
 *
 * A door is { id, url, home, local, password }. `home` is where everybody meets (CLOUD): only its word that an id is taken counts, so
 * no other server can keep this device off the network. A `local` one is on this computer, and is no way to the internet.
 */
class Doors {
  constructor({ id, token, secret, doors, onOpen, onTaken, onAlone, onMessage, near = () => false, times = {} }) {
    Object.assign(this, { id, onOpen, onTaken, onAlone, onMessage, near })
    this.nearDoor = { near: true, state: 'open' }
    this.times = { patience: PATIENCE_MS, grace: GRACE_MS, heartbeat: HEARTBEAT_MS, silent: SILENT_MS, alone: ALONE_MS, answer: ANSWER_MS, retry: RETRY_MS, ...times }
    this.doors = doors.map((door) => ({
      ...door,
      state: 'opening',
      tries: 0,
      // Each server gets a word of its own: one that knew another's could take this id's place there.
      token: createHmac('sha256', secret).update(`${door.id}\n${door.url}\n${id}\n${token}`).digest('hex').slice(0, 32)
    }))
    this.opened = false
    this.stopped = false
    /** Peers being called: which door has the call, and what was said so far. */
    this.calls = new Map()
    /** The door a peer was last heard through. */
    this.ways = new Map()
    this.beat = setInterval(() => this.heartbeat(), this.times.heartbeat)
    this.beat.unref()
    for (const door of this.doors) this.dial(door)
    this.look()
  }

  dial(door) {
    door.state = 'opening'
    const at = new URL('peerjs', door.url)
    at.search = new URLSearchParams({ key: 'peerjs', id: this.id, token: door.token, version: '1.5.5' }).toString()
    const socket = new WebSocket(at, {
      maxPayload: LARGEST_MESSAGE, perMessageDeflate: false, followRedirects: false, handshakeTimeout: this.times.patience,
      // For this computer's own alone (ownDoor).
      headers: door.local && door.password ? { Authorization: `Bearer ${door.password}` } : {}
    })
    door.socket = socket
    door.heardAt = Date.now()
    const patience = setTimeout(() => { if (door.state === 'opening') socket.terminate() }, this.times.patience)
    patience.unref()
    socket.on('pong', () => { door.heardAt = Date.now() })
    socket.on('error', () => {})
    socket.on('message', (data) => {
      door.heardAt = Date.now()
      let said
      try { said = JSON.parse(data) } catch { return }
      this.hear(door, said, patience)
    })
    socket.on('close', () => {
      clearTimeout(patience)
      if (door.socket !== socket || this.stopped) return
      const was = door.state
      door.state = 'closed'
      door.socket = null
      if (was === 'open') this.lost(door)
      const wait = this.times.retry[Math.min(door.tries++, this.times.retry.length - 1)]
      door.again = setTimeout(() => this.dial(door), wait)
      door.again.unref()
      this.look()
    })
  }

  hear(door, said, patience) {
    if (this.stopped || !said || typeof said !== 'object') return
    if (said.type === 'OPEN') {
      clearTimeout(patience)
      door.state = 'open'
      door.tries = 0
      return this.look()
    }
    if (said.type === 'ID-TAKEN') {
      if (door.home) return this.onTaken()
      return door.socket.close()
    }
    if (door.state !== 'open' || !PASSED_ON.has(said.type) || typeof said.src !== 'string' || said.src.length > 128) return
    if (said.type === 'EXPIRE') return this.expired(door, said.src)
    this.found(said.src, door)
    this.onMessage({ type: said.type, src: said.src, dst: this.id, payload: said.payload })
  }

  /** Whoever says something is found. What was kept for the next door is of no more use. */
  found(src, door = this.nearDoor) {
    this.drop(src)
    remember(this.ways, src, door)
  }

  drop(dst) {
    clearTimeout(this.calls.get(dst)?.patience)
    this.calls.delete(dst)
  }

  /** Whether the page can go on, or has to be told that it can't. */
  look() {
    if (this.stopped) return
    const outside = this.doors.filter((door) => !door.local)
    const open = outside.filter((door) => door.state === 'open')
    if (open.length) {
      clearTimeout(this.leaving)
      this.leaving = null
      if (this.opened) return
      const waiting = this.doors.some((door) => door.state === 'opening')
      const homeAsked = this.doors.every((door) => !door.home || door.state !== 'opening')
      // Whether the id is free is only known once the home door has answered.
      if (!waiting || (homeAsked && this.graceOver)) {
        this.opened = true
        return this.onOpen()
      }
      this.grace ??= setTimeout(() => { this.graceOver = true; this.look() }, this.times.grace)
      return
    }
    if (outside.some((door) => door.state === 'opening') && !this.opened) return
    if (!this.opened) return this.onAlone()
    this.leaving ??= setTimeout(() => this.onAlone(), this.times.alone)
  }

  say(door, message) {
    if (door?.near) return this.near(message)
    if (door?.state !== 'open') return false
    door.socket.send(JSON.stringify(message))
    return true
  }

  send(message) {
    const { dst } = message
    const call = this.calls.get(dst)
    if (call) {
      if (call.said.length < MOST_KEPT) call.said.push(message)
      this.say(call.door, message)
      return
    }
    if (message.type === 'OFFER') return this.call(dst, [message], 0)
    // An answer goes back the way the offer came.
    this.say(this.ways.get(dst), message)
  }

  /** The doors in the order in which that peer is looked for. */
  orderFor(dst) {
    if (OWN_ID.test(dst)) return [this.nearDoor, ...this.doors]
    return [...this.doors.filter((door) => door.home), this.nearDoor, ...this.doors.filter((door) => !door.home)]
  }

  /** Calls a peer at the first open door from `from` on, with everything said to it so far. */
  call(dst, said, from) {
    this.drop(dst)
    const order = this.orderFor(dst)
    const [first, ...rest] = said
    for (let at = from; at < order.length; at++) {
      const door = order[at]
      if (door.state !== 'open' || !this.say(door, first)) continue
      for (const message of rest) this.say(door, message)
      const call = { door, at, said }
      remember(this.calls, dst, call)
      remember(this.ways, dst, door)
      // The last one is left to say so itself.
      if (order.some((other, i) => i > at && other.state === 'open')) {
        call.patience = setTimeout(() => this.call(dst, call.said, at + 1), this.times.answer)
        call.patience.unref()
      }
      return
    }
    this.ways.delete(dst)
    this.onMessage({ type: 'EXPIRE', src: dst, dst: this.id })
  }

  expired(door, src) {
    const call = this.calls.get(src)
    // A late word from a door that was left already, or about somebody who answered.
    if (!call || call.door !== door) return
    this.call(src, call.said, call.at + 1)
  }

  /** What was under way through a door that closed goes on through the next. */
  lost(door) {
    for (const [dst, call] of [...this.calls]) if (call.door === door) this.call(dst, call.said, call.at + 1)
    for (const [src, way] of [...this.ways]) if (way === door) this.ways.delete(src)
  }

  heartbeat() {
    const now = Date.now()
    for (const door of this.doors) {
      if (door.state !== 'open') continue
      if (now - door.heardAt > this.times.silent) { door.socket.terminate(); continue }
      this.say(door, { type: 'HEARTBEAT' })
      door.socket.ping()
    }
  }

  stop() {
    this.stopped = true
    clearInterval(this.beat)
    clearTimeout(this.grace)
    clearTimeout(this.leaving)
    for (const dst of [...this.calls.keys()]) this.drop(dst)
    for (const door of this.doors) {
      clearTimeout(door.again)
      // Closed and not cut off, so that the server frees the id at once.
      if (door.socket?.readyState === WebSocket.OPEN) door.socket.close()
      else door.socket?.terminate()
    }
  }
}

module.exports = { Doors, CLOUD }
