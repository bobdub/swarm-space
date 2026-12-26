'use strict'

// Run by tabs.test.cjs inside Electron, with a small page that has SWARM's router event and a game that ends when its page goes elsewhere.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { app, dialog, session } = require('electron')

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-tabs-'))
app.setPath('userData', data)

const { APP_ORIGIN } = require('../../src/address.cjs')
const { SwarmWindow, connectLibrary } = require('../../src/browserWindow.cjs')
const { getLibrary } = require('../../src/library.cjs')

const PAGE = `<!doctype html><title>app</title><body>app<script>
  const room = () => /^\\/roleplay/.test(location.pathname)
  window.call = room()
  addEventListener('swarm:open', (event) => {
    event.preventDefault()
    const same = event.detail === location.pathname + location.search
    history[same ? 'replaceState' : 'pushState'](null, '', event.detail)
    window.call = room()
  })
</script>`

/** Waits until something is so, however slow the machine, and fails with what it was instead. */
async function reaches(what, look, expected) {
  let seen
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((done) => setTimeout(done, 50))) {
    seen = await look()
    if (isDeepStrictEqual(seen, expected)) return
  }
  assert.deepEqual(seen, expected, what)
}

async function main() {
  const ses = session.defaultSession
  ses.protocol.handle('https', () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }))
  ses.on('will-download', (_event, item) => item.setSavePath(path.join(data, item.getFilename())))
  connectLibrary(ses)

  const connection = { watch() {}, offline: false }
  const swarm = new SwarmWindow(connection, `${APP_ORIGIN}/`)
  const bar = (script) => swarm.window.webContents.executeJavaScript(script)
  const inPage = (script, { page } = swarm) => page.executeJavaScript(script)
  const press = (selector) => bar(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const tab = (number) => press(`.tab:nth-child(${number})`)
  const rows = () => bar('[...document.querySelectorAll("#rows b")].map((row) => row.textContent)')
  const starIs = () => bar('document.getElementById("star").ariaPressed === "true"')
  const calls = () => Promise.all(swarm.pages.map((each) => inPage('window.call', each)))
  /** What the toolbar draws, the tab in use with a star, and where the page really is. */
  const shows = (what, at, tabs, { page, window } = swarm) => reaches(what, async () => {
    // Electron crashes when a script is run before there is a page.
    if (!page.getURL() || !window.webContents.getURL()) return 'nothing yet'
    return {
      at: await page.executeJavaScript('location.pathname + location.search'),
      tabs: await window.webContents.executeJavaScript(
        '[...document.querySelectorAll(".tab")].map((tab) => (tab.ariaSelected === "true" ? "*" : "") + tab.textContent)')
    }
  }, { at, tabs })

  await shows('start', '/', ['*Home'])
  await inPage('window.mark = "same page"; 0')
  await press('#newtab')
  await shows('+', '/new-tab', ['Home', '*New tab'])
  await bar('document.getElementById("address").value = "garden"; document.getElementById("form").requestSubmit()')
  await shows('an address', '/sites/garden', ['Home', '*garden'])
  await tab(1)
  await shows('another tab', '/', ['*Home', 'garden'])
  assert.equal(swarm.pages.length, 1)
  assert.equal(await inPage('window.mark'), 'same page')
  await tab(2)
  await shows('back in the second tab', '/sites/garden', ['Home', '*garden'])
  await press('#back')
  await shows('Back', '/new-tab', ['Home', '*New tab'])
  await press('#home')
  await shows('two tabs at one address', '/', ['Home', '*Home'])
  // Going between them must not mix up where each has been.
  await tab(1)
  await shows('the first of them', '/', ['*Home', 'Home'])
  await tab(2)
  await shows('the second of them', '/', ['Home', '*Home'])
  swarm.openTab('/explore', { behind: true })
  await shows('a tab behind', '/', ['Home', '*Home', 'Explore'])
  swarm.openTab('/wallet')
  await shows('a link in a tab', '/wallet', ['Home', 'Home', '*Wallet', 'Explore'])
  await press('.tab:nth-child(4) button')
  await shows('a tab closed behind', '/wallet', ['Home', 'Home', '*Wallet'])
  await tab(2)
  await shows('its neighbour', '/', ['Home', '*Home', 'Wallet'])
  swarm.reopenTab()
  await shows('a tab brought back', '/explore', ['Home', 'Home', '*Explore', 'Wallet'])

  await tab(1)
  await shows('the first tab', '/', ['*Home', 'Home', 'Explore', 'Wallet'])
  swarm.openTab('/roleplay')
  await shows('a game', '/roleplay', ['Home', '*Roleplay', 'Home', 'Explore', 'Wallet'])
  await tab(1)
  await shows('beside a game', '/', ['*Home', 'Roleplay', 'Home', 'Explore', 'Wallet'])
  await reaches('the game goes on', calls, [true, false])
  await tab(2)
  await shows('the game again', '/roleplay', ['Home', '*Roleplay', 'Home', 'Explore', 'Wallet'])
  // A meeting can't have the peers too: stay in the game, then leave it.
  const answers = [1, 0]
  dialog.showMessageBox = async () => ({ response: answers.shift() })
  swarm.openTab('/meetings/tea/peer-1')
  await reaches('asked once', () => answers.length, 1)
  await shows('stayed in the game', '/roleplay', ['Home', '*Roleplay', 'Meeting: tea', 'Home', 'Explore', 'Wallet'])
  await reaches('only the game', calls, [true])
  await tab(3)
  await reaches('asked again', () => answers.length, 0)
  await shows('left the game', '/meetings/tea/peer-1', ['Home', 'Roleplay', '*Meeting: tea', 'Home', 'Explore', 'Wallet'])
  await reaches('only the meeting', calls, [false])
  await press('.tab:nth-child(3) button')
  await shows('the meeting closed', '/', ['Home', 'Roleplay', '*Home', 'Explore', 'Wallet'])
  await tab(2)
  await shows('a game once more', '/roleplay', ['Home', '*Roleplay', 'Home', 'Explore', 'Wallet'])
  await press('.tab:nth-child(2) button')
  await shows('the game closed', '/', ['Home', '*Home', 'Explore', 'Wallet'])
  assert.equal(swarm.pages.length, 1)

  await tab(4)
  await shows('a page to keep', '/wallet', ['Home', 'Home', 'Explore', '*Wallet'])
  await press('#star')
  await press('#lists')
  await reaches('its star', starIs, true)
  await reaches('bookmarks', rows, ['Wallet'])
  await press('#rows .small')
  await reaches('its star is off', starIs, false)
  await tab(1)
  await shows('home', '/', ['*Home', 'Home', 'Explore', 'Wallet'])
  await tab(3)
  await shows('explore', '/explore', ['Home', 'Home', '*Explore', 'Wallet'])
  await press('[data-panel=history]')
  await reaches('history', async () => (await rows()).slice(0, 2), ['Explore', 'Home'])
  await tab(1)
  await shows('home again', '/', ['*Home', 'Home', 'Explore', 'Wallet'])
  await bar('[...document.querySelectorAll("#rows .row")].find((row) => row.textContent.startsWith("Explore")).click()')
  await shows('from history', '/explore', ['*Explore', 'Home', 'Explore', 'Wallet'])
  const width = () => swarm.window.getContentBounds().width - swarm.view.getBounds().width
  swarm.window.setContentSize(1200, 800)
  await reaches('the panel beside the page', width, 340)
  swarm.window.setContentSize(600, 800)
  await reaches('the panel over the page', () => swarm.view.getBounds().width, 0)
  swarm.step(-1)
  await shows('Back from history', '/', ['*Home', 'Home', 'Explore', 'Wallet'])
  await tab(3)
  await shows('the tab to return to', '/explore', ['Home', 'Home', '*Explore', 'Wallet'])

  await inPage(`{ const link = document.createElement('a'); link.download = 'notes.txt'; link.href = URL.createObjectURL(new Blob(['hello'])); link.click() }`)
  await reaches('a download', () => getLibrary().rows('downloads').map(({ title, state }) => [title, state]), [['notes.txt', 'done']])
  assert.ok(!JSON.stringify(getLibrary().rows('downloads')).includes(path.basename(data)), 'the toolbar is not told where files are')
  await press('[data-panel=downloads]')
  await reaches('the download in the panel', rows, ['notes.txt'])
  await press('#clear')
  await reaches('the list is empty', () => getLibrary().downloads.length, 0)
  assert.equal(fs.readFileSync(path.join(data, 'notes.txt'), 'utf8'), 'hello', 'the file stays')
  assert.deepEqual(await inPage('[typeof swarmToolbar, typeof require]'), ['undefined', 'undefined'])

  const saved = { paths: ['/', '/', '/explore', '/wallet'], active: 2 }
  await reaches('saved tabs', () => JSON.parse(fs.readFileSync(path.join(data, 'tabs.json'), 'utf8')), saved)
  const later = new SwarmWindow(connection, `${APP_ORIGIN}/`, { saved: getLibrary().savedTabs() ?? saved })
  await shows('the next start', '/explore', ['Home', 'Home', '*Explore', 'Wallet'], later)
  later.closeTab()
  await shows('three left', '/wallet', ['Home', 'Home', '*Wallet'], later)
  later.closeTab()
  await shows('two left', '/', ['Home', '*Home'], later)
  later.closeTab()
  await shows('one left', '/', ['*Home'], later)
  later.closeTab()
  await reaches('the last tab closes the window', () => later.window.isDestroyed(), true)
  console.log('RESULT true')
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
