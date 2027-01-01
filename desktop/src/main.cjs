'use strict'

const path = require('node:path')
const { app, BrowserWindow, Menu, session, shell, webContents } = require('electron')
const { APP_ORIGIN, isAppUrl, toAppUrl, isSystemLink, isAllowed, opensHere } = require('./address.cjs')
const { Connection } = require('./connection.cjs')
const { MintMeBridge } = require('./mintmeBridge.cjs')
const { LocalServices } = require('./localServices.cjs')
const { SignalingServers, findDoors } = require('./signalingServers.cjs')
const { NodeAccount } = require('./nodeAccount.cjs')
const { OsNode } = require('./osNode.cjs')
const { asks, becomeNode, isNode, again } = require('./nodeMode.cjs')
const { whenReplaced } = require('./replaced.cjs')
const { SharingService, followEngine } = require('./keepSharing.cjs')
const swarmos = require('./swarmosLink.cjs')
const { SwarmWindow, connectLibrary, connectSite, everyWindow, outOfSight, runningPage, showAnyWindow, windowOfPage } = require('./browserWindow.cjs')
const { getLibrary } = require('./library.cjs')
const { appMenu } = require('./menus.cjs')
const { SiteSandbox } = require('./siteSandbox.cjs')
const { connectWeb, isWebPage, isPrivatePage } = require('./webTabs.cjs')
const { getAppUpdate } = require('./appUpdate.cjs')
const { startNearby } = require('./nearby/index.cjs')
const { linkPlace, pathIn, withLink, registerLinks } = require('./links.cjs')
const { onLaterStart } = require('./oneApp.cjs')
const { PublishingDesk, DESK_ADDRESS } = require('./publishingDesk/index.cjs')
const { installScreenPicker } = require('./screenPicker/index.cjs')

const HOME = `${APP_ORIGIN}/`
const SMOKE_TEST = process.argv.includes('--smoke-test')
const SMOKE_TEST_MS = 60_000
/** The Windows installer starts the app with this (build/installer.nsh). */
const JUST_INSTALLED = '--installed'
/** An app that is left open looks for new versions this often. */
const LOOK_MS = 3 * 60 * 60 * 1000

