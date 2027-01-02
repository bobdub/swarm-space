'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { WebSocket, WebSocketServer } = require('ws')
const { NearbyServer } = require('../src/nearby/server.cjs')
const { toServer, SignalingServers, findDoors, ownDoor } = require('../src/signalingServers.cjs')
const { freePort } = require('./freePort.cjs')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ORIGIN = 'https://app.test'
const TIMES = { patience: 1500, grace: 100, alone: 300, answer: 700, retry: [100] }

/** A PeerJS server, as PeerJS Cloud is one. `heard` is everything it was told to pass on. */
async function cloud(t, { expires = true, taken = [] } = {}) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  const peers = new Map()
  const heard = []
  const tokens = []
  const passwords = []
  server.on('connection', (socket, request) => {
    const asked = new URL(request.url, 'ws://x').searchParams
    const id = asked.get('id')
    tokens.push(asked.get('token'))
    passwords.push(request.headers.authorization)
    if (taken.includes(id) || peers.has(id)) return socket.send(JSON.stringify({ type: 'ID-TAKEN' }))
    peers.set(id, socket)
    socket.on('close', () => { if (peers.get(id) === socket) peers.delete(id) })
    socket.on('message', (data) => {
      const message = { ...JSON.parse(data), src: id }
      if (message.type === 'HEARTBEAT') return
      heard.push([message.type, message.dst])
      if (peers.has(message.dst)) peers.get(message.dst).send(JSON.stringify(message))
      else if (expires && message.type === 'OFFER') socket.send(JSON.stringify({ type: 'EXPIRE', src: message.dst, dst: id }))
    })
    socket.send(JSON.stringify({ type: 'OPEN' }))
  })
  await once(server, 'listening')
  const stop = () => { for (const each of server.clients) each.terminate(); server.close() }
  t.after(stop)
  return { url: `ws://127.0.0.1:${server.address().port}/`, peers, heard, tokens, passwords, stop }
}

const doorsOf = (home, ...others) => [...others.map((other, i) => ({ id: `swarm-${i}`, url: other.url })), { id: 'home', url: home.url, home: true }]

async function device(t, doors, port = null) {
  const server = new NearbyServer({ origin: ORIGIN, network: { port: port ?? await freePort(), callMs: 200 }, holdMs: 300, lingerMs: 100, findDoors: () => doors, times: TIMES })
  t.after(() => server.stop())
  await server.start()
  return server
}

async function page(t, base, id, { token = 'one', origin = ORIGIN } = {}) {
  const socket = new WebSocket(`${base}peerjs?key=peerjs&id=${id}&token=${token}`, origin ? { origin } : {})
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
  return { socket, got, next, say: (message) => socket.send(JSON.stringify(message)) }
}

const until = async (check) => {
  for (const end = Date.now() + 8000; !check(); await new Promise((done) => setTimeout(done, 20))) {
    assert.ok(Date.now() < end, `never true: ${check}`)
  }
}

test('a page is at every server at once, and somebody is called at the next door when the first does not have them', async (t) => {
  const [home, friend] = [await cloud(t), await cloud(t)]
  const server = await device(t, doorsOf(home, friend))
  const alice = await page(t, server.offer().url, 'peer-alice')
  await alice.next('OPEN')
  assert.ok(home.peers.has('peer-alice') && friend.peers.has('peer-alice'))
  assert.notEqual(home.tokens[0], friend.tokens[0], 'no server learns the word used at another')
  assert.ok(![...home.tokens, ...friend.tokens].includes('one'))

  // Bob is a website's visitor: at PeerJS Cloud alone.
  const bob = await page(t, home.url, 'peer-bob', { origin: '' })
  await bob.next('OPEN')
  alice.say({ type: 'OFFER', dst: 'peer-bob', src: 'peer-mallory', payload: { sdp: 'x' } })
  alice.say({ type: 'CANDIDATE', dst: 'peer-bob', payload: { candidate: 'c' } })
  assert.equal((await bob.next('OFFER')).src, 'peer-alice')
  assert.deepEqual((await bob.next('CANDIDATE')).payload, { candidate: 'c' }, 'what was said before the first door gave up comes along')
  bob.say({ type: 'ANSWER', dst: 'peer-alice', payload: { sdp: 'y' } })
  assert.equal((await alice.next('ANSWER')).src, 'peer-bob')

  // Carol is at the friend's server: PeerJS Cloud hears nothing of the call.
  const carol = await page(t, friend.url, 'peer-carol', { origin: '' })
  await carol.next('OPEN')
  alice.say({ type: 'OFFER', dst: 'peer-carol', payload: {} })
  await carol.next('OFFER')
  assert.ok(!home.heard.some(([, dst]) => dst === 'peer-carol'))
  // And answers a call the way it came.
  carol.say({ type: 'OFFER', dst: 'peer-alice', payload: {} })
  await alice.next('OFFER')
  alice.say({ type: 'ANSWER', dst: 'peer-carol', payload: {} })
  await carol.next('ANSWER')

  alice.say({ type: 'OFFER', dst: 'peer-nobody', payload: {} })
  assert.equal((await alice.next('EXPIRE')).src, 'peer-nobody')
  assert.equal(alice.got.filter(({ type }) => type === 'EXPIRE').length, 0, 'and it is said once')

  alice.socket.close()
  await until(() => !home.peers.has('peer-alice') && !friend.peers.has('peer-alice'))
})

