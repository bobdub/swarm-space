'use strict'

// Run by mintmeBridge.test.cjs inside Electron: a small site in place of SWARM, a listener in place of the
// Personal Server, and a page of another address that would like to mine too.

const { createHash } = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, session } = require('electron')
const { WebSocketServer } = require('ws')
const { APP_ORIGIN } = require('../../src/address.cjs')
const { Connection } = require('../../src/connection.cjs')
const { LocalServices } = require('../../src/localServices.cjs')
const { MintMeBridge } = require('../../src/mintmeBridge.cjs')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-mintme-bridge-test-'))
app.setPath('userData', path.join(root, 'data'))

function write(dir) {
  const files = { 'index.html': '<title>SWARM</title>' }
  const hashes = Object.fromEntries(Object.entries(files).map(([n, t]) => [n, createHash('sha256').update(t).digest('hex')]))
  const list = JSON.stringify({ release: 1, id: 'r1', hosts: [new URL(APP_ORIGIN).host], files: hashes, frames: {} })
  for (const [name, text] of Object.entries({ ...files, 'offline-files.json': list })) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
}

async function main() {
  // The Personal Server: it opens only with the password, and answers what it is told.
  const asked = []
  const personal = new WebSocketServer({
    host: '127.0.0.1',
    port: 0,
    verifyClient: ({ req }) => {
      asked.push({ url: req.url, origin: req.headers.origin ?? null, protocol: req.headers['sec-websocket-protocol'] ?? null })
      return req.headers.authorization === 'Bearer a-good-password'
    }
  })
  await new Promise((done) => personal.once('listening', done))
  personal.on('connection', (line) => line.on('message', (said) => line.send(`pool heard ${said}`)))

  const other = http.createServer((_req, res) => res.end('<title>elsewhere</title>'))
  await new Promise((done) => other.listen(0, '127.0.0.1', done))

  const ses = session.defaultSession
  await ses.setProxy({ mode: 'direct' })
  const bundledDir = path.join(root, 'web')
  write(bundledDir)
  let mounted = null
  const bridge = new MintMeBridge({ origin: APP_ORIGIN, find: () => mounted })
  const connection = new Connection(ses, { bundledDir, savedDir: path.join(root, 'saved'), version: '1.12.98', services: new LocalServices({ 'mintme-bridge': bridge }) })
  connection.save = async () => {}

  const { webContents: page } = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await connection.watch(page)
  await page.loadURL(`${APP_ORIGIN}/`)
  const { webContents: stranger } = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await stranger.loadURL(`http://127.0.0.1:${other.address().port}/`)
  const run = (contents, code) => contents.executeJavaScript(`(async () => { ${code} })()`)
  const ask = 'const res = await fetch("/?mintme-bridge", { cache: "no-store" }); return [res.status, (await res.json()).url]'
  /** Opens a line, says one thing and gives the answer, or how the line ended. It stays open as window[name]. */
  const mine = (url, name, said = 'login') => `return new Promise((done) => {
    const line = window.${name} = new WebSocket(${JSON.stringify(url)})
    line.onopen = () => line.send(${JSON.stringify(said)})
    line.onmessage = (event) => done(event.data)
    line.onclose = (event) => done("closed " + event.code)
  })`
  const seen = {}

  // Without a Personal Server on this computer there is nothing to offer, and nothing listens.
  seen.none = await run(page, ask)
  seen.listeningBefore = bridge.server !== null

  mounted = { port: personal.address().port, password: 'a-good-password' }
  const [status, url] = await run(page, ask)
  seen.offered = [status, /^ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{64}$/.test(url)]
  seen.sameAgain = (await run(page, ask))[1] === url
  seen.byName = await run(page, 'return (await (await fetch("/?local=mintme-bridge")).json()).url') === url
  seen.unknown = await run(page, 'return Promise.all(["storage", "constructor", "", "mintme-bridge/../x"].map(async (name) => (await fetch(`/?local=${encodeURIComponent(name)}`)).status))')
  seen.posted = await run(page, 'return (await fetch("/?mintme-bridge", { method: "POST" })).status')

  seen.mined = await run(page, mine(url, 'one'))
  // The page may name another pool, a password or a place: none of it reaches the server.
  seen.asked = asked.map((each) => [each.url, each.origin, each.protocol])
  seen.passwordInPage = url.includes('a-good-password')

  // Another page on this computer that learned the address is turned away, as is a guess at the word.
  seen.stranger = await run(stranger, mine(url, 'theirs'))
  seen.guess = await run(page, mine(url.replace(/[0-9a-f]{64}$/, 'a'.repeat(64)), 'guess'))
  seen.elsewhere = await run(page, mine(`${url}?pool=evil.example.org:2222`, 'bent'))
  seen.askedAfterRefusals = asked.length

  // One more line for the move to the next receiving address, and no third.
  seen.second = await run(page, mine(url, 'two', 'next'))
  seen.third = await run(page, mine(url, 'three'))
  await run(page, 'window.one.close(); window.two.close()')

  // The password was changed, or the server is another: the page learns only that it did not open.
  mounted = { port: personal.address().port, password: 'wrong' }
  seen.refused = await run(page, mine(url, 'four'))
  mounted = null
  seen.unmounted = await run(page, mine(url, 'five'))
  seen.noneAgain = await run(page, ask)

  console.log(`RESULT ${JSON.stringify(seen)}`)
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
