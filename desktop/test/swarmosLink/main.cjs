'use strict'

// Run by swarmosLink.test.cjs inside Electron: a small site in place of SWARM, with a page of another address in a frame.

const { createHash } = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, session } = require('electron')
const { APP_ORIGIN } = require('../../src/address.cjs')
const { Connection } = require('../../src/connection.cjs')
const { read } = require('../../src/swarmosLink.cjs')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-swarmos-link-test-'))
app.setPath('userData', path.join(root, 'data'))

async function main() {
  const text = '<title>SWARM</title>'
  const bundledDir = path.join(root, 'web')
  fs.mkdirSync(bundledDir, { recursive: true })
  fs.writeFileSync(path.join(bundledDir, 'index.html'), text)
  fs.writeFileSync(path.join(bundledDir, 'offline-files.json'), JSON.stringify({
    release: 1, id: 'r1', hosts: [new URL(APP_ORIGIN).host], files: { 'index.html': createHash('sha256').update(text).digest('hex') }, frames: {}
  }))
  const other = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>elsewhere</title>'))
  await new Promise((done) => other.listen(0, '127.0.0.1', done))

  const ses = session.defaultSession
  await ses.setProxy({ mode: 'direct' })
  let here = false
  const told = []
  const swarmos = { available: () => here, tell: (body) => { const said = read(body); if (said) told.push(said); return !!said } }
  const connection = new Connection(ses, { bundledDir, savedDir: path.join(root, 'saved'), version: '1.12.98', swarmos })
  connection.save = async () => {}

  const { webContents: page } = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await connection.watch(page)
  await page.loadURL(`${APP_ORIGIN}/`)
  const run = (code, frame = page) => frame.executeJavaScript(`(async () => { ${code} })()`)
  const ask = 'const res = await fetch("/?swarmos-link", { cache: "no-store" }); return (await res.json()).swarmos'
  const say = (said) => `return (await fetch("/?swarmos-link", { method: "POST", body: ${JSON.stringify(JSON.stringify(said))} })).status`
  const seen = {}

  seen.elsewhere = [await run(ask), await run(say({ name: 'bob', password: 'swarm-pass-1' }))]
  here = true
  seen.here = await run(ask)
  seen.said = await run(say({ name: 'bob', password: 'swarm-päss "1"', before: 'older-pass' }))
  seen.nameOnly = await run(say({ name: 'bob' }))
  seen.bad = [await run(say({ name: '-x' })), await run(say({ name: 'bob', password: 'two\nlines' })), await run(say('bob'))]
  seen.told = told.slice()

  // A page of another address, and one without any, can send but are not listened to.
  await run(`await new Promise((done) => { const f = document.createElement('iframe'); f.onload = done; f.src = 'http://127.0.0.1:${other.address().port}/'; document.body.append(f) })
    await new Promise((done) => { const f = document.createElement('iframe'); f.sandbox = 'allow-scripts'; f.onload = done; f.srcdoc = 'x'; document.body.append(f) })`).catch((error) => { seen.framesFailed = error.message })
  const frames = page.mainFrame.frames
  seen.frames = frames.length
  for (const frame of frames) {
    await run(`await fetch(${JSON.stringify(`${APP_ORIGIN}/?swarmos-link`)}, { method: 'POST', mode: 'no-cors', body: '{"name":"mallory","password":"swarm-pass-9"}' }).catch(() => {})`, frame)
  }
  seen.fromFrames = told.length - seen.told.length

  // Nor is a private tab, which is also told that this is no SwarmOS.
  const { webContents: hidden } = new BrowserWindow({ show: false, webPreferences: { sandbox: true, partition: 'private-test' } })
  await connection.watch(hidden, { isPrivate: true })
  await hidden.loadURL(`${APP_ORIGIN}/`)
  seen.private = [await run(ask, hidden), await run(say({ name: 'bob', password: 'swarm-pass-1' }), hidden)]
  seen.fromPrivate = told.length - seen.told.length - seen.fromFrames

  console.log(`RESULT ${JSON.stringify(seen)}`)
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
