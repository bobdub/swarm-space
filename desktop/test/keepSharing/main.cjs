'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, session } = require('electron')

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-sharing-')))

// A tray icon needs a real desktop: without one GTK ends the process. Pass --tray where there is one.
let trays = 0
if (!process.argv.includes('--tray')) {
  const id = require.resolve('../../src/tray.cjs')
  require.cache[id] = { id, filename: id, loaded: true, exports: { showTray: () => { trays += 1 }, hideTray: () => { trays = 0 } } }
}

const { APP_ORIGIN } = require('../../src/address.cjs')
const { SwarmWindow, outOfSight, showAnyWindow } = require('../../src/browserWindow.cjs')
const { SharingService, followEngine, keepsSharing, setKeepsSharing } = require('../../src/keepSharing.cjs')

const until = async (check) => {
  for (let i = 0; i < 100; i++) {
    if (check()) return true
    await new Promise((done) => setTimeout(done, 50))
  }
  return false
}

async function main() {
  session.defaultSession.protocol.handle('https', () =>
    new Response('<!doctype html><title>app</title><body>app', { headers: { 'content-type': 'text/html' } }))
  const seen = { atFirst: keepsSharing() }
  let allClosed = false
  app.on('window-all-closed', () => { allClosed = true })
  const open = async (page) => {
    const swarm = new SwarmWindow({ watch: async () => {} }, `${APP_ORIGIN}${page}`)
    await until(() => !swarm.page.isLoadingMainFrame() && swarm.page.getURL())
    return swarm
  }

  // What SWARM's Settings reads and says, and what a page may not say.
  const service = new SharingService(outOfSight)
  seen.offers = service.offer()
  seen.refuses = [service.take('{"speed":-1}'), service.take('{"on":"yes"}'), service.take('on'), service.take('{"on":true}', { isPrivate: true }), service.offer({ isPrivate: true })]
  seen.takes = service.take('{"on":true,"speed":2,"data":0}')
  seen.kept = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'sharing.json'), 'utf8'))

  const first = await open('/brain')
  const second = await open('/wallet')
  await second.page.executeJavaScript('window.call = true')
  first.window.close()
  seen.otherCloses = await until(() => first.window.isDestroyed())
  second.window.close()
  seen.hides = await until(() => !second.window.isDestroyed() && !second.window.isVisible())
  seen.runsOn = !second.page.isDestroyed() && second.page.getURL()
  seen.callOver = await second.page.executeJavaScript('window.call === undefined')
  // The page is told who it shares for: nobody has a window, a limit changes, the window is back.
  await second.page.executeJavaScript('window.told = []; addEventListener("swarm:sharing", ({ detail }) => told.push([detail.out, detail.on, detail.speed])); 0')
  seen.out = service.offer().out
  service.take('{"speed":5}')
  const shown = trays
  showAnyWindow()
  seen.told = await second.page.executeJavaScript('told')
  seen.comesBack = second.window.isVisible()
  seen.tray = [shown, trays]

  // SwarmOS is on SWARM by itself: the choice is its own, it hears what is chosen here, and a closed window is closed.
  const chosen = []
  let engine = true
  followEngine({ has: () => engine, chosen: (choice) => chosen.push(choice) })
  service.follow({ on: false, speed: 3, data: 4 })
  seen.follows = service.offer()
  setKeepsSharing(true)
  seen.chosen = chosen
  second.window.close()
  seen.closes = await until(() => allClosed)

  // Quitting is never held up by the choice to keep sharing, even while a window is on its way out of sight.
  engine = false
  setKeepsSharing(true)
  allClosed = false
  const third = await open('/')
  app.once('will-quit', () => console.log(`RESULT ${JSON.stringify({ ...seen, quits: true })}`))
  app.on('window-all-closed', () => app.quit())
  third.window.close()
  app.quit()
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
