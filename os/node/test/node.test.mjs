// The node as SwarmOS starts it, beside a second engine it links to. Nothing here has a browser. What is waited for is waited
// for until it is there: a slow computer fails nothing.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const built = (name) => path.join(here, '../dist-test', `${name}.mjs`)
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-node-'))
const children = []
let env

const until = async (look) => {
  for (;;) {
    const found = await look()
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}
const start = (program, args, options) => {
  const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'inherit'], ...options })
  children.push(child)
  child.over = new Promise((resolve) => child.once('exit', resolve))
  return child
}
/** The world of one person: their home and their runtime folder. */
function person(name) {
  const home = path.join(top, name), run = path.join(home, 'run')
  fs.mkdirSync(run, { recursive: true, mode: 0o700 })
  // SwarmOS's notices, which would otherwise come up on the screen of whoever runs this.
  const bin = path.join(home, 'bin')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'dunstify'), '#!/bin/sh\necho "$*" >> "$HOME/notices"\n', { mode: 0o755 })
  return { home, run, env: { ...env, PATH: `${bin}:${env.PATH}`, HOME: home, XDG_RUNTIME_DIR: run, XDG_DATA_HOME: '', XDG_CONFIG_HOME: '' } }
}
/** As SwarmOS's set-up leaves it (os/files/usr/lib/swarmos/node). */
const leaveAccount = ({ run }, name) => fs.writeFileSync(path.join(run, 'swarmos-node-account'), `${name}\nzyx87654\n`, { mode: 0o600 })

/** The program of SwarmOS. */
function node(who, ...words) {
  const child = start(process.execPath, ['--no-warnings', built('main'), ...words], { env: who.env })
  const ask = (...words) => {
    const { stdout, status } = spawnSync(process.execPath, ['--no-warnings', built('main'), 'ask', ...words], { env: who.env, encoding: 'utf8' })
    return status === 0 ? JSON.parse(stdout) : null
  }
  return { ask, child, stop: async () => { child.kill('SIGTERM'); assert.equal(await child.over, 0) } }
}
/** The same engine, which the test can tell what to do. */
const peer = (who) => talk(who, 'peer')
/** A page of the browser that is a window on `who`'s node. */
const page = (who) => talk(who, 'window')
function talk(who, program) {
  const child = start(process.execPath, ['--no-warnings', built(program)], { env: who.env })
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const say = async (word, more) => {
    child.stdin.write(`${JSON.stringify({ do: word, ...more })}\n`)
    return JSON.parse((await lines.next()).value)
  }
  return { say, stop: async () => { await say('stop'); await child.over }, close: async () => { child.stdin.end(); await child.over } }
}

before(async () => {
  // Signaling on this computer, in the place of the one on the internet: SwarmOS's own (personal-server-run).
  const port = await new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
  })
  env = { ...process.env, SWARM_TEST_SIGNALING: JSON.stringify([{ host: '127.0.0.1', port, secure: false, path: '/signaling' }]) }
  const server = person('signaling')
  fs.mkdirSync(path.join(server.home, '.config'))
  start('python3', [path.join(here, '../../files/usr/lib/swarmos/personal-server-run'), '--signal-only', String(port), 'public'], { env: server.env })
  await until(() => fetch(`http://127.0.0.1:${port}/signaling/peerjs/id`).then((res) => res.ok, () => false))
})
after(() => {
  for (const child of children) child.kill('SIGKILL')
  fs.rmSync(top, { recursive: true, force: true })
})

