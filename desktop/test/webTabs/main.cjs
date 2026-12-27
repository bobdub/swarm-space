'use strict'

// Run by webTabs.test.cjs inside Electron. Every website here is answered by the test, so no network is needed.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { app, session, shell } = require('electron')

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-web-'))
app.setPath('userData', data)

const { APP_ORIGIN } = require('../../src/address.cjs')
const { SwarmWindow, connectLibrary } = require('../../src/browserWindow.cjs')
const { withLink } = require('../../src/links.cjs')
const { getLibrary } = require('../../src/library.cjs')
const { connectWeb } = require('../../src/webTabs.cjs')

const html = (body) => new Response(`<!doctype html>${body}`, { headers: { 'content-type': 'text/html' } })
const SWARM = `<title>app</title>app<script>
  addEventListener('swarm:open', (event) => { event.preventDefault(); history.pushState(null, '', event.detail) })
</script>`
const LINKS = `<title>Links</title><style>a{display:block;height:40px}</style><body style="margin:0">
  <a href="/next">Next</a><a href="https://other.example/" target="_blank">Other</a>
  <a href="https://swarm-space.lovable.app/wallet">SWARM</a><a href="mailto:a@example.com">Mail</a><a href="https://file.example/x" target="_blank">File</a>
  <a href="https://metamask.app.link/x">Wallet</a><a href="swarm://home/connect#peer-friend">Invite</a>`

async function reaches(what, look, expected) {
  let seen
  for (const end = Date.now() + 15_000; Date.now() < end; await new Promise((done) => setTimeout(done, 50))) {
    seen = await look()
    if (isDeepStrictEqual(seen, expected)) return
  }
  assert.deepEqual(seen, expected, what)
}

