'use strict'

// Run by menus.test.cjs inside Electron: presses the right button where something can be typed, and takes Paste.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Menu, app, session } = require('electron')

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-paste-')))

const { APP_ORIGIN } = require('../../src/address.cjs')
const { SwarmWindow, connectLibrary, connectSite } = require('../../src/browserWindow.cjs')
const { SiteSandbox } = require('../../src/siteSandbox.cjs')

const FIELD = '<textarea style="position:fixed;left:0;top:0;width:200px;height:200px"></textarea>'
const SITE = `<!doctype html>${FIELD}<a href="https://example.com/" style="position:fixed;left:0;top:200px;width:200px;height:50px">link</a>`
const PAGE = `<!doctype html><title>app</title>${FIELD}
<webview partition="peer-sites" src="data:text/html,${encodeURIComponent(SITE)}" style="position:fixed;left:200px;top:0;width:300px;height:300px"></webview>`

/** Waits until something is there, however slow the machine. */
async function until(what, look) {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((done) => setTimeout(done, 50))) {
    const seen = await look()
    if (seen) return seen
  }
  assert.fail(`${what} did not come`)
}

async function main() {
  const ses = session.defaultSession
  ses.protocol.handle('https', () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }))
  connectLibrary(ses)
  const sites = new SiteSandbox()
  await sites.ready
  let site = null
  app.on('web-contents-created', (_event, contents) => {
    if (!sites.watch(contents)) return
    connectSite(contents)
    site = contents
  })
  // The menu is a window of the system's. What it would show is enough here.
  let menu = null
  Menu.prototype.popup = function () { menu = this }

  const swarm = new SwarmWindow({ async watch() {} }, `${APP_ORIGIN}/`)
  const bar = swarm.window.webContents
  const drawn = (contents, field) => until('the field', () =>
    contents?.getURL() && !contents.isLoading() && contents.executeJavaScript(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(!!document.querySelector('${field}')))))`))
  const press = (contents, x, y) => {
    menu = null
    for (const type of ['mouseDown', 'mouseUp']) contents.sendInputEvent({ type, x, y, button: 'right', clickCount: 1 })
  }
  /** Right-clicks a field, takes Paste, and tells what the menu had and what the field holds then. */
  const paste = async (contents, field) => {
    await drawn(contents, field)
    // A made-up press does not always take the focus along, as a real one does.
    await contents.executeJavaScript(`document.querySelector('${field}').focus()`)
    const [x, y] = await contents.executeJavaScript(
      `(({ x, y, width, height }) => [Math.round(x + width / 2), Math.round(y + height / 2)])(document.querySelector('${field}').getBoundingClientRect())`)
    // There is no clipboard without a screen.
    contents.paste = () => contents.executeJavaScript('document.activeElement.value = "garden"; 0')
    // Pressed once only: the menu of a second press could come late, over the next field.
    let came = false
    contents.once('context-menu', () => { came = true })
    press(contents, x, y)
    const shown = await until('the menu', () => menu)
    assert.ok(came, 'the menu is that of this field')
    shown.items.find(({ label }) => label === 'Paste').click()
    const text = await until('the text', () => contents.executeJavaScript(
      `(({ value }) => value.includes('garden') && value)(document.querySelector('${field}'))`))
    return { menu: shown.items.map(({ label }) => label), text }
  }

  // Before anything is typed: a site takes the focus when it comes.
  await until('the site', () => site)
  await drawn(site, 'textarea')
  const address = await paste(bar, '#address')
  const page = await paste(swarm.page, 'textarea')
  const inSite = await paste(site, 'textarea')
  // Without the focus on the site a real Paste reaches nothing.
  assert.equal(await swarm.page.executeJavaScript('document.activeElement.localName'), 'webview')
  const asked = new Promise((done) => site.once('context-menu', (_event, { linkURL }) => done(linkURL)))
  press(site, 20, 220)
  assert.equal(await asked, 'https://example.com/')
  console.log(`RESULT ${JSON.stringify({ address, page, site: inSite, siteLink: menu && menu.items.map(({ label }) => label) })}`)
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