test('SwarmOS is on SWARM with no browser, as the same person after every start, and gives files only when told to', async () => {
  const ada = person('ada'), bob = person('bob')

  // Ada's computer has a file already, from before this start.
  let adas = peer(ada)
  assert.equal(await adas.say('keep', { id: 'film', n: 3 }), 3)
  assert.equal((await adas.say('status')).account, null)
  await adas.stop()

  let swarmos = node(ada)
  const first = await until(() => swarmos.ask('status'))
  assert.equal(first.account, null)
  assert.equal(first.peers, 0)
  assert.equal(first.phase, 'off') // nobody is on SWARM without an account

  // The set-up leaves an account.
  leaveAccount(ada, 'ada_1')
  assert.deepEqual(swarmos.ask('account'), {})
  const made = await until(() => { const s = swarmos.ask('status'); return s?.account && s.phase === 'online' && s })
  assert.equal(made.account.name, 'ada_1')
  await until(() => !fs.existsSync(path.join(ada.run, 'swarmos-node-account')))
  assert.equal(fs.readFileSync(path.join(ada.home, '.config/swarmos-node-account'), 'utf8'), 'ada_1\n')
  // As after a cut of the power at that moment: only what had reached the file itself.
  const cut = person('cut'), its = path.join(cut.home, '.local/share/swarmos-node')
  fs.mkdirSync(its, { recursive: true })
  fs.copyFileSync(path.join(ada.home, '.local/share/swarmos-node/swarm.db'), path.join(its, 'swarm.db'))
  const saved = peer(cut)
  assert.deepEqual((await saved.say('status')).account, made.account)
  await saved.stop()
  const word = Buffer.from('zyx87654')
  const data = path.join(ada.home, '.local/share/swarmos-node')
  for (const file of fs.readdirSync(data)) assert.ok(!fs.readFileSync(path.join(data, file)).includes(word), `the password is in ${file}`)
  assert.equal(fs.statSync(path.join(ada.run, 'swarm-node.sock')).mode & 0o077, 0)

  // The same person after the next start.
  await swarmos.stop()
  swarmos = node(ada)
  const again = await until(() => { const s = swarmos.ask('status'); return s?.phase === 'online' && s })
  assert.deepEqual(again.account, made.account)
  assert.equal(again.peer, made.peer)

  // A second one on the same storage would be the same person twice.
  const twice = start(process.execPath, ['--no-warnings', built('main')], { env: ada.env, stdio: 'ignore' })
  assert.equal(await twice.over, 1)
  assert.ok(swarmos.ask('status'))

  // Bob links to it, and each knows who the other is.
  leaveAccount(bob, 'bob_1')
  const bobs = peer(bob)
  await until(async () => (await bobs.say('status')).phase === 'online')
  await bobs.say('link', { to: again.peer })
  const [link] = await until(async () => { const links = await bobs.say('links'); return links[0]?.user && links })
  assert.deepEqual(link, { id: again.peer, user: made.account.id })
  assert.equal(swarmos.ask('status').peers, 1)

  // Nothing leaves until the person chose it.
  assert.equal(again.sharing.on, false)
  assert.equal(await bobs.say('take', { id: 'film', to: again.peer }), 0)
  assert.equal(swarmos.ask('sharing', '{"speed":-1}'), null)
  assert.deepEqual({ ...swarmos.ask('sharing', '{"on":true,"speed":0}') }, { on: true, speed: 0, data: 50, out: true, node: true })
  await until(async () => await bobs.say('take', { id: 'film', to: again.peer }) === 3)

  // A private message arrives with no browser, and SwarmOS says who wrote, but not what.
  const notices = () => (fs.existsSync(`${ada.home}/notices`) ? fs.readFileSync(`${ada.home}/notices`, 'utf8').trim().split('\n') : [])
  const arrived = async (n) => { const all = await bobs.say('written'); return all.length === n && all.every((status) => status === 'delivered' || status === 'read') }
  assert.equal(await bobs.say('write', { to: again.peer, text: 'the key is under the mat' }), true)
  await until(() => arrived(1))
  await until(() => notices().length === 1)
  assert.match(notices()[0], /bob_1 wrote to you/)
  assert.doesNotMatch(notices()[0], /mat/)
  // SwarmOS's own window shows it, and answers.
  const bobsId = (await bobs.say('status')).account.id
  const asked = (word, more) => swarmos.ask(word, JSON.stringify({ who: bobsId, me: made.account.id, ...more }))
  const bobNow = () => swarmos.ask('chats').people.find(({ id }) => id === bobsId)
  assert.deepEqual({ ...bobNow(), at: 0 }, { id: bobsId, name: 'bob_1', here: true, unread: 1, at: 0 })
  assert.deepEqual(asked('chat').lines.map(({ mine, text }) => ({ mine, text })), [{ mine: false, text: 'the key is under the mat' }])
  const { turn } = swarmos.ask('status')
  asked('seen')
  assert.equal(bobNow().unread, 0)
  assert.notEqual(swarmos.ask('status').turn, turn)
  await until(async () => (await bobs.say('written'))[0] === 'read')
  assert.deepEqual(asked('write', { text: 'thank you' }), {})
  await until(() => asked('chat').lines.at(-1).status === 'delivered')
  assert.deepEqual(await bobs.say('read'), ['the key is under the mat', 'thank you'])
  assert.equal(asked('write', { who: 'nobody', text: 'x' }), null)
  // Typed while somebody else was signed in.
  assert.equal(asked('write', { me: 'else', text: 'x' }), null)
  assert.equal(asked('write', { text: '🐦'.repeat(15_001) }), null)
  assert.equal(asked('chat').lines.length, 2)
  // A page that is on the mesh takes them itself. Once it has gone, they arrive here again.
  const window = page(ada)
  await window.say('look')
  await until(() => swarmos.ask('status').attended)
  assert.equal(swarmos.ask('chats'), null)
  await window.close()
  await until(() => !swarmos.ask('status').attended)
  await bobs.say('write', { to: again.peer, text: 'and the cat is fed' })
  await until(() => arrived(3))
  await until(() => notices().length === 2)
  // With the talk in front of the person no notice says it too.
  asked('looking')
  await bobs.say('write', { to: again.peer, text: 'and the door is shut' })
  await until(() => asked('chat').lines.length === 4)
  assert.equal(notices().length, 2)
  // A reaction is no message: it is not counted, and the talk is no newer for it.
  const before = bobNow()
  assert.equal(before.unread, 2)
  await bobs.say('write', { to: again.peer, text: `👍 [](swarm-reaction:on.${asked('chat').lines[1].id})` })
  await until(() => arrived(5))
  assert.deepEqual(bobNow(), before)
  assert.equal(asked('chat').lines.length, 4)

  await bobs.stop()
  await swarmos.stop()
  assert.equal(swarmos.ask('status'), null)
})