async function main() {
  const outside = []
  shell.openExternal = async (url) => { outside.push(url) }
  const ses = session.defaultSession
  ses.protocol.handle('https', () => html(SWARM))
  const web = connectWeb({ refuse: false })
  web.protocol.handle('https', ({ url }) => {
    const { host, pathname } = new URL(url)
    if (host === 'gone.example') return Response.error()
    if (host === 'file.example') return new Response('hello', { headers: { 'content-disposition': 'attachment; filename="x.txt"' } })
    if (host === 'links.example' && pathname === '/') return html(LINKS)
    return html(`<title>${host}${pathname}</title>here`)
  })
  web.on('will-download', (_event, item) => item.setSavePath(path.join(data, item.getFilename())))
  connectLibrary(web)

  const swarm = new SwarmWindow({ async watch() {} }, `${APP_ORIGIN}/`)
  const bar = (script) => swarm.window.webContents.executeJavaScript(script)
  const inSwarm = (script) => swarm.page.executeJavaScript(script)
  const type = (words) => bar(`document.getElementById("address").value = ${JSON.stringify(words)}; document.getElementById("form").requestSubmit()`)
  /** The tabs with the one in use marked, the address, and whether SWARM is on screen. */
  const shows = (what, tabs, address) => reaches(what, async () => (swarm.window.webContents.getURL() ? {
    tabs: await bar('[...document.querySelectorAll(".tab")].map((tab) => (tab.ariaSelected === "true" ? "*" : "") + tab.textContent)'),
    address: await bar('document.activeElement.id === "address" ? "typing" : document.getElementById("address").value'),
    swarm: swarm.view.getVisible()
  } : null), { tabs, address, swarm: address.startsWith('swarm:') })
  /** A real press on the link so many rows down. */
  const press = (row) => {
    for (const kind of ['mouseDown', 'mouseUp']) swarm.here.sendInputEvent({ type: kind, x: 20, y: row * 40 - 20, button: 'left', clickCount: 1 })
  }
  const painted = () => reaches('the links are drawn', () => swarm.here.executeJavaScript('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(document.links.length))))'), 7)

  await shows('start', ['*Home'], 'swarm://home')
  await inSwarm('window.mark = "same page"; localStorage.setItem("account", "secret"); 0')
  await type('links.example')
  await shows('a website', ['Home', '*Links'], 'https://links.example/')
  assert.notEqual(swarm.here, swarm.page)
  assert.equal(swarm.here.session, web)
  assert.notEqual(swarm.here.getOSProcessId(), swarm.page.getOSProcessId())
  assert.deepEqual(await swarm.here.executeJavaScript('[typeof swarmToolbar, typeof require, typeof process, navigator.userAgent.includes("Electron")]'), ['undefined', 'undefined', 'undefined', false])
  assert.equal(await swarm.here.executeJavaScript('navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "open", () => "refused")'), 'refused')

  await swarm.here.executeJavaScript(`location.href = 'https://swarm-space.lovable.app/terms'; 0`)
  assert.equal(await swarm.here.executeJavaScript(`!!window.open('https://other.example/')`), false, 'no window without a press')
  await shows('a website goes nowhere in SWARM by itself', ['Home', '*Links'], 'https://links.example/')
  assert.equal(await inSwarm('location.pathname'), '/')

  await painted()
  press(1)
  await shows('its own link', ['Home', '*links.example/next'], 'https://links.example/next')
  swarm.step(-1)
  await shows('Back in the website', ['Home', '*Links'], 'https://links.example/')
  await painted()
  press(2)
  await shows('a new window is a tab', ['Home', 'Links', '*other.example/'], 'https://other.example/')
  swarm.step(-1)
  await shows('Back closes it', ['Home', '*Links'], 'https://links.example/')
  await painted()
  press(4)
  await reaches('mail opens elsewhere', () => outside, ['mailto:a@example.com'])
  await painted()
  press(6)
  await reaches('a wallet opens elsewhere', () => outside, ['mailto:a@example.com', 'https://metamask.app.link/x'])
  await painted()
  press(5)
  await reaches('a file is saved', () => getLibrary().rows('downloads').map(({ title, state }) => [title, state]), [['x.txt', 'done']])
  await shows('and leaves no empty tab', ['Home', '*Links'], 'https://links.example/')
  await painted()
  press(3)
  await shows('SWARM, by a press', ['Home', 'Links', '*Wallet'], 'swarm://home/wallet')
  assert.equal(await inSwarm('window.mark'), 'same page')

  swarm.showTab(swarm.tabs.all[1])
  await painted()
  press(7)
  await shows('an invite, by a press', ['Home', 'Links', '*Connect', 'Wallet'], 'swarm://home/connect#peer-friend')
  swarm.closeTab()

  swarm.showTab(swarm.tabs.all[1])
  await shows('the website as it was', ['Home', '*Links', 'Wallet'], 'https://links.example/')
  swarm.toggleBookmark()
  assert.deepEqual(getLibrary().rows('bookmarks').map(({ title, address }) => [title, address]), [['links.example', 'https://links.example/']])
  swarm.open('/')
  await shows("Home is in SWARM's tab", ['Home', 'Links', '*Home'], 'swarm://home')
  outside.length = 0
  swarm.openWeb('https://metamask.app.link/x')
  assert.deepEqual(outside, ['https://metamask.app.link/x'])

  await type('gone.example')
  await reaches('a website that is not there says so', () => (swarm.web.page ? swarm.web.page.executeJavaScript('document.body.textContent.slice(0, 32)').catch(() => '') : ''), 'This website could not be opened.'.slice(0, 32))
  swarm.closeTab()
  await shows('back where it came from', ['Home', 'Links', '*Home'], 'swarm://home')

  // The next start has them again, with SWARM beneath.
  swarm.showTab(swarm.tabs.all[1])
  const saved = JSON.parse(fs.readFileSync(path.join(data, 'tabs.json'), 'utf8'))
  assert.deepEqual(saved, { paths: ['/', 'https://links.example/', '/'], active: 1 })
  const later = new SwarmWindow({ async watch() {} }, `${APP_ORIGIN}/`, { saved })
  await reaches('both are there', () => [later.web.page?.getURL(), later.page.getURL()], ['https://links.example/', `${APP_ORIGIN}/`])

  // Another program hands over an invite: the app's first page then, or a new tab in the window that is open.
  const invited = new SwarmWindow({ async watch() {} }, `${APP_ORIGIN}/`, { saved: withLink({ paths: ['/', '/wallet'], active: 0 }, '/connect#peer-friend') })
  await reaches('the invite is opened first', () => invited.page.getURL(), `${APP_ORIGIN}/connect#peer-friend`)
  assert.deepEqual(invited.tabs.all.map((tab) => tab.path), ['/', '/wallet', '/connect#peer-friend'])

  // Going on without a window ends every website.
  swarm.goOutOfSight()
  assert.equal(swarm.web.views.size, 0)

  connectWeb({ refuse: true })
  const careful = new SwarmWindow({ async watch() {} }, `${APP_ORIGIN}/`, { saved })
  assert.deepEqual(careful.tabs.all.map(({ path: at }) => at), ['/', '/'])
  careful.openWeb('https://links.example/')
  assert.equal(outside.at(-1), 'https://links.example/')
  console.log('RESULT true')
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
