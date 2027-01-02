'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { runElectron } = require('./runElectron.cjs')
const { Vault } = require('../src/publishingDesk/vault.cjs')
const { Sender } = require('../src/publishingDesk/sender.cjs')
const { mintMe, swarmSpace, youTube, BY_HAND } = require('../src/publishingDesk/apps.cjs')
const plan = require('../src/publishingDesk/plan.cjs')

const PASS = 'copper lantern river moth'
const KEYS = { id: 'my-api-id-123', secret: 'my-secret-key-456', token: 'Moon Cats' }
const VIDEO = 'aBcDeFgHiJ1'
const OTHER = 'aBcDeFgHiJ2'
const MINUTE = 60_000
const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-desk-')), 'desk.vault')
const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).getTime()

// The vault

test('the vault opens with its passphrase only, and its file tells nothing', async () => {
  const file = tempFile()
  const vault = new Vault(file)
  await assert.rejects(vault.create('too short'), /at least 12/)
  assert.equal(vault.exists, false)
  await vault.create(PASS)
  await assert.rejects(vault.create(PASS), /already/)
  vault.setKey('mintme', KEYS)
  vault.change((posts) => posts.cards.push({ id: 'one', title: 'A secret title', shares: [{ status: 'waiting' }] }))

  const kept = fs.readFileSync(file, 'utf8')
  for (const secret of [KEYS.id, KEYS.secret, KEYS.token, 'secret title', PASS, 'mintme']) assert.ok(!kept.includes(secret), secret)
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)

  const later = new Vault(file)
  assert.equal(later.waiting, true)
  assert.equal(await later.open('not the passphrase'), false)
  assert.equal(later.isOpen, false)
  assert.equal(await later.open(PASS), true)
  assert.deepEqual(later.keys.mintme, KEYS)
  assert.equal(later.posts.cards[0].title, 'A secret title')
  later.lock()
  assert.equal(later.keys, null)
  assert.throws(() => later.change(() => {}), /locked/)
})

test('a changed file does not open, and boxes can not be swapped', async () => {
  const file = tempFile()
  await new Vault(file).create(PASS)
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...kept, posts: kept.keys }))
  assert.equal(await new Vault(file).open(PASS), false)
  const data = Buffer.from(kept.posts.data, 'base64')
  data[0] ^= 1
  fs.writeFileSync(file, JSON.stringify({ ...kept, posts: { ...kept.posts, data: data.toString('base64') } }))
  assert.equal(await new Vault(file).open(PASS), false)
})

test('keys locked to another Windows account are lost, and the posts are not', async () => {
  const file = tempFile()
  const account = (n) => ({ lock: (bytes) => Buffer.from(bytes.map((b) => b ^ n)), unlock: (bytes) => { const out = Buffer.from(bytes.map((b) => b ^ n)); if (out[0] !== 123) throw new Error('not yours'); return out } })
  const vault = new Vault(file, { system: account(7) })
  await vault.create(PASS)
  vault.setKey('mintme', KEYS)
  vault.change((posts) => posts.cards.push({ id: 'one', shares: [] }))
  const same = new Vault(file, { system: account(7) })
  await same.open(PASS)
  assert.deepEqual([same.keys.mintme, same.keysLost], [KEYS, false])
  const elsewhere = new Vault(file, { system: account(9) })
  assert.equal(await elsewhere.open(PASS), true)
  assert.deepEqual([elsewhere.keys, elsewhere.keysLost, elsewhere.posts.cards.length], [{}, true, 1])
})

test('a backup has the posts and no key, and nothing restored goes out by itself', async () => {
  const file = tempFile()
  const vault = new Vault(file)
  await vault.create(PASS)
  vault.setKey('mintme', KEYS)
  vault.change((posts) => posts.cards.push({ id: 'one', shares: [{ id: 'a', status: 'waiting' }, { id: 'b', status: 'sent' }] }))
  const copy = `${file}.swarmdesk`
  vault.backUp(copy)
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(copy, 'utf8'))), ['v', 'backup', 'salt', 'posts'])
  assert.equal(await vault.readBackup(copy, 'something else'), null)
  const saved = await vault.readBackup(copy, PASS)
  assert.deepEqual(plan.restored([], saved)[0].shares.map(({ status }) => status), ['missed', 'sent'])
  assert.deepEqual(plan.restored(vault.posts.cards, saved), [], 'what is here already is left alone')
})

// Cards