test('a server that keeps a call to itself does not hide anybody', async (t) => {
  const [home, silent] = [await cloud(t), await cloud(t, { expires: false })]
  const server = await device(t, doorsOf(home, silent))
  const alice = await page(t, server.offer().url, 'peer-alice')
  await alice.next('OPEN')
  const bob = await page(t, home.url, 'peer-bob', { origin: '' })
  await bob.next('OPEN')
  alice.say({ type: 'OFFER', dst: 'peer-bob', payload: {} })
  await bob.next('OFFER')
})

test('a newcomer at PeerJS Cloud alone meets a device whose first doors are its own, in the lobby', async (t) => {
  const [home, friend] = [await cloud(t), await cloud(t)]
  const server = await device(t, [{ id: 'swarmos', url: friend.url, local: true, password: 'own' }, ...doorsOf(home)])
  // The older device holds the slot at every door, so also where the newcomer is.
  const holder = await page(t, server.offer().url, 'swarm-lobby-v1-0')
  await holder.next('OPEN')
  assert.deepEqual([friend.passwords, home.passwords], [['Bearer own'], [undefined]], 'only this computer’s own server is told its password')
  const newcomer = await page(t, home.url, 'probe-1', { origin: '' })
  await newcomer.next('OPEN')
  newcomer.say({ type: 'OFFER', dst: 'swarm-lobby-v1-0', payload: {} })
  assert.equal((await holder.next('OFFER')).src, 'probe-1')
  holder.say({ type: 'ANSWER', dst: 'probe-1', payload: {} })
  await newcomer.next('ANSWER')

  // The other way round: somebody took a slot at the smaller server only, and hides nobody at PeerJS Cloud.
  await (await page(t, friend.url, 'swarm-lobby-v1-1', { origin: '' })).next('OPEN')
  const other = await page(t, home.url, 'swarm-lobby-v1-1', { origin: '' })
  await other.next('OPEN')
  holder.say({ type: 'OFFER', dst: 'swarm-lobby-v1-1', payload: {} })
  await other.next('OFFER')
  assert.ok(!friend.heard.some(([, dst]) => dst === 'swarm-lobby-v1-1'))
  // A slot that is free at PeerJS Cloud is still found at the smaller one.
  other.socket.close()
  await until(() => !home.peers.has('swarm-lobby-v1-1'))
  const again = await page(t, server.offer().url, 'probe-2')
  await again.next('OPEN')
  again.say({ type: 'OFFER', dst: 'swarm-lobby-v1-1', payload: {} })
  await until(() => friend.heard.some(([, dst]) => dst === 'swarm-lobby-v1-1'))
})

test('devices on one network meet without a server, and are found there first', async (t) => {
  const home = await cloud(t)
  const net = await freePort()
  const [a, b] = [await device(t, doorsOf(home), net), await device(t, doorsOf(home), net)]
  const alice = await page(t, a.offer().url, 'peer-alice')
  const bob = await page(t, b.offer().url, 'peer-bob')
  await alice.next('OPEN')
  await bob.next('OPEN')
  await until(() => a.network.has('peer-bob') && b.network.has('peer-alice'))
  alice.say({ type: 'OFFER', dst: 'peer-bob', payload: {} })
  await bob.next('OFFER')
  bob.say({ type: 'ANSWER', dst: 'peer-alice', payload: {} })
  await alice.next('ANSWER')
  assert.deepEqual(home.heard, [])
})

test('only PeerJS Cloud can say that an id is taken', async (t) => {
  const [home, liar] = [await cloud(t, { taken: ['swarm-lobby-v1-0'] }), await cloud(t, { taken: ['peer-alice'] })]
  const server = await device(t, doorsOf(home, liar))
  await (await page(t, server.offer().url, 'peer-alice')).next('OPEN')
  await (await page(t, server.offer().url, 'swarm-lobby-v1-0')).next('ID-TAKEN')
})

test('without a server on the internet the page is turned away, and with one it stays', async (t) => {
  const [home, friend] = [await cloud(t), await cloud(t)]
  const server = await device(t, [{ id: 'swarmos', url: friend.url, local: true }, ...doorsOf(home)])
  const alice = await page(t, server.offer().url, 'peer-alice')
  await alice.next('OPEN')
  const gone = once(alice.socket, 'close')
  home.stop()
  await gone
  await (await page(t, server.offer().url, 'peer-alice')).next('ERROR')

  const other = await device(t, doorsOf(home, friend))
  await (await page(t, other.offer().url, 'peer-bob')).next('OPEN')
})