test('a page is a window on the node: it is the same person, and hears, says and fetches as the node', async () => {
  const eve = person('eve'), dan = person('dan')
  leaveAccount(eve, 'eve_1')
  leaveAccount(dan, 'dan_1')
  const swarmos = node(eve), dans = peer(dan)
  const online = await until(() => { const s = swarmos.ask('status'); return s?.phase === 'online' && s.account && s })
  const his = await until(async () => { const s = await dans.say('status'); return s.phase === 'online' && s })
  await dans.say('keep', { id: 'song', n: 2 })
  await dans.say('share')

  assert.deepEqual([online.attended, online.sharing.out], [false, true])
  const window = page(eve)
  const seen = await window.say('look')
  assert.equal(seen.me, online.peer)
  // While it is open, it has the services that answer others.
  // Its files are shared as in any browser while somebody has it open, and a page that goes on without a window gives none away.
  const shares = () => { const { attended, sharing } = swarmos.ask('status'); return `${attended} ${!sharing.out} ${sharing.on}` }
  assert.equal(shares(), 'true false false')
  await window.say('open', { on: true })
  await until(() => shares() === 'true true false')
  await window.say('open', { on: false })
  await until(() => shares() === 'true false false')
  await window.say('open', { on: true })
  await until(() => shares() === 'true true false')
  assert.deepEqual([seen.phase, seen.stats, seen.server, seen.seeders, seen.linked], ['online', 'online', '127.0.0.1', true, []])

  // It links, and both sides know who the other is. To Dan, the page and the node are one.
  assert.equal(await window.say('link', { to: his.peer }), true)
  assert.equal(await until(() => window.say('who', { to: his.peer })), his.account.id)
  await until(async () => (await dans.say('links'))[0]?.user === online.account.id)
  assert.deepEqual((await dans.say('links')).map(({ id }) => id), [online.peer])
  assert.deepEqual((await window.say('look')).linked, [his.peer])
  assert.equal(swarmos.ask('status').peers, 1)

  assert.equal(await window.say('tell', { to: his.peer }), true)
  assert.deepEqual(await until(async () => (await dans.say('heard'))[0]), { from: online.peer, payload: { hello: 'from the window', at: [1, { deep: true }] }, user: online.account.id })
  await dans.say('tell', { to: online.peer })
  assert.deepEqual(await until(async () => (await window.say('heard')).heard[0]), { from: his.peer, payload: { hello: 'from the node' }, user: his.account.id })
  assert.equal(await window.say('ping', { to: his.peer }), true)
  await until(async () => await window.say('take', { id: 'song', to: his.peer }) === 2)

  // What was changed shows at once, and stays so in the node.
  assert.equal(await window.say('auto', { on: false }), false)
  const second = page(eve)
  await until(async () => (await second.say('look')).toggles.autoConnect === false)

  // Closing a page changes nothing for the node. Turning SWARM off in one turns it off for all.
  await window.close()
  assert.equal(swarmos.ask('status').peers, 1)
  assert.equal(await second.say('stop'), 'off')
  await until(() => swarmos.ask('status').phase === 'off')
  await until(async () => (await dans.say('links')).length === 0)
  await second.say('start')
  await until(async () => (await second.say('look')).phase === 'online')
  assert.equal((await second.say('look')).me, online.peer)
  assert.equal(await second.say('block', { to: his.peer }), true)
  await second.close()
  await until(() => { const s = swarmos.ask('status'); return !s.attended && s.sharing.out })
  await dans.stop()
  await swarmos.stop()
})