test('only YouTube videos are taken, as their plain address', () => {
  for (const link of [`https://www.youtube.com/watch?v=${VIDEO}&list=x&t=4`, `https://youtu.be/${VIDEO}?si=track`, `https://youtube.com/live/${VIDEO}`, `https://m.youtube.com/shorts/${VIDEO}`]) assert.equal(plan.videoIn(link), VIDEO, link)
  for (const link of [`https://youtube.com.evil.example/watch?v=${VIDEO}`, `https://evil.example/?u=https://youtu.be/${VIDEO}`, 'javascript:alert(1)', 'https://www.youtube.com/@someone', `file:///${VIDEO}`, 'https://youtu.be/short', '']) assert.equal(plan.videoIn(link), null, link)
})

test('a list goes out one a day, at the same time on the clock through the year', () => {
  const links = Array.from({ length: 200 }, (_, i) => `https://youtu.be/song${String(i).padStart(7, '0')} Song ${i + 1}`).join('\n')
  const cards = plan.makeCards({ links, shares: [{ app: 'mintme', day: '2027-02-01', time: '18:30', words: '{title} {link}' }] }, { now: at(2027, 1, 1, 10), account: null })
  assert.equal(cards.length, 200)
  assert.deepEqual([cards[0].title, cards[0].shares[0].day, cards[199].shares[0].day], ['Song 1', '2027-02-01', '2027-08-19'])
  assert.equal(new Set(cards.map(({ shares }) => shares[0].day)).size, 200)
  for (const { shares: [share] } of cards) {
    const due = new Date(plan.dueAt(share))
    assert.deepEqual([due.getHours(), due.getMinutes()], [18, 30])
  }
})

test('the form is refused in plain words, and nothing is made', () => {
  const good = { links: `https://youtu.be/${VIDEO}`, shares: [{ app: 'x', day: '2027-02-01', time: '18:30', words: '{link}' }] }
  const refuses = (change, why, account = null) => assert.throws(() => plan.makeCards({ ...good, ...change }, { now: at(2027, 1, 1, 10), account }), why)
  refuses({ links: '' }, /Paste/)
  refuses({ links: 'https://example.com' }, /not a link to a YouTube/)
  refuses({ links: `https://youtu.be/${VIDEO}\nhttps://youtube.com/watch?v=${VIDEO}` }, /twice/)
  refuses({ shares: [] }, /at least one app/)
  refuses({ shares: [{ ...good.shares[0], app: '__proto__' }] }, /each app once/)
  refuses({ shares: [good.shares[0], good.shares[0]] }, /each app once/)
  refuses({ shares: [{ ...good.shares[0], app: 'swarm' }] }, /Sign in/)
  refuses({ shares: [{ ...good.shares[0], day: '2026-12-31' }] }, /passed/)
  refuses({ shares: [{ ...good.shares[0], day: '2027-02-30' }] }, /date/)
  refuses({ shares: [{ ...good.shares[0], app: 'mintme', words: 'a'.repeat(1001) }] }, /MintMe takes 1000/)
})

test('a title can not fill in anything itself', () => {
  assert.equal(plan.fill('{title} | {link}', { title: "$& {link} $'", videoId: VIDEO }), `$& https://www.youtube.com/watch?v=${VIDEO} $' | https://www.youtube.com/watch?v=${VIDEO}`)
})

// Sending

/** A Desk with a clock of its own and an app that answers what it is told to. */
async function desk({ app = 'mintme', links = `https://youtu.be/${VIDEO} A song`, day = '2027-02-01', time = '10:00' } = {}) {
  const file = tempFile()
  const vault = new Vault(file)
  await vault.create(PASS)
  const seen = { now: at(2027, 2, 1, 9), sent: [], looked: 0, told: [], answers: [], found: null, video: { title: 'From YouTube' } }
  vault.change((posts) => posts.cards.push(...plan.makeCards({ links, shares: [{ app, day, time, words: '{title} {link}' }] }, { now: seen.now, account: { id: 'me', name: 'Me' } })))
  const way = {
    send: async (post) => {
      seen.sent.push(post)
      seen.onDisk = JSON.parse(fs.readFileSync(file, 'utf8')).waiting
      const answer = seen.answers.shift() ?? { sent: true, url: 'https://www.mintme.com/p', remoteId: String(seen.sent.length) }
      if (answer instanceof Error) throw answer
      return answer
    },
    find: async () => { seen.looked++; if (seen.found instanceof Error) throw seen.found; return seen.found }
  }
  const make = (box) => new Sender({
    vault: box, apps: { mintme: way, swarm: way }, now: () => seen.now, tell: (what) => seen.told.push(what),
    video: async (id) => { if (seen.video instanceof Error) throw seen.video; seen.asked = id; return seen.video }
  })
  const sender = make(vault)
  const share = (n = 0) => sender.all()[n].share
  return { file, vault, sender, seen, share, make }
}

