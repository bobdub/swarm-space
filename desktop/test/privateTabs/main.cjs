'use strict'

// Run by privateTabs.test.cjs inside Electron. SWARM and every website here are answered by the test, so no network is needed.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { app, session, shell } = require('electron')

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-private-'))
app.setPath('userData', data)

const { APP_ORIGIN } = require('../../src/address.cjs')
const { SwarmWindow, connectLibrary, windowOfPage } = require('../../src/browserWindow.cjs')
const { getLibrary } = require('../../src/library.cjs')
const { connectWeb, isPrivatePage, isWebPage } = require('../../src/webTabs.cjs')

const html = (body) => new Response(`<!doctype html>${body}`, { headers: { 'content-type': 'text/html' } })
/** SWARM, as far as the window cares: it has a router, and says who is signed in on this device. */
const SWARM = `<title>app</title><style>a{display:block;height:40px}</style><body style="margin:0">
  <a href="https://links.example/" target="_blank">Website</a><a href="/wallet" target="_blank">Wallet</a>
  <script>
  addEventListener('swarm:open', (event) => { event.preventDefault(); history.pushState(null, '', event.detail) })
  </script>`
const LINKS = `<title>Links</title><style>a{display:block;height:40px}</style><body style="margin:0">
  <a href="https://other.example/" target="_blank">Other</a><a href="https://swarm-space.lovable.app/wallet">SWARM</a>
  <a href="https://file.example/x" target="_blank">File</a>`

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
  const answer = ({ url }) => {
    const { origin, host, pathname } = new URL(url)
    if (origin === APP_ORIGIN) return html(SWARM)
    if (host === 'file.example') return new Response('hello', { headers: { 'content-disposition': 'attachment; filename="x.txt"' } })
    if (host === 'links.example' && pathname === '/') return html(LINKS)
    return html(`<title>${host}${pathname}</title>here`)
  }
  const ses = session.defaultSession
  ses.protocol.handle('https', answer)
  const privates = []
  const forPrivate = (each) => {
    privates.push(each)
    each.protocol.handle('https', answer)
    each.on('will-download', (_event, item) => item.setSavePath(path.join(data, item.getFilename())))
    connectLibrary(each, { listed: false })
  }
  const web = connectWeb({ refuse: false, forPrivate })
  web.protocol.handle('https', answer)

  /** Which pages asked to be answered as SWARM's, and on which terms. */
  const watched = []
  const connection = { async watch(page, terms) { watched.push([page, terms]) } }
  const swarm = new SwarmWindow(connection, `${APP_ORIGIN}/`)
  const bar = (script) => swarm.window.webContents.executeJavaScript(script)
  const inSwarm = (script) => swarm.page.executeJavaScript(script)
  const type = (words) => bar(`document.getElementById("address").value = ${JSON.stringify(words)}; document.getElementById("form").requestSubmit()`)
  /** The tabs with the one in use marked and private ones in brackets, the address, and whether the bar says Private. */
  const shows = (what, tabs, address, isPrivate = true) => reaches(what, async () => (swarm.window.webContents.getURL() ? {
    tabs: await bar('[...document.querySelectorAll(".tab")].map((tab) => (tab.ariaSelected === "true" ? "*" : "") + (tab.classList.contains("private") ? `[${tab.textContent}]` : tab.textContent))'),
    address: await bar('document.activeElement.id === "address" ? "typing" : document.getElementById("address").value'),
    private: await bar('!document.getElementById("private").hidden')
  } : null), { tabs, address, private: isPrivate })
  const press = (row) => {
    for (const kind of ['mouseDown', 'mouseUp']) swarm.here.sendInputEvent({ type: kind, x: 20, y: row * 40 - 20, button: 'left', clickCount: 1 })
  }
  const painted = (links) => reaches('the links are drawn', () => swarm.here.executeJavaScript('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(document.links.length))))'), links)
  const stored = (page) => page.executeJavaScript('localStorage.getItem("account")')

  await shows('start', ['*Home'], 'swarm://home', false)
  await inSwarm('window.mark = "same page"; localStorage.setItem("account", "mine"); document.cookie = "who=me; max-age=600"; 0')

  // A private tab is SWARM again, as nobody.
  await bar('document.getElementById("newprivate").click()')
  await shows('a private tab', ['Home', '*[New tab]'], 'swarm://home/new-tab')
  const first = swarm.tabs.active
  const page = swarm.here
  assert.notEqual(page, swarm.page)
  assert.equal(page.session, privates[0])
  assert.notEqual(page.session, ses)
  assert.notEqual(page.session, web)
  assert.equal(page.session.isPersistent(), false, 'nothing of it is written to the disk')
  assert.equal(isPrivatePage(page) && !isWebPage(page), true)
  assert.equal(windowOfPage(page), swarm, 'so that it can share the screen from this window')
  assert.equal(watched.at(-1)[0], page, 'SWARM is answered from this device there too')
  assert.notEqual(page.getOSProcessId(), swarm.page.getOSProcessId())
  assert.deepEqual(await page.executeJavaScript('[typeof swarmToolbar, typeof require, typeof process, navigator.userAgent.includes("Electron")]'), ['undefined', 'undefined', 'undefined', false])
  assert.deepEqual(await page.executeJavaScript('[localStorage.getItem("account"), document.cookie]'), [null, ''], 'the account is not there')
  await page.executeJavaScript('window.mark = "private page"; localStorage.setItem("account", "throwaway"); document.cookie = "who=nobody; max-age=600"; 0')
  await reaches('it keeps what it is given while it is open', async () => (await page.session.cookies.get({})).map(({ value }) => value), ['nobody'])
  assert.equal(await stored(swarm.page), 'mine')

  // Its pages of SWARM go through its own router, and never move the member's own page.
  await type('home/wallet')
  await shows('a page of SWARM, privately', ['Home', '*[Wallet]'], 'swarm://home/wallet')
  assert.equal(await page.executeJavaScript('window.mark'), 'private page')
  assert.equal(await inSwarm('location.pathname + window.mark'), '/same page')
  swarm.open('/settings')
  await shows('Settings from the menu stays private', ['Home', '*[Settings]'], 'swarm://home/settings')
  assert.equal(await inSwarm('location.pathname'), '/')
  // A bookmark opened "behind" stays in the private tab too, and never becomes an ordinary tab.
  getLibrary().toggleBookmark('/explore')
  swarm.togglePanel('bookmarks')
  swarm.openRow({ key: '/explore', behind: true })
  await shows('a bookmark opened behind', ['Home', '*[Explore]'], 'swarm://home/explore')
  swarm.togglePanel('bookmarks')
  swarm.step(-1)
  swarm.step(-1)
  await shows('Back', ['Home', '*[Wallet]'], 'swarm://home/wallet')

  // A website that SWARM opens shares the session, in a tab of its own, and SWARM goes on.
  await painted(2)
  press(1)
  await shows('a website from private SWARM', ['Home', '[Wallet]', '*[Links]'], 'https://links.example/')
  const site = swarm.here
  assert.equal(site.session, page.session)
  assert.equal(await site.executeJavaScript('!!window.opener'), false, 'the website has no line to SWARM')
  assert.equal(await page.executeJavaScript('window.mark'), 'private page')
  // By itself a website goes nowhere in SWARM, and is not answered as SWARM.
  await site.executeJavaScript(`location.href = '${APP_ORIGIN}/wallet'; 0`)
  assert.equal(await site.executeJavaScript(`!!window.open('https://other.example/')`), false, 'no window without a press')
  await shows('a website goes nowhere by itself', ['Home', '[Wallet]', '*[Links]'], 'https://links.example/')
  const [, terms] = watched.find(([each]) => each === site)
  assert.deepEqual([terms.only('Document'), terms.only('Script'), terms.only('XHR')], [true, false, false], 'a website gets none of SWARM\'s files')
  assert.deepEqual(watched.find(([each]) => each === page)[1].only('Script'), true)

  // SWARM runs once in a session: a link to it goes to the tab where it runs.
  await painted(3)
  press(2)
  await shows('SWARM from a private website', ['Home', '*[Wallet]', '[Links]'], 'swarm://home/wallet')
  assert.equal(await page.executeJavaScript('window.mark'), 'private page')
  assert.equal(await inSwarm('location.pathname'), '/')
  await painted(2)
  const steps = page.navigationHistory.length()
  press(2)
  await reaches('a new tab for SWARM is a step in the same tab', () => page.navigationHistory.length(), steps + 1)
  await shows('and no tab more', ['Home', '*[Wallet]', '[Links]'], 'swarm://home/wallet')

  swarm.showTab(swarm.tabs.all[2])
  await shows('the website again', ['Home', '[Wallet]', '*[Links]'], 'https://links.example/')

  // What it saves is on the computer, but on no list, and it leaves no history.
  await painted(3)
  press(3)
  await reaches('a file is saved', () => fs.existsSync(path.join(data, 'x.txt')), true)
  await shows('and leaves no empty tab', ['Home', '[Wallet]', '*[Links]'], 'https://links.example/')
  assert.deepEqual(getLibrary().rows('downloads'), [])
  assert.deepEqual(getLibrary().rows('history').map(({ address }) => address), ['swarm://home'])
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'tabs.json'), 'utf8')), { paths: ['/'], active: 0 })

  // A second private tab is somebody else again.
  swarm.newPrivateTab()
  await shows('another private tab', ['Home', '[Wallet]', '[Links]', '*[New tab]'], 'swarm://home/new-tab')
  const second = swarm.here
  assert.notEqual(second.session, page.session)
  assert.equal(await stored(second), null)
  await type('other.example')
  await shows('a website typed in a private tab stays in it', ['Home', '[Wallet]', '[Links]', '*[other.example/]'], 'https://other.example/')
  assert.equal(swarm.here, second)
  assert.equal(await second.executeJavaScript('document.cookie'), '')
  swarm.closeTab()
  assert.equal(isPrivatePage(second), false, 'its session is forgotten')

  // Closing the last tab of a session forgets what it held; an ordinary tab is as it was.
  swarm.showTab(swarm.tabs.all[0])
  await shows("the member's own tab", ['*Home', '[Wallet]', '[Links]'], 'swarm://home', false)
  assert.equal(await inSwarm('window.mark + localStorage.getItem("account") + document.cookie'), 'same pagemineWho=me'.replace('W', 'w'))
  swarm.closeTab(swarm.tabs.all[2])
  assert.equal(isPrivatePage(page), true, 'one tab of the session is still open')
  const kept = page.session
  swarm.closeTab(first)
  assert.equal(swarm.reopenTab() ?? swarm.tabs.all.length, 1, 'a private tab does not come back')
  await reaches('all it held is gone', async () => (await kept.cookies.get({})).length, 0)
  swarm.openTab('/new-tab', { private: first.private })
  await shows('the same name starts empty', ['Home', '*[New tab]'], 'swarm://home/new-tab')
  await reaches('nothing is left', () => stored(swarm.here), null)

  // Going on without a window ends every private tab.
  swarm.goOutOfSight()
  assert.deepEqual(swarm.tabs.all.map((tab) => [tab.path, tab.private]), [['/', null]])
  assert.equal(swarm.web.views.size, 0)

  // Where websites can't be kept apart, there are no private tabs.
  connectWeb({ refuse: true, forPrivate })
  const careful = new SwarmWindow(connection, `${APP_ORIGIN}/`)
  careful.newPrivateTab()
  assert.deepEqual(careful.tabs.all.map((tab) => tab.private), [null])
  console.log('RESULT true')
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