test('the account of Swarm Browser moves to SwarmOS whole, or not at all', async () => {
  const mia = person('mia'), lives = path.join(mia.home, '.config/swarmos-engine')
  const mover = async (...words) => {
    const child = start(process.execPath, ['--no-warnings', built('mover'), ...words], { env: mia.env })
    const [said] = await Promise.all([new Response(child.stdout).text(), child.over])
    return JSON.parse(said)
  }
  const browser = path.join(mia.home, 'browser')
  const { user } = await mover('make', browser)
  const bring = (...wrong) => mover('move', browser, ...wrong)
  // A key that did not come over right.
  let swarmos = node(mia, 'move')
  assert.deepEqual(await until(() => swarmos.ask('status')), { moving: true })
  const failed = await bring('key')
  assert.equal(failed.failed, 'A key was not read right')
  assert.deepEqual(swarmos.ask('unmoved'), {})
  assert.equal(await swarmos.child.over, 0)
  assert.equal(fs.existsSync(lives), false, 'the account still lives in the browser')

  // One that stopped on the way, as when the power went. What it had is of no use to the next.
  swarmos = node(mia, 'move')
  await until(() => swarmos.ask('status'))
  await bring('key')
  swarmos.child.kill('SIGKILL')
  await swarmos.child.over
  assert.equal(fs.existsSync(lives), false)

  swarmos = node(mia, 'move')
  await until(() => swarmos.ask('status'))
  const went = await bring()
  assert.equal(went.failed, undefined)
  assert.ok(went.keys >= 1 && went.moved > 60)
  assert.equal(went.last, 1)
  assert.equal(went.still, failed.still, 'what the browser has stays')
  assert.deepEqual(swarmos.ask('moved'), {})
  const now = swarmos.ask('status')
  assert.equal(now.account.id, user)
  assert.ok(path.isAbsolute(fs.readFileSync(lives, 'utf8').trim()))
  assert.equal(swarmos.ask('moved'), null, 'once is enough')
  await until(() => swarmos.ask('status').phase === 'online')
  await swarmos.stop()

  // It is there at the next start, and is never taken over again.
  const again = node(mia, 'move')
  assert.equal(await again.child.over, 1)
  swarmos = node(mia)
  const next = await until(() => swarmos.ask('status'))
  assert.deepEqual([next.account.id, next.peer], [user, now.peer])
  await swarmos.stop()
  // The pieces and everything odd.
  const { DatabaseSync } = await import('node:sqlite')
  const sql = new DatabaseSync(path.join(mia.home, '.local/share/swarmos-node/swarm.db'))
  const count = (database, store) => sql.prepare('SELECT count(*) AS n FROM records JOIN stores ON stores.id = records.store WHERE database = ? AND name = ?').get(database, store).n
  assert.deepEqual([count('odd', 'loose'), count('odd', 'counted')], [1, 1])
  assert.equal(sql.prepare("SELECT count(*) AS n FROM databases WHERE name = 'imagination-recordings'").get().n, 0)
  sql.close()
})