/** SWARM's page only ever shows SWARM. Links to websites open in tabs of their own (webTabs.cjs), the rest in other programs. */
function guardNavigation(connection, sites, desk) {
  const leave = (url, opener, behind = false) => {
    if (opener && opensHere(url)) opener.openWeb(url, { behind })
    else if (isSystemLink(url)) shell.openExternal(url).catch(() => {})
  }
  app.on('web-contents-created', (_event, contents) => {
    if (isWebPage(contents)) return
    if (sites.watch(contents)) {
      connectSite(contents)
      return
    }
    // A private tab has rules of its own for where it goes (webTabs.cjs), and members' sites as SWARM's tab has them.
    if (isPrivatePage(contents)) return
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (url === DESK_ADDRESS) {
        if (isAppUrl(contents.getURL())) desk.show()
        return { action: 'deny' }
      }
      const page = toAppUrl(url)
      const opener = windowOfPage(contents)
      const beside = disposition === 'new-window'
      if (!page) leave(url, opener, disposition === 'background-tab')
      else if (!opener || (beside && disposition !== 'background-tab')) new SwarmWindow(connection, page)
      else opener.openTab(page.slice(APP_ORIGIN.length), { behind: disposition === 'background-tab' })
      return { action: 'deny' }
    })
    const keepInside = (event) => {
      if (!event.isMainFrame || isAppUrl(event.url)) return
      event.preventDefault()
      const page = toAppUrl(event.url)
      if (page) contents.loadURL(page).catch(() => {})
      else leave(event.url, windowOfPage(contents))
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

/** Opens the copy that came with the app and reports by exit code. */
async function smokeTest(connection) {
  const quit = (ok, why) => {
    console.log(`Smoke test ${ok ? 'passed' : 'failed'}: ${why}`)
    app.exit(ok ? 0 : 1)
  }
  setTimeout(() => quit(false, 'the page did not appear in time'), SMOKE_TEST_MS)
  if (!(await connection.look()).length) return quit(false, 'there is no copy of the site')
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

/** Keeps the app and its copy of the site up to date for as long as it is open. */
function stayUpToDate(connection, { showMenu }) {
  const update = getAppUpdate()
  update.onChange = () => {
    everyWindow((swarm) => swarm.tell())
    // The menu bar is built once, and names a version that is ready.
    showMenu()
  }
  connection.onSaved = (list) => everyWindow((swarm) => swarm.tellRelease(list))
  void update.look()
  setInterval(() => {
    void update.look()
    void connection.save()
  }, LOOK_MS)
}

/** Called by start.cjs once the app is ready and its address is settled. `links` holds what other programs asked for before that, and `wanted` whether a window. */
async function start({ links, wanted }) {
  const ses = session.defaultSession
  const servers = new SignalingServers(path.join(app.getPath('userData'), 'signaling-servers.json'))
  const nearby = SMOKE_TEST ? null : await startNearby(app, { isAppUrl, findDoors: () => findDoors(servers) })
  const desk = new PublishingDesk({ page: () => runningPage() })
  desk.openInSwarm = (place) => showAnyWindow(place)
  const node = new OsNode({
    origin: APP_ORIGIN,
    lives: path.join(app.getPath('appData'), 'swarmos-engine'),
    entries: () => webContents.getAllWebContents().filter((each) => isAppUrl(each.getURL()) && !isPrivatePage(each)).map(({ navigationHistory: pages }) =>
      Buffer.from(pages.getEntryAtIndex(pages.getActiveIndex())?.pageState ?? '', 'base64'))
  })
  followEngine({ has: () => node.hasAccount(), chosen: (choice) => { void node.ask('sharing', choice) } })
  const connection = new Connection(ses, {
    node,
    bundledDir: app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '../../dist'),
    savedDir: path.join(app.getPath('userData'), 'offline-copy'),
    version: app.getVersion(),
    services: new LocalServices({ 'mintme-bridge': new MintMeBridge({ origin: APP_ORIGIN }), signaling: nearby, 'publishing-desk': desk, account: node.without(new NodeAccount()), sharing: node.sharing(new SharingService(outOfSight)), node }),
    swarmos
  })
  guardPermissions(ses)
  // Without Chromium's own sandbox a member's site is one browser bug away from the computer.
  const refuse = app.commandLine.hasSwitch('no-sandbox')
  const sites = new SiteSandbox({ refuse })
  const sharesScreen = (each) => installScreenPicker(each, { isAppUrl, windowFor: (contents) => windowOfPage(contents)?.window ?? null })
  const web = connectWeb({ refuse, forPrivate: (each) => { sharesScreen(each); connectLibrary(each, { listed: false }) } })
  guardNavigation(connection, sites, desk)
  sharesScreen(ses)
  connectLibrary(ses)
  connectLibrary(web)
  const openWindow = (options) => new SwarmWindow(connection, HOME, options)
  const showMenu = () => Menu.setApplicationMenu(appMenu({ current: SwarmWindow.current, openWindow: () => openWindow() }))
  showMenu()

  if (SMOKE_TEST) return smokeTest(connection)

  onLaterStart((argv) => {
    const { node, window: asked } = asks(argv)
    if (node) becomeNode(runningPage())
    if (!asked) return
    const window = showAnyWindow(pathIn(argv))
    if (window && argv.includes(JUST_INSTALLED)) comeOut(window)
  })
  // A Mac hands links over this way.
  app.on('open-url', (event, link) => {
    event.preventDefault()
    showAnyWindow(linkPlace(link))
  })
  // Its sign in a Mac's Dock was pressed, also while it goes on without a window.
  app.on('activate', () => showAnyWindow())
  const { window } = openWindow({ saved: withLink(getLibrary().savedTabs(), pathIn([...process.argv, ...links])), standby: !wanted.window })
  registerLinks(app)
  if (process.argv.includes(JUST_INSTALLED)) comeOut(window)
  desk.start()
  // The Desk goes with the last window: alone it would keep the app from opening again.
  app.on('browser-window-created', (_event, each) => each.once('closed', () => setImmediate(() => { if (!runningPage()) desk.close() })))
  window.once('closed', () => setImmediate(() => { if (!runningPage()) desk.close() }))
  stayUpToDate(connection, { showMenu })
  whenReplaced({
    // The Desk and the small windows can stay open after the browser's own have gone.
    isFree: () => isNode() && outOfSight() && !desk.inUse
      && !BrowserWindow.getAllWindows().some((each) => each.isVisible() || each.isMinimized()),
    startAnew: () => {
      app.relaunch({ args: again({ show: false }) })
      app.quit()
    }
  })
}

app.on('window-all-closed', () => app.quit())

module.exports = { start }