test('a post goes out once, at its time and not before', async () => {
  const { sender, seen, share } = await desk()
  await sender.tick()
  assert.equal(seen.sent.length, 0)
  seen.now = at(2027, 2, 1, 10)
  await Promise.all([sender.tick(), sender.tick()])
  assert.equal(seen.sent.length, 1)
  assert.equal(seen.sent[0].text, `A song https://www.youtube.com/watch?v=${VIDEO}`)
  assert.equal(share().status, 'sent')
  seen.now += 5 * MINUTE
  await sender.tick()
  assert.equal(seen.sent.length, 1)
})

test('an unclear answer is looked up, never sent again, and then asked about', async () => {
  for (const answer of [{ unclear: 'no answer' }, new Error('boom')]) {
    const { sender, seen, share } = await desk()
    seen.answers = [answer]
    seen.now = at(2027, 2, 1, 10)
    await sender.tick()
    assert.equal(share().status, 'unclear')
    for (let i = 0; i < 60; i++) { seen.now += MINUTE; await sender.tick() }
    assert.deepEqual([seen.sent.length, seen.looked, share().status, share().next, seen.told], [1, 3, 'unclear', null, ['unclear']])
  }
  const { sender, seen, share } = await desk()
  seen.answers = [{ unclear: 'no answer' }]
  seen.found = { url: 'https://www.mintme.com/p', remoteId: '9' }
  seen.now = at(2027, 2, 1, 10)
  await sender.tick()
  seen.now += 2 * MINUTE
  await sender.tick()
  assert.deepEqual([seen.sent.length, share().status, share().remoteId], [1, 'sent', '9'])
})

test('when the app ends while sending, the post is unclear at the next start and is not sent again', async () => {
  const { file, sender, seen, make } = await desk()
  // The answer never comes: the computer went off.
  let onTheWay
  const left = new Promise((resolve) => { onTheWay = resolve })
  sender.apps.mintme.send = () => { onTheWay(); return new Promise(() => {}) }
  seen.now = at(2027, 2, 1, 10)
  void sender.tick()
  await left
  const again = new Vault(file)
  await again.open(PASS)
  assert.equal(again.posts.cards[0].shares[0].status, 'sending', 'it was written down before it left')
  const next = make(again)
  let sends = 0
  next.apps = { mintme: { send: async () => { sends++ }, find: async () => null } }
  next.recover()
  for (let i = 0; i < 60; i++) { seen.now += MINUTE; await next.tick() }
  assert.deepEqual([sends, again.posts.cards[0].shares[0].status], [0, 'unclear'])
})

test('nothing is sent when that can not be written down first', async () => {
  const { vault, sender, seen, share } = await desk()
  const { save } = vault
  vault.save = () => { throw new Error('The disk is full') }
  seen.now = at(2027, 2, 1, 10)
  await sender.tick()
  assert.deepEqual([seen.sent.length, share().status], [0, 'waiting'])
  vault.save = save
  await sender.tick()
  assert.equal(seen.sent.length, 1)
})

test('if the result can not be written down, it is still not sent twice', async () => {
  const { vault, sender, seen, share } = await desk()
  const { save } = vault
  const send = sender.apps.mintme.send
  sender.apps.mintme.send = async (post) => { const given = await send(post); vault.save = () => { throw new Error('The disk is full') }; return given }
  seen.now = at(2027, 2, 1, 10)
  await sender.tick()
  vault.save = save
  for (let i = 0; i < 30; i++) { seen.now += MINUTE; await sender.tick() }
  assert.deepEqual([seen.sent.length, share().status], [1, 'unclear'])
})

test('what certainly did not go out is tried again that day, further and further apart', async () => {
  const { sender, seen, share } = await desk()
  seen.answers = [{ later: 'busy' }, { later: 'busy' }]
  seen.now = at(2027, 2, 1, 10)
  const times = []
  for (let i = 0; i < 40; i++) { const before = seen.sent.length; await sender.tick(); if (seen.sent.length > before) times.push(i); seen.now += MINUTE }
  assert.deepEqual([times, share().status], [[0, 5, 20], 'sent'])
  const refused = await desk()
  refused.seen.answers = [{ refused: 'no' }]
  refused.seen.now = at(2027, 2, 1, 10)
  for (let i = 0; i < 40; i++) { await refused.sender.tick(); refused.seen.now += MINUTE }
  assert.deepEqual([refused.seen.sent.length, refused.share().status, refused.seen.told], [1, 'failed', ['failed']])
})

