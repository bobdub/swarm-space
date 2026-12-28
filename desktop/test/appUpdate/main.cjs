'use strict'

// Run by appUpdate.test.cjs inside Electron: the Update button, the menu's way to the newest version, and the restart they lead to.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, clipboard, dialog, session } = require('electron')

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-button-')))

const { APP_ORIGIN } = require('../../src/address.cjs')
const { SwarmWindow, everyWindow } = require('../../src/browserWindow.cjs')
const { startAppUpdate } = require('../../src/appUpdate.cjs')

const PAGE = `<!doctype html><title>app</title><body>app<script>
  addEventListener('swarm:release', (event) => { window.told = event.detail })
  addEventListener('swarm:open', (event) => { event.preventDefault(); history.pushState(null, '', event.detail) })
</script>`

/** However slow the machine: runElectron ends a test that never gets there, and shows this line. */
async function until(look) {
  console.log(`Waiting for ${look}`)
  for (;;) {
    const seen = await look()
    if (seen) return seen
    await new Promise((done) => setTimeout(done, 50))
  }
}

async function main() {
  session.defaultSession.protocol.handle('https', () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }))
  const update = startAppUpdate(app, null)
  update.onChange = () => everyWindow((swarm) => swarm.tell())
  const swarm = new SwarmWindow({ async watch() {} }, `${APP_ORIGIN}/`)
  const bar = (script) => swarm.window.webContents.executeJavaScript(script)
  const inPage = (script) => swarm.page.executeJavaScript(script)
  const isShown = () => bar('document.getElementById("address").value !== "" && !document.getElementById("update").hidden')
  const press = () => bar('document.getElementById("update").click()')
  await until(() => !swarm.page.isLoadingMainFrame() && swarm.page.getURL() && !swarm.window.webContents.isLoading())
  await until(() => bar('document.getElementById("address").value !== ""'))
  const seen = { atFirst: await isShown() }

  swarm.tellRelease({ release: 385, id: 'abc', files: {} })
  seen.told = await until(() => inPage('window.told'))

  // As if one had been fetched.
  fs.mkdirSync(update.dir, { recursive: true })
  update.how = { file: 'Swarm-Browser-Setup.exe', closed: true }
  update.ready = '1.12.99'
  update.failed = true
  update.onChange()
  seen.shown = await until(isShown)
  await press()
  await until(async () => await inPage('location.pathname') === '/download')
  seen.byHand = true

  update.failed = false
  const asked = []
  let answer = 1
  dialog.showMessageBox = async (_window, { message }) => { asked.push(message); return { response: answer } }

  // From the menu, before anything was fetched.
  const { look } = update
  update.ready = null
  update.look = async () => 'newest'
  await swarm.getNewest()
  seen.newest = [swarm.note, asked.length]
  await inPage("history.pushState(null, '', '/')")
  update.look = async () => 'failed'
  await swarm.getNewest()
  await until(async () => await inPage('location.pathname') === '/download')
  seen.failed = swarm.note
  update.look = async () => {
    seen.while = swarm.note
    update.ready = '1.12.99'
    return 'ready'
  }
  await swarm.getNewest()
  seen.fromMenu = asked.splice(0)
  update.look = look

  if (process.platform === 'linux') {
    // A computer that does not ask for the password.
    const { how } = update
    // There is no clipboard without a screen.
    let copied = ''
    clipboard.writeText = (text) => { copied = text }
    const { PATH } = process.env
    const bin = path.join(app.getPath('userData'), 'bin')
    fs.mkdirSync(bin)
    const pkexec = (code) => fs.writeFileSync(path.join(bin, 'pkexec'), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 })
    process.env.PATH = `${bin}:${PATH}`
    update.how = { file: 'Swarm-Browser.deb', asks: 'apt-get' }
    answer = 0
    pkexec(127)
    await swarm.getNewest()
    seen.refused = asked.splice(0)
    seen.command = copied === `sudo apt install '${update.path('Swarm-Browser.deb')}'`
    update.how = { file: 'Swarm-Browser.rpm', asks: 'dnf' }
    await swarm.getNewest()
    seen.dnf = copied === `sudo dnf install '${update.path('Swarm-Browser.rpm')}'`
    asked.splice(0)
    pkexec(126)
    await swarm.getNewest()
    seen.cancelled = asked.splice(0)
    process.env.PATH = PATH
    update.how = how
    answer = 1
  }
  await press()
  await until(() => asked.length === 1)
  seen.waits = !update.reopen
  answer = 0
  update.run = (file, { open }) => {
    console.log(`RESULT ${JSON.stringify({ ...seen, asked, installs: [path.basename(file), open] })}`)
    return { on() {}, unref() {} }
  }
  if (process.env.PICTURE) fs.writeFileSync(process.env.PICTURE, (await swarm.window.webContents.capturePage()).toPNG())
  // The window may be gone before it can answer. The result line says whether the app restarted.
  await press().catch(() => {})
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
