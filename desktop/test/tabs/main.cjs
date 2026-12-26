'use strict'

// Run by tabs.test.cjs inside Electron, with a small page that has SWARM's router event and a meeting that ends when its page goes elsewhere.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, dialog, session } = require('electron')

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-tabs-'))
app.setPath('userData', data)

const { APP_ORIGIN } = require('../../src/address.cjs')
const { SwarmWindow, connectLibrary } = require('../../src/browserWindow.cjs')
const { getLibrary } = require('../../src/library.cjs')

const PAGE = `<!doctype html><title>app</title><body>app<script>
  const room = () => /^\\/(meetings\\/|roleplay)/.test(location.pathname)
  window.call = room()
  addEventListener('swarm:open', (event) => {
    event.preventDefault()
    const same = event.detail === location.pathname + location.search
    history[same ? 'replaceState' : 'pushState'](null, '', event.detail)
    window.call = room()
  })
</script>`

const wait = (ms) => new Promise((done) => setTimeout(done, ms))

async function main() {
  const ses = session.defaultSession
  ses.protocol.handle('https', () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }))
  ses.on('will-download', (_event, item) => item.setSavePath(path.join(data, item.getFilename())))
  connectLibrary(ses)

  const connection = { watch() {}, offline: false }
  const swarm = new SwarmWindow(connection, `${APP_ORIGIN}/`)
  const bar = (script) => swarm.window.webContents.executeJavaScript(script)
  const inPage = (script, { page } = swarm) => page.executeJavaScript(script)
  /** What the toolbar draws, the tab in use with a star, and where the page really is. */
  const look = async (window = swarm) => {
    await wait(400)
    const tabs = await window.window.webContents.executeJavaScript(
      '[...document.querySelectorAll(".tab")].map((tab) => (tab.ariaSelected === "true" ? "*" : "") + tab.textContent)')
    return { tabs, at: await window.page.executeJavaScript('location.pathname + location.search') }
  }
  const press = (selector) => bar(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const tab = (number) => press(`.tab:nth-child(${number})`)

  await wait(1500)
  const seen = { start: await look() }
  await inPage('window.mark = "same page"; 0')
  await press('#newtab')
  seen.plus = await look()
  await bar('document.getElementById("address").value = "garden"; document.getElementById("form").requestSubmit()')
  seen.typed = await look()
  await tab(1)
  seen.switched = await look()
  seen.onePage = [swarm.pages.length, await inPage('window.mark === "same page"')]
  await tab(2)
  await look()
  await press('#back')
  seen.back = await look()
  await press('#home')
  seen.sameAddress = await look()
  // Two tabs at one address: going between them must not mix up where each has been.
  await tab(1)
  await look()
  await tab(2)
  await look()
  swarm.openTab('/explore', { behind: true })
  seen.behind = await look()
  swarm.openTab('/wallet')
  seen.linked = await look()
  await press('.tab:nth-child(4) button')
  await tab(2)
  seen.closed = await look()
  swarm.reopenTab()
  seen.reopened = await look()

  await tab(1)
  await look()
  swarm.openTab('/meetings/tea/peer-1')
  await look()
  await tab(1)
  await wait(1000)
  seen.meeting = { pages: swarm.pages.length, calls: await Promise.all(swarm.pages.map((each) => inPage('window.call', each))), ...await look() }
  await tab(2)
  seen.meetingAgain = { at: (await look()).at, call: await inPage('window.call') }
  // A second room can't have the peers too: stay in the first, then leave it.
  const answers = [1, 0]
  dialog.showMessageBox = async () => ({ response: answers.shift() })
  const rooms = async () => ({ at: (await look()).at, calls: await Promise.all(swarm.pages.map((each) => inPage('window.call', each))) })
  swarm.openTab('/roleplay')
  await wait(1500)
  seen.stayed = await rooms()
  await tab(3)
  await wait(1500)
  seen.left = { ...await rooms(), asked: 2 - answers.length }
  await press('.tab:nth-child(3) button')
  await look()
  await tab(2)
  await look()
  await press('.tab:nth-child(2) button')
  seen.meetingClosed = { ...await look(), pages: swarm.pages.length }

  await tab(4)
  await look()
  await press('#star')
  await press('#lists')
  await wait(300)
  const starred = [await bar('document.getElementById("star").ariaPressed === "true"'), await bar('[...document.querySelectorAll("#rows b")].map((row) => row.textContent)')]
  await press('#rows .small')
  await wait(200)
  seen.starred = [...starred, await bar('document.getElementById("star").ariaPressed === "true"')]
  await tab(1)
  await look()
  await tab(3)
  await look()
  await press('[data-panel=history]')
  await wait(300)
  seen.history = (await bar('[...document.querySelectorAll("#rows b")].map((row) => row.textContent)')).slice(0, 2)
  await tab(1)
  await look()
  await bar('[...document.querySelectorAll("#rows .row")].find((row) => row.textContent.startsWith("Explore")).click()')
  seen.fromHistory = (await look()).at
  swarm.window.setContentSize(1200, 800)
  await wait(300)
  const beside = 1200 - swarm.view.getBounds().width
  swarm.window.setContentSize(600, 800)
  await wait(300)
  seen.panel = [beside, swarm.view.getBounds().width]
  swarm.step(-1)
  await tab(3)
  await look()

  await inPage(`{ const link = document.createElement('a'); link.download = 'notes.txt'; link.href = URL.createObjectURL(new Blob(['hello'])); link.click() }`)
  await wait(800)
  const [row] = getLibrary().rows('downloads')
  seen.download = [row?.title, row?.state, JSON.stringify(row ?? '').includes(path.basename(data))]
  await press('[data-panel=downloads]')
  await wait(200)
  await press('#clear')
  await wait(200)
  seen.fileKept = getLibrary().downloads.length === 0 && fs.readFileSync(path.join(data, 'notes.txt'), 'utf8') === 'hello'
  seen.pageKnows = await inPage('[typeof swarmToolbar, typeof require]')

  seen.saved = JSON.parse(fs.readFileSync(path.join(data, 'tabs.json'), 'utf8'))
  const later = new SwarmWindow(connection, `${APP_ORIGIN}/`, { saved: getLibrary().savedTabs() ?? seen.saved })
  await wait(1500)
  seen.restored = await look(later)
  for (let left = 0; left < 4; left++) {
    later.closeTab()
    await wait(300)
  }
  seen.lastTab = later.window.isDestroyed()
  console.log(`RESULT ${JSON.stringify(seen)}`)
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
