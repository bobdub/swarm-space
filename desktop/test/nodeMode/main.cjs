'use strict'

// Run by nodeMode.test.cjs inside Electron, started with --node: a small site in place of SWARM, whose router takes
// `swarm:open` as the real one does.

const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, session } = require('electron')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-node-test-'))
app.setPath('userData', path.join(root, 'data'))
fs.mkdirSync(path.join(root, 'data'), { recursive: true })

// A tray icon needs a real desktop: without one GTK ends the process.
let trays = 0
const tray = require.resolve('../../src/tray.cjs')
require.cache[tray] = { id: tray, filename: tray, loaded: true, exports: { showTray: () => { trays += 1 }, hideTray: () => { trays = 0 } } }

const { APP_ORIGIN } = require('../../src/address.cjs')
const { Connection } = require('../../src/connection.cjs')
const { LocalServices } = require('../../src/localServices.cjs')
const { NodeAccount } = require('../../src/nodeAccount.cjs')
const { becomeNode } = require('../../src/nodeMode.cjs')
const { PATIENCE, SwarmWindow, runningPage, showAnyWindow } = require('../../src/browserWindow.cjs')
const { getLibrary } = require('../../src/library.cjs')

/** Waits as long as it takes: runElectron.cjs ends what never comes. */
const until = async (check) => {
  while (!await check()) await new Promise((done) => setTimeout(done, 50))
}

