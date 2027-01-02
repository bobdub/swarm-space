'use strict'

// Settles where the account is kept before anything that depends on it is loaded.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, Notification, dialog, session } = require('electron')
const { settle } = require('./origin.cjs')
const { settleAddress } = require('./move/move.cjs')
const { startAppUpdate } = require('./appUpdate.cjs')
const { asks, becomeNode } = require('./nodeMode.cjs')
const { isOnlyApp, onLaterStart } = require('./oneApp.cjs')
const { inTurn } = require('./inTurn.cjs')

const SMOKE_TEST = process.argv.includes('--smoke-test')

// A test must never touch a member's account.
if (SMOKE_TEST) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-smoke-')))

// Embedded players and some hosts turn away browsers they don't know.
app.userAgentFallback = app.userAgentFallback.replace(/ (swarm-browser|SwarmBrowser|Electron)\/\S+/g, '')

/** As electron-builder names the shortcut (appId), or Windows shows no messages of ours. */
if (process.platform === 'win32') app.setAppUserModelId('network.swarm-space.browser')

/** Makes way for a new version that is here already. The installer opens the app again. */
async function makesWay() {
  const update = startAppUpdate(app, (url, init) => session.defaultSession.fetch(url, init))
  if (!await update.finishWaiting()) return false
  if (Notification.isSupported()) {
    new Notification({ title: 'Swarm Browser is updating', body: `Version ${update.ready} opens in a moment.` }).show()
  }
  return true
}

/** What other programs ask to open while the app is not there yet: a Mac by an event, the rest by starting it again. */
const links = []
const keepLink = (event, link) => { event.preventDefault(); links.push(link) }
/** Whether anybody asked for a window yet. SwarmOS starts the app without one (nodeMode.cjs). */
const wanted = { window: asks(process.argv).window }
const keepWords = (argv) => {
  links.push(...argv.slice(1))
  const { node, window } = asks(argv)
  if (node) becomeNode()
  if (window) wanted.window = true
}
app.on('open-url', keepLink)
onLaterStart(keepWords)

async function start() {
  await app.whenReady()
  if (!SMOKE_TEST && await makesWay()) return app.quit()
  // The move closes its own window before the app has one.
  const stay = () => {}
  app.on('window-all-closed', stay)
  const { origin, closed, failed, need } = await settleAddress(session.defaultSession, {
    dir: app.getPath('userData'),
    version: app.getVersion(),
    show: !SMOKE_TEST
  })
  if (closed) return app.quit()
  if (failed && SMOKE_TEST) throw new Error(`The move failed: ${failed}`)
  settle(origin)
  await require('./main.cjs').start({ links, wanted })
  app.off('open-url', keepLink)
  app.off('window-all-closed', stay)
  if (failed === 'space') {
    await dialog.showMessageBox({
      type: 'info',
      message: 'Swarm Browser needs more room',
      detail: `It wants to move your account to its own place on this device, and needs ${Math.ceil(need / 1e6)} MB free for that. ` +
        'Everything works as before until then, and it tries again tomorrow.'
    })
  }
}

async function run() {
  if (SMOKE_TEST || await inTurn(app.getPath('userData'), () => isOnlyApp(app))) await start()
  else app.quit()
}

run().catch((error) => {
  console.error(error)
  app.exit(1)
})