test('a video that is not out waits, and a missed day asks first', async () => {
  const { sender, seen, share } = await desk()
  seen.video = null
  seen.now = at(2027, 2, 1, 10)
  await sender.tick()
  assert.deepEqual([seen.sent.length, share().status, seen.asked], [0, 'waiting', VIDEO])
  seen.video = { title: 'Out' }
  seen.now = at(2027, 2, 2, 0, 1)
  await sender.tick()
  assert.deepEqual([seen.sent.length, share().status, seen.told], [0, 'missed', ['missed']])
  const midnight = await desk({ time: '23:59' })
  midnight.seen.now = at(2027, 2, 1, 23, 59)
  midnight.sender.video = async () => { midnight.seen.now += MINUTE; return { title: 'x' } }
  await midnight.sender.tick()
  assert.deepEqual([midnight.seen.sent.length, midnight.share().status], [0, 'missed'], 'also when midnight comes while YouTube is asked')
  const late = await desk()
  late.seen.now = at(2027, 2, 1, 23, 50)
  await late.sender.tick()
  assert.equal(late.seen.sent.length, 1, 'later on the same day it still goes out')
})

test('paused or locked, nothing goes out, also when that happens while YouTube is asked', async () => {
  const { vault, sender, seen, share } = await desk()
  seen.now = at(2027, 2, 1, 10)
  vault.change((posts) => { posts.paused = true })
  await sender.tick()
  assert.equal(seen.sent.length, 0)
  vault.change((posts) => { posts.paused = false })
  const { video } = sender
  sender.video = async () => { vault.change((posts) => { posts.paused = true }); return { title: 'x' } }
  await sender.tick()
  assert.deepEqual([seen.sent.length, share().status], [0, 'waiting'])
  vault.change((posts) => { posts.paused = false })
  sender.video = async () => { sender.mark(share().id, { day: '2027-03-01' }); return { title: 'x' } }
  await sender.tick()
  assert.equal(seen.sent.length, 0, 'moved meanwhile')
  sender.mark(share().id, { day: '2027-02-01' })
  sender.video = async () => { vault.lock(); return { title: 'x' } }
  await sender.tick()
  sender.video = video
  await sender.tick()
  assert.equal(seen.sent.length, 0)
})

test('several at once go out a minute apart', async () => {
  const { vault, sender, seen } = await desk({ links: `https://youtu.be/${VIDEO} One\nhttps://youtu.be/${OTHER} Two` })
  vault.change((posts) => { for (const { shares } of posts.cards) shares[0].day = '2027-02-01' })
  seen.now = at(2027, 2, 1, 10)
  await sender.tick()
  seen.now += 20_000
  await sender.tick()
  assert.equal(seen.sent.length, 1)
  seen.now += 40_000
  await sender.tick()
  assert.equal(seen.sent.length, 2)
})

test('apps without a safe way in only remind, with the words ready', async () => {
  const { sender, seen, share } = await desk({ app: 'x', links: `https://youtu.be/${VIDEO}` })
  seen.now = at(2027, 2, 1, 10)
  await sender.tick()
  assert.deepEqual([seen.sent.length, share().status, share().text, seen.told], [0, 'yours', `From YouTube https://www.youtube.com/watch?v=${VIDEO}`, ['yours']])
  assert.equal(new URL(BY_HAND.x({ text: 'a&b #c' })).searchParams.get('text'), 'a&b #c')
})

// The ways out

const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