async function main() {
  const text = `<title>SWARM</title><script>
    addEventListener('swarm:account', () => { window.askedAgain = true })
    addEventListener('swarm:open', (event) => { event.preventDefault(); history.pushState({}, '', event.detail) })
  </script>`
  const bundledDir = path.join(root, 'web')
  fs.mkdirSync(bundledDir)
  fs.writeFileSync(path.join(bundledDir, 'index.html'), text)
  fs.writeFileSync(path.join(bundledDir, 'offline-files.json'), JSON.stringify({
    release: 1, id: 'r1', hosts: [new URL(APP_ORIGIN).host], files: { 'index.html': createHash('sha256').update(text).digest('hex') }, frames: {}
  }))
  const waiting = path.join(root, 'swarmos-node-account')
  fs.writeFileSync(waiting, 'tester_1\nzyx87654\n', { mode: 0o600 })
  await session.defaultSession.setProxy({ mode: 'direct' })
  const connection = new Connection(session.defaultSession, {
    bundledDir, savedDir: path.join(root, 'saved'), version: '1.12.98',
    services: new LocalServices({ account: new NodeAccount({ run: root, home: root }) })
  })
  connection.save = async () => {}
  const kept = { paths: ['/brain', '/wallet'], active: 1 }
  getLibrary().saveTabs(kept)
  const seen = {}

  // The node, started by the system.
  const swarm = new SwarmWindow(connection, `${APP_ORIGIN}/`, { saved: getLibrary().savedTabs(), standby: true })
  const at = () => swarm.page.getURL().slice(APP_ORIGIN.length)
  await until(() => at() === '/sites' && !swarm.page.isLoadingMainFrame() && trays)
  seen.standby = [at(), swarm.window.isVisible(), trays]
  await swarm.page.executeJavaScript('window.engine = "the same"')
  seen.tabsWait = JSON.stringify(getLibrary().savedTabs()) === JSON.stringify(kept)

  // Its page asks for the account of the set-up, and is never told the password.
  const run = (code, page = swarm.page) => page.executeJavaScript(`(async () => { ${code} })()`)
  const post = (body) => `const res = await fetch("/?local=account", { method: "POST", body: ${JSON.stringify(JSON.stringify(body))} }); return [res.status, await res.text()]`
  const salt = Buffer.alloc(16, 7).toString('base64')
  seen.waits = await run('return (await fetch("/?local=account")).text()')
  seen.key = await run(post({ salt, iterations: 200_000 }))
  seen.refused = [(await run(post({ salt, iterations: 1 })))[0], (await run(post({ salt: 'x', iterations: 200_000 })))[0], (await run(post('password')))[0]]
  await run(`await new Promise((done) => { const f = document.createElement('iframe'); f.sandbox = 'allow-scripts'; f.onload = done; f.srcdoc = 'x'; document.body.append(f) })`)
  await run(`await fetch(${JSON.stringify(`${APP_ORIGIN}/?local=account`)}, { method: 'POST', mode: 'no-cors', body: '{"made":true}' }).catch(() => {})`, swarm.page.mainFrame.frames[0])
  const { webContents: hidden } = new BrowserWindow({ show: false, webPreferences: { sandbox: true, partition: 'private-test' } })
  await connection.watch(hidden, { isPrivate: true })
  await hidden.loadURL(`${APP_ORIGIN}/`)
  seen.private = [await run('return (await fetch("/?local=account")).status', hidden), (await run(post({ made: true }), hidden))[0]]
  seen.stillWaits = fs.existsSync(waiting)
  seen.made = (await run(post({ made: true })))[0]
  seen.after = [fs.existsSync(waiting), fs.readFileSync(path.join(root, '.config/swarmos-node-account'), 'utf8'), await run('return (await fetch("/?local=account")).status')]

  // The person opens the browser: a window on the engine that runs already, with the tabs of the last time.
  showAnyWindow('/feed')
  await until(() => at() === '/feed')
  seen.attached = [swarm.window.isVisible(), trays, await swarm.page.executeJavaScript('window.engine'), getLibrary().savedTabs()]

  // The set-up ended after the browser was opened: the page is told that an account may wait now.
  becomeNode(runningPage())
  await until(() => swarm.page.executeJavaScript('window.askedAgain === true'))

  // Closing it leaves the node, though nobody chose to keep sharing.
  swarm.window.close()
  await until(() => swarm.window.isDestroyed() || !swarm.window.isVisible())
  seen.stays = !swarm.window.isDestroyed()

  // Its tabs are there again, though the page was at another place meanwhile.
  showAnyWindow()
  await until(() => at() === '/feed')
  seen.again = getLibrary().savedTabs()

  // A page that hangs answers nothing. Its window closes all the same, and the node goes on with a page that works.
  const hang = (page) => new Promise((hangs) => {
    page.on('console-message', ({ message }) => { if (message === 'hangs') hangs() })
    page.executeJavaScript('console.log("hangs"); for (;;);').catch(() => {})
  })
  PATIENCE.closing = 500
  await hang(swarm.page)
  swarm.window.close()
  await until(() => !swarm.window.isVisible())
  seen.hung = [at(), await swarm.page.executeJavaScript('1 + 1'), swarm.window.isDestroyed()]

  // One that hangs while nobody sees it is ended too.
  PATIENCE.outOfSight = 400
  const unseen = new SwarmWindow(connection, `${APP_ORIGIN}/`, { standby: true })
  const gone = new Promise((done) => unseen.page.once('render-process-gone', done))
  await until(() => unseen.page.getURL() && !unseen.page.isLoadingMainFrame())
  await hang(unseen.page)
  await gone
  seen.unseen = true
  unseen.window.destroy()

  // SwarmOS opens the browser right after it started the node: nothing is asked for before the connection answers for the page.
  let answers
  const late = new SwarmWindow({ watch: (page) => new Promise((done) => { answers = done }).then(() => connection.watch(page)) }, `${APP_ORIGIN}/`, { saved: kept, standby: true })
  const asked = []
  late.page.on('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => { if (isMainFrame && !isSameDocument) asked.push(url.slice(APP_ORIGIN.length)) })
  late.comeBack()
  late.openLink('/feed')
  await new Promise((done) => setTimeout(done, 300))
  seen.early = [...asked]
  answers()
  await until(() => late.page.getURL() === `${APP_ORIGIN}/feed` && !late.page.isLoadingMainFrame())
  seen.late = late.window.isVisible()

  // And the app can be quit while a page hangs.
  app.once('will-quit', () => console.log(`RESULT ${JSON.stringify(seen)}`))
  await hang(late.page)
  app.quit()
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
