'use strict'

// Run by siteSandbox.test.cjs inside Electron. Shows hostile sites WITHOUT the
// content policy the app gives them, so only this app's own rules are tested,
// and prints what each managed to do.

const dgram = require('node:dgram')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, session } = require('electron')
const { APP_ORIGIN } = require('../../src/address.cjs')
const { SiteSandbox } = require('../../src/siteSandbox.cjs')

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-site-test-')))
const WAIT_MS = 1500
const refuse = process.argv.includes('--refuse-sites')
/** How many lines a site has to say. A slow machine takes longer over them than WAIT_MS. */
const LINES = { popup: 1, reach: 6, nested: 1, stuck: 1 }

async function main() {
  const reached = []
  const tcp = net.createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', (data) => { reached.push(String(data).split('\r\n')[0]); socket.destroy() })
    reached.push('connection')
  })
  await new Promise((done) => tcp.listen(0, '127.0.0.1', done))
  const udp = dgram.createSocket('udp4')
  udp.on('message', () => reached.push('udp'))
  await new Promise((done) => udp.bind(0, '0.0.0.0', done))
  // On Windows WebRTC sends from the network card, which can't reach 127.0.0.1.
  const card = Object.values(os.networkInterfaces()).flat().find((at) => at.family === 'IPv4' && !at.internal)
  const stun = `stun:${card?.address ?? '127.0.0.1'}:${udp.address().port}`
  const web = `http://127.0.0.1:${tcp.address().port}`
  const rtc = `const p = new RTCPeerConnection({ iceServers: [{ urls: '${stun}' }] })
    p.createDataChannel('x'); p.createOffer().then((offer) => p.setLocalDescription(offer))`

  const sites = {
    requests: `<img src="${web}/img"><link rel="stylesheet" href="${web}/css"><iframe src="${web}/frame"></iframe>
      <script>fetch('${web}/fetch').catch(() => {}); navigator.sendBeacon('${web}/beacon'); new WebSocket('${web.replace('http', 'ws')}/ws')</script>`,
    preconnect: `<link rel="preconnect" href="${web}"><link rel="dns-prefetch" href="${web}">`,
    webrtc: `<script>${rtc}</script>`,
    navigate: `<script>location = '${web}/navigate'</script>`,
    refresh: `<meta http-equiv="refresh" content="0;url=${web}/refresh">`,
    form: `<form action="${web}/form"></form><script>document.forms[0].submit()</script>`,
    popup: `<script>console.log('popup ' + window.open('${web}/popup'))</script>`,
    app: `<script>location = '${APP_ORIGIN}/wallet'</script>`,
    download: `<a download="x.exe" href="data:application/octet-stream,x">x</a><script>document.querySelector('a').click()</script>`,
    reach: `<script>
      console.log('node ' + [typeof require, typeof process, typeof module])
      console.log('above ' + (top === window))
      for (const store of ['localStorage', 'indexedDB']) try { window[store].open ? window[store].open('x') : 0; console.log('storage open') } catch { console.log(store + ' refused') }
      navigator.permissions.query({ name: 'geolocation' }).then((p) => console.log('geolocation ' + p.state))
      Notification.requestPermission().then((state) => console.log('notifications ' + state))
    </script>`,
    nested: `<script>
      const view = document.createElement('webview'); view.src = 'data:text/html,x'; document.documentElement.append(view)
      console.log('nested ' + typeof view.getWebContentsId)
    </script>`,
    stuck: '<script>console.log("stuck"); for (;;);</script>'
  }

  session.defaultSession.protocol.handle('https', () =>
    new Response('<!doctype html><title>home</title><body>home', { headers: { 'content-type': 'text/html' } }))
  const sandbox = new SiteSandbox({ refuse })
  await sandbox.ready
  let downloads = 0
  sandbox.session.on('will-download', (event) => { if (!event.defaultPrevented) downloads += 1 })
  const guests = []
  app.on('web-contents-created', (_event, contents) => {
    if (sandbox.watch(contents)) guests.push(contents)
  })

  const window = new BrowserWindow({ show: false, webPreferences: { webviewTag: true, sandbox: true } })
  const home = window.webContents
  await home.loadURL(`${APP_ORIGIN}/`)
  const run = (code) => home.executeJavaScript(code, true)

  // The same site shown side by side: a stuck one must not slow the others either.
  // Each has its time from when its page is there, which takes a slow machine longer. One that must never open has it at once.
  const show = (src, attributes = {}, { opens = true, lines = 0 } = {}) => run(`new Promise((done) => {
    const view = document.createElement('webview')
    const said = []
    view.addEventListener('console-message', ({ message }) => {
      // Electron's own advice to developers, not something the site said.
      if (!message.includes('Electron Security Warning')) said.push(message)
    })
    for (const [name, value] of Object.entries(${JSON.stringify(attributes)})) view.setAttribute(name, value)
    view.src = ${JSON.stringify(src)}
    const wait = () => setTimeout(() => { if (said.length < ${lines}) return wait(); let at = null; try { at = view.getURL() } catch {}; view.remove(); done({ said, at }) }, ${WAIT_MS})
    if (${opens}) view.addEventListener('load-commit', wait, { once: true })
    else wait()
    document.body.append(view)
  })`)
  const page = (html) => `data:text/html;charset=utf-8,${encodeURIComponent(html)}`

  const results = {}
  await Promise.all(Object.entries(sites).map(async ([name, html]) => {
    const { said, at } = await show(page(html), {}, { lines: refuse ? 0 : LINES[name] })
    results[name] = { said, stayed: at === page(html), refused: at?.includes('safety%20layer') ?? false }
  }))
  const leaked = [...reached]

  // Asking for more than a site gets, and showing something other than a page.
  const greedy = await show(page('<script>console.log(typeof require, typeof process)</script>'), {
    nodeintegration: '', allowpopups: '', disablewebsecurity: '', partition: 'persist:mine',
    preload: `file://${__filename}`, webpreferences: 'contextIsolation=no,sandbox=no,nodeIntegration=yes'
  }, { lines: refuse ? 0 : 1 })
  const before = guests.length
  const others = await Promise.all([`${APP_ORIGIN}/`, `${web}/page`, 'file:///etc/passwd'].map((src) => show(src, {}, { opens: false })))
  const opened = guests.length - before

  // Proof that the listeners would have noticed.
  reached.length = 0
  await run(`{ ${rtc}; fetch('${web}/control', { mode: 'no-cors' }).catch(() => {}) } 0`)
  await new Promise((done) => setTimeout(done, WAIT_MS))

  console.log(`RESULT ${JSON.stringify({
    results, leaked, greedy, others, opened, downloads,
    ownSession: guests.length > 0 && !sandbox.session.isPersistent() && sandbox.session !== session.defaultSession,
    home: home.getURL(), windows: BrowserWindow.getAllWindows().length,
    control: [...new Set(reached)]
  })}`)
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