test("MintMe's key goes to MintMe's posts and nowhere else", async () => {
  const asked = []
  let next
  const way = mintMe({ key: () => KEYS, fetch: async (url, options) => { asked.push({ url, ...options }); if (next instanceof Error) throw next; return next } })
  next = reply(201, { id: 42, url: 'https://www.mintme.com/token/Moon-Cats/posts/x' })
  assert.deepEqual(await way.send({ title: 'A song', text: 'words', share: { token: 'Moon Cats' } }), { sent: true, url: 'https://www.mintme.com/token/Moon-Cats/posts/x', remoteId: '42' })
  const before = asked.length
  const other = { title: 'A song', text: 'words', share: { token: 'Sun Dogs', started: 0 } }
  assert.match((await way.send(other)).refused, /planned for Sun Dogs/)
  await assert.rejects(way.find(other))
  assert.equal(asked.length, before, 'what was planned for one token never goes to another')
  next = reply(200, [])
  assert.equal(await way.check(KEYS), null)
  for (const { url, redirect, credentials, headers } of asked) {
    assert.equal(url.split('?')[0], 'https://www.mintme.com/dev/api/v2/auth/user/tokens/Moon%20Cats/posts')
    assert.deepEqual([redirect, credentials, headers['X-API-KEY']], ['error', 'omit', KEYS.secret])
  }
  assert.deepEqual(JSON.parse(asked[0].body), { title: 'A song', content: 'words' }, 'no rewards, which would cost tokens')
  await way.check({ ...KEYS, token: '../../wallet/withdraw?' })
  assert.ok(asked.at(-1).url.startsWith('https://www.mintme.com/dev/api/v2/auth/user/tokens/..%2F..%2Fwallet%2Fwithdraw%3F/posts'))
})

test("each of MintMe's answers means the right thing", async () => {
  let next
  const way = mintMe({ key: () => KEYS, fetch: async () => { if (next instanceof Error) throw next; return next } })
  const kind = async (answer) => { next = answer; return Object.keys(await way.send({ title: 'A', text: 'b', share: { token: 'Moon Cats' } }))[0] }
  for (const status of [400, 401, 403, 404]) assert.equal(await kind(reply(status, { message: 'no' })), 'refused', status)
  assert.equal(await kind(reply(429, '')), 'later')
  for (const status of [200, 302, 500, 502, 503, 504]) assert.equal(await kind(reply(status, 'x')), 'unclear', status)
  assert.equal(await kind(new Error('net::ERR_INTERNET_DISCONNECTED')), 'later')
  for (const why of ['net::ERR_CONNECTION_RESET', 'net::ERR_TIMED_OUT', 'net::ERR_FAILED', 'aborted']) assert.equal(await kind(new Error(why)), 'unclear', why)

  const share = { token: 'Moon Cats', started: Date.parse('2027-02-01T10:00:00Z') }
  const post = { id: 7, title: 'A', content: 'b\r\n c', createdAt: '2027-02-01T10:00:02Z', url: 'https://evil.example/' }
  next = reply(200, [post])
  assert.deepEqual(await way.find({ title: 'A', text: 'b\nc', share }), { url: null, remoteId: '7' })
  next = reply(200, [post])
  assert.equal(await way.find({ title: 'A', text: 'b\nc', share, taken: new Set(['7']) }), null)
  next = reply(200, [{ ...post, createdAt: '2027-01-31T10:00:00Z' }])
  assert.equal(await way.find({ title: 'A', text: 'b\nc', share }), null, 'one from the day before is another post')
  next = reply(500, '')
  await assert.rejects(way.find({ title: 'A', text: 'b', share }))
})

test('YouTube says whether a video is out', async () => {
  let next
  const video = youTube({ fetch: async () => next })
  next = reply(200, { title: 'A  song', author_name: 'Me' })
  assert.deepEqual(await video(VIDEO), { title: 'A song', channel: 'Me' })
  for (const status of [400, 401, 403, 404]) { next = reply(status, ''); assert.equal(await video(VIDEO), null) }
  next = reply(500, '')
  await assert.rejects(video(VIDEO))
})

test('Swarm Space that is not open posts nothing and is asked again', async () => {
  const way = swarmSpace({ page: () => null })
  assert.equal(await way.who(), null)
  assert.deepEqual(await way.send({ text: 'x', share: { id: 'a', account: { id: 'me' } } }), { later: 'Swarm Space was not open.' })
  await assert.rejects(way.find({ share: { id: 'a' } }))
})

test('the Desk in the real app: its window never gets a key, and has no way out', async () => {
  const seen = await runElectron(path.join(__dirname, 'publishingDesk/main.cjs'))
  assert.deepEqual(seen, {
    offered: { open: 'https://swarm.localhost/?open=publishing-desk', privately: null },
    states: ['new', 'open', 'locked', 'locked', 'open'],
    wrongPass: 'That is not the passphrase.',
    window: { node: 'undefined', network: 'blocked', keyInWindow: false, protected: true },
    noKeyYet: 'Add your MintMe key first.',
    twice: true,
    sent: ['mintme', 'swarm'],
    swarmGot: { what: 'post', text: `A song\n\nhttps://www.youtube.com/watch?v=${VIDEO}`, account: 'me' },
    keyInPage: false,
    redirect: { refused: true, reached: 0 }
  })
})
