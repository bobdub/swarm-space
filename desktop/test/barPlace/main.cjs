'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, session } = require('electron')

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-bar-')))

const { APP_ORIGIN } = require('../../src/address.cjs')
const { SwarmWindow } = require('../../src/browserWindow.cjs')
const { appMenu } = require('../../src/menus.cjs')

const wait = (ms) => new Promise((done) => setTimeout(done, ms))

/** The room above and below the page in its window. */
function around(swarm) {
  const { y, height } = swarm.view.getBounds()
  return [y, swarm.window.getContentBounds().height - y - height]
}

/** That, and the room above and below the bar as it is drawn; anything but 0 is "far". */
async function places(swarm) {
  const bar = await swarm.window.webContents.executeJavaScript(
    '(() => { const { top, bottom } = document.body.getBoundingClientRect(); return [top, innerHeight - bottom] })()')
  return { page: around(swarm), bar: bar.map((room) => (room === 0 ? 0 : 'far')) }
}

async function main() {
  session.defaultSession.protocol.handle('https', () =>
    new Response('<!doctype html><title>app</title><body>app', { headers: { 'content-type': 'text/html' } }))
  const windows = []
  const open = async () => {
    const swarm = new SwarmWindow({ watch() {}, offline: false }, `${APP_ORIGIN}/`)
    windows.push(swarm)
    await wait(1500)
    return swarm
  }
  const all = async () => {
    await wait(300)
    return Promise.all(windows.map(places))
  }
  const toggle = () => appMenu({ current: () => windows[0], openWindow: open }).getMenuItemById('bar-at-bottom').click()

  await open()
  await open()
  const seen = { atFirst: await all() }
  toggle()
  seen.moved = await all()
  seen.kept = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'bar.json'), 'utf8'))
  seen.laterWindow = await places(await open())
  windows[0].fullscreen = true
  windows[0].layout()
  seen.fullscreen = around(windows[0])
  windows[0].fullscreen = false
  toggle()
  seen.back = await all()
  console.log(`RESULT ${JSON.stringify(seen)}`)
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
