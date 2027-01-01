'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { WebSocket } = require('ws')
const { NearbyServer } = require('../src/nearby/server.cjs')
const { NearbyNetwork, isOnOwnNetwork } = require('../src/nearby/network.cjs')
const { freePort } = require('./freePort.cjs')

const ORIGIN = 'https://app.test'

/** A device with its own server, on a port of the test's own so that real apps nearby stay out of it. */
async function device(t, port) {
  const server = new NearbyServer({ origin: ORIGIN, network: { port, callMs: 200 }, holdMs: 1500, lingerMs: 100 })
  t.after(() => server.stop())
  return { server, port: await server.start() }
}

/** A page's socket, as PeerJS opens it. `next(type)` waits for a message of that kind. */
async function page(t, port, id, { token = 'one', origin = ORIGIN } = {}) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/peerjs?key=peerjs&id=${id}&token=${token}`, origin ? { origin } : {})
  t.after(() => socket.terminate())
  const got = []
  socket.on('message', (data) => { got.push(JSON.parse(data)); socket.emit('got') })
  const next = async (type) => {
    for (;;) {
      const at = got.findIndex((each) => each.type === type)
      if (at >= 0) return got.splice(at, 1)[0]
      await once(socket, 'got', { signal: AbortSignal.timeout(8000) })
    }
  }
  return { socket, next, say: (message) => socket.send(JSON.stringify(message)) }
}

const until = async (check) => {
  for (const end = Date.now() + 8000; !check(); await new Promise((done) => setTimeout(done, 20))) {
    assert.ok(Date.now() < end, `never true: ${check}`)
  }
}

test('pages on two devices find each other and swap messages', async (t) => {
  const net = await freePort()
  const [a, b] = [await device(t, net), await device(t, net)]
  const alice = await page(t, a.port, 'peer-alice')
  await alice.next('OPEN')
  // Bob is not there yet: the offer waits for him.
  const bob = await page(t, b.port, 'peer-bob')
  await bob.next('OPEN')
  alice.say({ type: 'OFFER', dst: 'peer-bob', src: 'peer-mallory', payload: { sdp: 'x' } })
  assert.deepEqual(await bob.next('OFFER'), { type: 'OFFER', src: 'peer-alice', dst: 'peer-bob', payload: { sdp: 'x' } })
  bob.say({ type: 'ANSWER', dst: 'peer-alice', payload: { sdp: 'y' } })
  assert.equal((await alice.next('ANSWER')).src, 'peer-bob')

  alice.say({ type: 'OFFER', dst: 'peer-nobody', payload: {} })
  assert.deepEqual(await alice.next('EXPIRE'), { type: 'EXPIRE', src: 'peer-nobody', dst: 'peer-alice' })
})

test('a page that is let in while two devices greet each other is known to both', async (t) => {
  const port = await freePort()
  const ids = []
  const [a, b] = [ids, ['peer-bob']].map((own) => new NearbyNetwork({ ids: () => [...own], onMessage() {}, onTaken() {}, port, callMs: 200 }))
  t.after(() => { a.stop(); b.stop() })
  const join = a.join.bind(a)
  a.join = (socket) => {
    const send = socket.send.bind(socket)
    socket.send = (text) => {
      send(text)
      // Alice comes right after the greeting, before the other's has arrived.
      if (ids.length) return
      ids.push('peer-alice')
      a.tellIds()
    }
    join(socket)
  }
  a.start()
  b.start()
  await until(() => a.has('peer-bob') && b.has('peer-alice'))
})

test('an id belongs to one page on the whole network', async (t) => {
  const net = await freePort()
  const [a, b] = [await device(t, net), await device(t, net)]
  // Both take the lobby before they know of each other: one has to give it up.
  const both = [await page(t, a.port, 'swarm-lobby-v1-0'), await page(t, b.port, 'swarm-lobby-v1-0')]
  await until(() => both.filter(({ socket }) => socket.readyState === WebSocket.CLOSED).length === 1)
  const [loser] = [a, b].filter(({ server }) => server.pages.size === 0)
  // Keeps the losing device on the network, so it knows the id is held.
  await (await page(t, loser.port, 'peer-other')).next('OPEN')
  await until(() => loser.server.network.has('swarm-lobby-v1-0'))
  await (await page(t, loser.port, 'swarm-lobby-v1-0')).next('ID-TAKEN')

  // On one device: another page is refused, the same page coming back is not.
  await (await page(t, loser.port, 'peer-other', { token: 'two' })).next('ID-TAKEN')
  await (await page(t, loser.port, 'peer-other')).next('OPEN')
})

test('other websites are refused, and the network is used only while a page needs it', async (t) => {
  const { server, port } = await device(t, await freePort())
  assert.equal(server.network.running, false)
  for (const origin of ['https://evil.test', '']) {
    const { socket } = await page(t, port, 'peer-x', { origin })
    const [error] = await once(socket, 'error')
    assert.match(error.message, /401/)
  }
  assert.equal(server.network.running, false)

  const own = await page(t, port, 'peer-own')
  await own.next('OPEN')
  await until(() => server.network.server?.address())
  const outside = new WebSocket(`ws://127.0.0.1:${server.network.server.address().port}/`, { origin: 'https://evil.test' })
  assert.match((await once(outside, 'error'))[0].message, /401/)

  own.socket.close()
  await until(() => !server.network.running)
})

test('only devices on the same network are answered', () => {
  const own = { wifi: [{ family: 'IPv4', address: '192.168.1.7', netmask: '255.255.255.0' }], lo: [{ family: 'IPv4', address: '127.0.0.1', netmask: '255.0.0.0' }] }
  for (const address of ['192.168.1.5', '::ffff:192.168.1.250', '127.0.0.1']) assert.equal(isOnOwnNetwork(address, own), true, address)
  for (const address of ['192.168.2.5', '8.8.8.8', '::1', '2001:db8::1', '']) assert.equal(isOnOwnNetwork(address, own), false, address)
})
