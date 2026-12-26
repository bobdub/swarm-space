'use strict'

// Run by connection.test.cjs inside Electron: a small site in place of SWARM, with a
// listener at the address the real host would have, and another at one of its own.

const { createHash } = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, session } = require('electron')
const { APP_ORIGIN } = require('../../src/address.cjs')
const { Connection } = require('../../src/connection.cjs')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-connection-test-'))
app.setPath('userData', path.join(root, 'data'))

// Chosen before Electron is ready, when the rule below has to be there.
const HOST_PORT = 20_000 + Math.floor(Math.random() * 20_000)
app.commandLine.appendSwitch('host-resolver-rules', `MAP ${new URL(APP_ORIGIN).host} 127.0.0.1:${HOST_PORT}`)

const FRAME = '<script>parent.postMessage("frame " + origin, "*")</script>'

function write(dir, release) {
  const files = {
    'index.html': `<script src="/assets/r${release}.js"></script>`,
    [`assets/r${release}.js`]: `window.release = ${release}`,
    [`assets/later${release}.js`]: `window.later = ${release}`
  }
  const hash = (all) => Object.fromEntries(Object.entries(all).map(([n, t]) => [n, createHash('sha256').update(t).digest('hex')]))
  const frames = { 'rules-frame.html': FRAME }
  const list = JSON.stringify({ release, id: `r${release}`, hosts: [new URL(APP_ORIGIN).host], files: hash(files), frames: hash(frames) })
  for (const [name, text] of Object.entries({ ...files, ...frames, 'offline-files.json': list })) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
}

async function main() {
  let hostAsked = 0
  const host = net.createServer((socket) => { hostAsked++; socket.destroy() })
  await new Promise((done, fail) => host.once('error', fail).listen(HOST_PORT, '127.0.0.1', done))
  const other = http.createServer((req, res) => {
    if (req.url === '/open') res.setHeader('access-control-allow-origin', APP_ORIGIN)
    res.end(String(req.headers.origin))
  })
  await new Promise((done) => other.listen(0, '127.0.0.1', done))
  const elsewhere = `http://127.0.0.1:${other.address().port}`

  const ses = session.defaultSession
  await ses.setProxy({ mode: 'direct' })
  const bundledDir = path.join(root, 'web')
  const savedDir = path.join(root, 'saved')
  write(bundledDir, 1)
  const connection = new Connection(ses, { bundledDir, savedDir, version: '1.12.98' })
  let saves = 0
  connection.save = async () => { saves++ }

  const { webContents: page } = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await connection.watch(page)
  const run = (code) => page.executeJavaScript(`(async () => { ${code} })()`)
  const seen = {}

  await page.loadURL(`${APP_ORIGIN}/brain?x=1`)
  seen.first = await run('localStorage.setItem("account", "kept"); return [origin, isSecureContext, window.release]')
  seen.version = await run('return (await fetch("/version.json?n=1")).json()')
  seen.missing = await run('return (await fetch("/assets/none.js")).status')
  seen.posted = await run('return (await fetch("/brain", { method: "POST", body: "x" })).status')
  seen.worker = await run(`return new Promise((done) => {
    // As a build with "?worker&inline" starts them.
    const code = "fetch(self.location.origin + '/version.json').then((r) => r.json()).then((v) => postMessage(v.release), (e) => postMessage(String(e)))"
    window.worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
    window.worker.onmessage = (event) => done(event.data)
    window.worker.onerror = () => done('error')
  })`)
  seen.frame = await run(`return new Promise((done) => {
    addEventListener('message', (event) => done(event.data), { once: true })
    const frame = document.createElement('iframe')
    frame.sandbox = 'allow-scripts'
    frame.src = '/rules-frame.html'
    document.documentElement.append(frame)
  })`)
  // Requests to elsewhere keep the rules every browser has.
  seen.allowed = await run(`return (await fetch('${elsewhere}/open')).text()`)
  seen.refused = await run(`return fetch('${elsewhere}/closed').then((r) => r.text(), (error) => error.name)`)

  // A release saved while a page runs: the page keeps its files, and a refresh moves on.
  write(path.join(savedDir, '2'), 2)
  seen.newVersion = await run('return (await (await fetch("/version.json")).json()).release')
  seen.oldFile = await run('return (await fetch("/assets/later1.js")).text()')
  page.reload()
  await new Promise((done) => page.once('did-finish-load', done))
  seen.refreshed = await run('return [window.release, localStorage.getItem("account")]')

  const gone = new Promise((done) => page.once('render-process-gone', done))
  page.forcefullyCrashRenderer()
  await gone
  await page.loadURL(`${APP_ORIGIN}/`)
  seen.afterCrash = await run('return window.release')

  const line = page.debugger
  const send = line.sendCommand.bind(line)
  const restored = new Promise((done) => {
    line.sendCommand = async (method, ...rest) => {
      const result = await send(method, ...rest)
      if (method === 'Fetch.enable') done()
      return result
    }
  })
  line.detach()
  await restored
  await page.loadURL(`${APP_ORIGIN}/`)
  seen.afterDetach = await run('return window.release')

  // With its page damaged the app is given the host's, under the same address and account.
  fs.writeFileSync(path.join(savedDir, '2/index.html'), '<html>')
  const hosted = {
    '/': ['text/html', '<script src="/assets/host.js"></script>'],
    '/assets/host.js': ['text/javascript', 'window.release = "host"'],
    '/assets/later2.js': ['text/javascript', 'tampered']
  }
  connection.session = { fetch: async (url) => {
    const [type, text] = hosted[new URL(url).pathname] ?? hosted['/']
    return new Response(text, { headers: { 'content-type': type } })
  } }
  await page.loadURL(`${APP_ORIGIN}/brain`)
  seen.fallback = await run('return [origin, window.release, localStorage.getItem("account"), (await fetch("/assets/none.js")).status]')
  write(path.join(savedDir, '2'), 2)
  fs.writeFileSync(path.join(savedDir, '2/assets/later2.js'), 'broken')
  await page.loadURL(`${APP_ORIGIN}/`)
  seen.back = await run('return [window.release, (await fetch("/assets/later2.js")).status]')
  fs.rmSync(path.join(savedDir, '2/index.html'))
  connection.session = { fetch: async () => { throw new Error('offline') } }
  await page.loadURL(`${APP_ORIGIN}/`)
  seen.nothing = await run('return document.body.innerText.includes("your account stays")')

  console.log(`RESULT ${JSON.stringify({ ...seen, saves, hostAsked })}`)
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
