'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, Menu, session, shell } = require('electron')
const { APP_ORIGIN, isAppUrl, toAppUrl, isSystemLink, isAllowed } = require('./address.cjs')
const { Connection } = require('./connection.cjs')
const { SwarmWindow, connectLibrary, showAnyWindow, windowOfPage } = require('./browserWindow.cjs')
const { getLibrary } = require('./library.cjs')
const { appMenu } = require('./menus.cjs')
const { SiteSandbox } = require('./siteSandbox.cjs')
const { startNearby } = require('./nearby/index.cjs')
const { installScreenPicker } = require('./screenPicker/index.cjs')

const HOME = `${APP_ORIGIN}/`
const SMOKE_TEST = process.argv.includes('--smoke-test')
const SMOKE_TEST_MS = 60_000
/** The Windows installer starts the app with this (build/installer.nsh). */
const JUST_INSTALLED = '--installed'

// A test must never touch a member's account.
if (SMOKE_TEST) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-smoke-')))

// Embedded players and some hosts turn away browsers they don't know.
app.userAgentFallback = app.userAgentFallback.replace(/ (swarm-browser|SwarmBrowser|Electron)\/\S+/g, '')

/** The window only ever shows SWARM; every other link opens in the person's browser. */
function guardNavigation(connection, sites) {
  const leave = (url) => {
    if (isSystemLink(url)) shell.openExternal(url).catch(() => {})
  }
  app.on('web-contents-created', (_event, contents) => {
    if (sites.watch(contents)) return
    contents.setWindowOpenHandler(({ url, disposition }) => {
      const page = toAppUrl(url)
      const opener = windowOfPage(contents)
      // A page being written stays on screen, with what it became in a window beside it (openLiveSite.ts).
      const beside = disposition === 'new-window' || new URL(contents.getURL()).pathname.startsWith('/sites/edit')
      if (!page) leave(url)
      else if (!opener || (beside && disposition !== 'background-tab')) new SwarmWindow(connection, page)
      else opener.openTab(page.slice(APP_ORIGIN.length), { behind: disposition === 'background-tab' })
      return { action: 'deny' }
    })
    const keepInside = (event) => {
      if (!event.isMainFrame || isAppUrl(event.url)) return
      event.preventDefault()
      const page = toAppUrl(event.url)
      if (page) contents.loadURL(page).catch(() => {})
      else leave(event.url)
    }
    contents.on('will-navigate', keepInside)
    contents.on('will-redirect', keepInside)
  })
}

function guardPermissions(ses) {
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(isAllowed(permission, contents.getURL(), details.requestingUrl))
  })
  ses.setPermissionCheckHandler((contents, permission, origin) =>
    isAllowed(permission, contents ? contents.getURL() : origin, origin))
}

/** Loads the copy that came with the app, without the network, and reports by exit code. */
async function smokeTest(connection) {
  const quit = (ok, why) => {
    console.log(`Smoke test ${ok ? 'passed' : 'failed'}: ${why}`)
    app.exit(ok ? 0 : 1)
  }
  setTimeout(() => quit(false, 'the page did not appear in time'), SMOKE_TEST_MS)
  if (!await connection.goOffline({ forced: true })) return quit(false, 'there is no offline copy')
  const { page } = new SwarmWindow(connection, HOME, { show: false })
  const look = async () => {
    const text = await page
      .executeJavaScript('document.getElementById("root")?.innerText ?? ""')
      .catch(() => '')
    if (text.trim().length > 40) quit(true, JSON.stringify(text.trim().slice(0, 80)))
    else setTimeout(look, 500)
  }
  await look()
}

/**
 * Puts a window above all others once, without keeping it there. Windows opens it
 * behind the window in use when the person did something else while installing.
 */
function comeOut(window) {
  window.setAlwaysOnTop(true)
  setTimeout(() => { if (!window.isDestroyed()) window.setAlwaysOnTop(false) }, 1500)
}

async function start() {
  await app.whenReady()
  const ses = session.defaultSession
  const connection = new Connection(ses, {
    bundledDir: app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '../../dist'),
    savedDir: path.join(app.getPath('userData'), 'offline-copy')
  })
  guardPermissions(ses)
  // Without Chromium's own sandbox a member's site is one browser bug away from the computer.
  const sites = new SiteSandbox({ refuse: app.commandLine.hasSwitch('no-sandbox') })
  guardNavigation(connection, sites)
  installScreenPicker(ses, { isAppUrl, windowFor: (contents) => windowOfPage(contents)?.window ?? null })
  connectLibrary(ses)
  const openWindow = (options) => new SwarmWindow(connection, HOME, options)
  Menu.setApplicationMenu(appMenu({ current: SwarmWindow.current, openWindow: () => openWindow() }))

  if (SMOKE_TEST) return smokeTest(connection)
  await startNearby(app, { isAppUrl })

  app.on('second-instance', (_event, argv) => {
    const window = showAnyWindow()
    if (window && argv.includes(JUST_INSTALLED)) comeOut(window)
  })
  const { window } = openWindow({ saved: getLibrary().savedTabs() })
  if (process.argv.includes(JUST_INSTALLED)) comeOut(window)
}

app.on('window-all-closed', () => app.quit())

// Two copies at once would fight over the same stored account.
if (SMOKE_TEST || app.requestSingleInstanceLock()) {
  start().catch((error) => {
    console.error(error)
    app.exit(1)
  })
} else {
  app.quit()
}
