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
const { SwarmWindow, showAnyWindow } = require('../../src/browserWindow.cjs')
const { keepsSharing, setKeepsSharing } = require('../../src/keepSharing.cjs')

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
    const swarm = new SwarmWindow({ watch() {}, offline: false }, `${APP_ORIGIN}${page}`)
    await until(() => !swarm.page.isLoadingMainFrame() && swarm.page.getURL())
    return swarm
  }

  setKeepsSharing(true)
  const first = await open('/brain')
  const second = await open('/wallet')
  await second.page.executeJavaScript('window.call = true')
  first.window.close()
  seen.otherCloses = await until(() => first.window.isDestroyed())
  second.window.close()
  seen.hides = await until(() => !second.window.isDestroyed() && !second.window.isVisible())
  seen.runsOn = !second.page.isDestroyed() && second.page.getURL()
  seen.callOver = await second.page.executeJavaScript('window.call === undefined')
  const shown = trays
  showAnyWindow()
  seen.comesBack = second.window.isVisible()
  seen.tray = [shown, trays]

  setKeepsSharing(false)
  second.window.close()
  seen.closes = await until(() => allClosed)

  // Quitting is never held up by the choice to keep sharing, even while a window is on its way out of sight.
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
