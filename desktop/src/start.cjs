'use strict'

// Settles where the account is kept before anything that depends on it is loaded.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, dialog, session } = require('electron')
const { settle } = require('./origin.cjs')
const { settleAddress } = require('./move/move.cjs')

const SMOKE_TEST = process.argv.includes('--smoke-test')

// A test must never touch a member's account.
if (SMOKE_TEST) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-smoke-')))

// Embedded players and some hosts turn away browsers they don't know.
app.userAgentFallback = app.userAgentFallback.replace(/ (swarm-browser|SwarmBrowser|Electron)\/\S+/g, '')

async function start() {
  await app.whenReady()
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
  await require('./main.cjs').start()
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

// Two copies at once would fight over the same stored account.
if (SMOKE_TEST || app.requestSingleInstanceLock()) {
  start().catch((error) => {
    console.error(error)
    app.exit(1)
  })
} else {
  app.quit()
}