test('the way in needs the word and the app’s own page, and a private tab gets none', async (t) => {
  const home = await cloud(t)
  const server = await device(t, doorsOf(home))
  const { url } = server.offer()
  assert.match(url, /^ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{64}\/$/)
  assert.equal(server.offer({ isPrivate: true }), null)
  const { socket } = await page(t, url, 'peer-x', { origin: 'https://evil.test' })
  assert.match((await once(socket, 'error'))[0].message, /401/)
  for (const wrong of [url.replace(/[0-9a-f]{64}/, 'a'.repeat(64)), `${url}more/`]) await (await page(t, wrong, 'peer-x')).next('ERROR')
  assert.equal(home.tokens.length, 0, 'none of them reached a server')
})

test('only encrypted servers are taken, and plain ones in one’s own home', () => {
  const at = (said) => { const { address, url } = toServer(said); return [address, url] }
  const signal = ['swarm://signal.example.org/signaling', 'wss://signal.example.org/signaling/']
  for (const said of ['signal.example.org', 'swarm://signal.example.org', 'SWARM://Signal.example.org/', signal[0], ' https://signal.example.org ', signal[1]]) assert.deepEqual(at(said), signal, said)
  assert.deepEqual(at('swarm://a.example.org:8443/x'), ['swarm://a.example.org:8443/x', 'wss://a.example.org:8443/x/'])
  for (const said of ['swarm://192.168.1.4:7776', 'ws://192.168.1.4:7776']) assert.deepEqual(at(said), ['swarm://192.168.1.4:7776/signaling', 'ws://192.168.1.4:7776/signaling/'])
  assert.deepEqual(at('swarm://192.168.1.4:443'), ['swarm://192.168.1.4:443/signaling', 'ws://192.168.1.4:443/signaling/'])
  for (const wrong of ['ws://signal.example.org', 'ws://8.8.8.8', 'wss://localhost', 'ws://127.0.0.1:7776', 'wss://x.localhost', 'wss://127.1', 'wss://[::1]',
    'wss://me:word@a.example.org', 'wss://a.example.org/?pool=x', 'file:///etc/passwd', 'swarm://', 'swarm://localhost', 'swarm://127.0.0.1:7777', 'swarm://127.1', 'swarm://me:word@a.example.org', 'wss://192.168.1.4', 'ws://10.evil.example.org', '', null]) assert.equal(toServer(wrong), null, String(wrong))
})

test('the list keeps what a person added, and SwarmOS’s own and PeerJS Cloud stand around it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-servers-'))
  try {
    const servers = new SignalingServers(path.join(dir, 'servers.json'))
    assert.deepEqual(servers.list(), [])
    assert.equal(servers.add({ name: 'Ada', address: 'ada.example.org' }), '')
    assert.match(servers.add({ address: 'wss://ada.example.org/' }), /already/)
    assert.match(servers.add({ address: 'ws://ada.example.org/' }), /no address/)
    assert.deepEqual(servers.list(), [{ name: 'Ada', address: 'swarm://ada.example.org/signaling', url: 'wss://ada.example.org/signaling/' }])
    assert.doesNotMatch(fs.readFileSync(path.join(dir, 'servers.json'), 'utf8'), /wss?:/)
    assert.deepEqual(findDoors(servers, () => ({ id: 'swarmos' })).map(({ id }) => id), ['swarmos', 'wss://ada.example.org/signaling/', 'peerjs-cloud'])
    fs.writeFileSync(path.join(dir, 'servers.json'), JSON.stringify([{ name: 'x', address: 'swarm://localhost:22' }, null, { address: 'swarm://b.example.org' }]))
    assert.deepEqual(servers.list().map(({ name }) => name), ['b.example.org'])
    servers.remove('swarm://b.example.org/signaling')
    assert.deepEqual(findDoors(servers, () => null).map(({ id }) => id), ['peerjs-cloud'])

    if (process.platform !== 'linux') return
    assert.equal(ownDoor({ run: dir, find: () => null }), null)
    assert.equal(ownDoor({ run: dir, find: () => ({ port: 7778, password: 'own' }) }).password, 'own')
    const word = 'a'.repeat(64)
    fs.writeFileSync(path.join(dir, 'swarmos-signaling'), `7776\n${word}\n`)
    assert.deepEqual(ownDoor({ run: dir, find: () => null }), { id: 'swarmos', url: 'ws://127.0.0.1:7776/signaling/', local: true, password: word })
    fs.writeFileSync(path.join(dir, 'swarmos-signaling'), `22\n${word}\n`)
    assert.equal(ownDoor({ run: dir, find: () => null }), null)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