test('a backup copies the account while the node goes on, and a Personal Server is linked with one word', async () => {
  const zoe = person('zoe')
  leaveAccount(zoe, 'zoe_1')
  const swarmos = node(zoe)
  const { account } = await until(() => { const s = swarmos.ask('status'); return s?.account && s.phase === 'online' && s })
  const hold = () => {
    const child = start(process.execPath, ['--no-warnings', built('main'), 'hold'], { env: zoe.env })
    return { child, said: new Promise((resolve) => child.stdout.once('data', (said) => resolve(String(said)))) }
  }
  const held = hold()
  assert.equal(await held.said, '{}\n')
  const file = path.join(zoe.home, '.local/share/swarmos-node/swarm.db'), before = fs.readFileSync(file)

  // As the Personal Server of SwarmOS keeps it (os/files/usr/lib/swarmos/personal-server).
  const folder = path.join(zoe.home, 'pieces'), servers = path.join(zoe.home, '.config/swarmos-personal-server/servers')
  fs.mkdirSync(folder)
  fs.mkdirSync(servers, { recursive: true })
  const port = await new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
  })
  fs.writeFileSync(path.join(servers, 'My home'), `a-password\n${port}\n`)
  const ask = (name, link) => swarmos.ask('server', JSON.stringify({ name, link }))
  assert.deepEqual(ask('My home'), { linked: false })
  assert.equal(ask('My home', true), null, 'it does not run')
  start('python3', [path.join(here, '../../files/usr/lib/swarmos/personal-server-run'), folder, String(port), path.join(servers, 'My home')], { env: zoe.env })
  await until(() => fetch(`http://localhost:${port}/health`, { headers: { Authorization: 'Bearer a-password' } }).then((res) => res.ok, () => false))
  assert.deepEqual(ask('My home', true), { linked: true })
  assert.deepEqual(ask('My home', true), { linked: true })
  assert.equal(ask('../servers/My home', true), null)
  // Another one that has the same address later is not this one.
  fs.writeFileSync(path.join(servers, 'Other'), `b-password\n${port}\n`)
  assert.deepEqual(ask('Other'), { linked: false })

  assert.ok(before.equals(fs.readFileSync(file)), 'the file is as it was')
  const copied = person('copied'), its = path.join(copied.home, '.local/share/swarmos-node')
  fs.mkdirSync(its, { recursive: true })
  fs.copyFileSync(file, path.join(its, 'swarm.db'))
  held.child.stdin.end()
  await held.child.over
  await until(() => !before.equals(fs.readFileSync(file)))
  const copy = peer(copied)
  assert.deepEqual((await copy.say('status')).account, account)
  await copy.stop()

  // A node that ends says so to the backup.
  const last = hold()
  await last.said
  await swarmos.stop()
  await last.child.over
  const { DatabaseSync } = await import('node:sqlite')
  const sql = new DatabaseSync(file)
  const list = JSON.parse(sql.prepare("SELECT value FROM local WHERE key = 'imagination.personalServers.v1'").get().value)
  assert.deepEqual(list.map(({ name, url, health, paused }) => [name, url, health.ok, paused]), [['My home', `http://localhost:${port}`, true, false]])
  assert.ok(list[0].capBytes > 0)
  assert.ok(!fs.readFileSync(file).includes('a-password'))
  sql.close()
})
