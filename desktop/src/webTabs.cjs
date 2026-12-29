'use strict'

const { WebContentsView, app, session, shell } = require('electron')
const { APP_ORIGIN, isAllowed, isAppUrl, isSystemLink, isWeb, opensHere, toAppUrl } = require('./address.cjs')
const { linkPath } = require('./links.cjs')

/** Kept on disk, so websites stay signed in, and apart from the session that holds the account. */
const PARTITION = 'persist:web'
/** What a website may use without being asked about. The rest, such as camera, place and starting other programs, is refused. */
const PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write'])
/** A tab that was just opened by a website and has not said where it goes. */
const BLANK = 'about:blank'
/** As long as Chromium lets a press count for what a page does. */
const PRESS_MS = 5000
const PRESSES = new Set(['mouseDown', 'keyDown', 'rawKeyDown', 'touchEnd', 'gestureTap'])
const BACKGROUND = '#ffffff'

const FAILED = `document.title = 'Not opened'; document.body.style = 'font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#222;background:#fff';
document.body.textContent = 'This website could not be opened. Check the address and your connection, then press Refresh.'`

let refused = true
let connected = false

/** The sessions of the private tabs that are open, by name. In memory only, and each apart from every other session. */
const privates = new Map()
const prepared = new WeakSet()
let lastPrivate = 0
/** What main.cjs gives every session that shows SWARM, such as the window that asks which screen to share. */
let prepare = () => {}

/** None needs to know which app this is, and some websites turn away what they don't know. */
const plainAgent = (ses) => ses.setUserAgent(ses.getUserAgent().replace(/ (?!Mozilla|AppleWebKit|Chrome|Safari)[\w.-]+\/[\d.]+(?= Chrome| Safari)/g, ''))

/** A name for what a new private tab keeps apart. */
const newPrivate = () => `private-${++lastPrivate}`

/**
 * The session of a private tab and of the tabs it opened. SWARM gets there what it gets in its own session, and a
 * website what any website gets.
 */
function privateSession(name) {
  if (privates.has(name)) return privates.get(name)
  const ses = session.fromPartition(name)
  privates.set(name, ses)
  // Electron gives the same session for a name that is used again.
  if (prepared.has(ses)) return ses
  prepared.add(ses)
  plainAgent(ses)
  const may = (permission, topUrl, askingUrl) => (isAppUrl(topUrl) ? isAllowed(permission, topUrl, askingUrl) : PERMISSIONS.has(permission))
  ses.setPermissionRequestHandler((contents, permission, callback, details) => callback(may(permission, contents.getURL(), details.requestingUrl)))
  ses.setPermissionCheckHandler((contents, permission, origin) => may(permission, contents ? contents.getURL() : origin, origin))
  ses.setDevicePermissionHandler(() => false)
  prepare(ses)
  return ses
}

/** Forgets all that a private tab held, once the last tab that shared it is closed. */
function forgetPrivate(name) {
  const ses = privates.get(name)
  if (!ses) return
  privates.delete(name)
  Promise.all([ses.clearStorageData(), ses.clearCache(), ses.clearAuthCache(), ses.clearHostResolverCache(), ses.closeAllConnections()])
    .catch((error) => console.warn('A private tab was not cleared:', error.message))
}

/** True for the page of a private tab. */
const isPrivatePage = (contents) => [...privates.values()].includes(contents.session)

/**
 * Settles the terms for websites. `refuse` leaves them to the person's own browser: without
 * Chromium's sandbox a website is one browser bug away from the computer.
 */
function connectWeb({ refuse, forPrivate = () => {} }) {
  refused = refuse
  prepare = forPrivate
  const ses = session.fromPartition(PARTITION)
  plainAgent(ses)
  ses.setPermissionRequestHandler((_contents, permission, callback) => callback(PERMISSIONS.has(permission)))
  ses.setPermissionCheckHandler((_contents, permission) => PERMISSIONS.has(permission))
  ses.setDevicePermissionHandler(() => false)
  ses.setDisplayMediaRequestHandler(null)
  // Otherwise the first certificate on the computer would be shown to any website that asks who this is.
  if (!connected) app.on('select-client-certificate', (event, contents, _url, _list, callback) => {
    if (contents.session !== ses && !isPrivatePage(contents)) return
    event.preventDefault()
    callback()
  })
  connected = true
  return ses
}

const showsWeb = () => !refused

/** True for a website's page, which has rules of its own here. */
const isWebPage = (contents) => contents.session === session.fromPartition(PARTITION)

/**
 * The websites and private tabs of one window. Each has a page of its own, laid over SWARM's, which goes on
 * beneath. They have no preload, Node or permission, and another session than SWARM's.
 *
 * A private tab shows SWARM as well as websites, in a session that only it and the tabs it opened have. SWARM
 * finds no account there, so it runs as somebody else, with peers of its own, beside the member's own page. One
 * session can run SWARM in one tab only, as the window can, so its tabs go to that one for SWARM's pages.
 */
class WebTabs {
  constructor(swarm) {
    this.swarm = swarm
    this.views = new Map()
    this.shown = null
  }

  /** The website's page on screen, or null while SWARM is. */
  get page() { return this.views.get(this.shown)?.webContents ?? null }

  pageOf(tab) { return this.views.get(tab)?.webContents ?? null }

  show(tab) {
    if (this.shown === tab && this.views.has(tab)) return
    this.hide()
    this.shown = tab
    if (!this.views.has(tab)) {
      this.add(tab)
      this.load(tab, tab.path)
    }
    this.views.get(tab).setVisible(true)
    // Hidden, not ended: peers and calls go on.
    this.swarm.view.setVisible(false)
    this.swarm.layout()
  }

  /** Leaves the web for SWARM's page. */
  hide() {
    if (!this.shown) return
    this.views.get(this.shown)?.setVisible(false)
    this.shown = null
    if (!this.swarm.window.isDestroyed()) this.swarm.view.setVisible(true)
  }

  layout(bounds) {
    this.views.get(this.shown)?.setBounds(bounds)
  }

  /** Opens a page of SWARM, as its path, or a website in a tab's own page, once that is ready for it. */
  load(tab, place) {
    const view = this.views.get(tab)
    const page = view?.webContents
    if (!page) return
    view.ready.then(() => { if (!page.isDestroyed()) return page.loadURL(place.startsWith('/') ? `${APP_ORIGIN}${place}` : place) }).catch(() => {})
  }

  /** The tab that shows this page, or null. */
  tabOf(page) {
    return [...this.views.keys()].find((each) => this.pageOf(each) === page) ?? null
  }

  /** The tab where SWARM runs in a private tab's session, or null. */
  runsSwarm(name) {
    return this.swarm.tabs.all.find((each) => each.private === name && isAppUrl(this.pageOf(each)?.getURL() ?? '')) ?? null
  }

  /**
   * Goes to a page of SWARM from a private tab: in the tab of its session where SWARM runs already, through the
   * app's router so that its peers stay, or else in the tab itself.
   */
  toSwarm(tab, appPath) {
    const { swarm } = this
    const target = this.runsSwarm(tab.private) ?? tab
    if (!swarm.tabs.all.includes(target)) return swarm.openTab(appPath, { private: tab.private })
    const page = this.pageOf(target)
    // Not shown yet: it starts there.
    if (!page) target.entry.path = appPath
    if (target !== swarm.tabs.active) swarm.showTab(target)
    if (!page) return
    const load = () => this.load(target, appPath)
    if (!isAppUrl(page.getURL()) || page.isLoadingMainFrame()) return load()
    page.executeJavaScript(
      `!dispatchEvent(new CustomEvent('swarm:open', { cancelable: true, detail: ${JSON.stringify(appPath)} }))`
    ).then((taken) => taken || load(), load)
  }

  /** Ends a closed tab's page, and with the last tab of a private session all that it held. */
  drop(tab) {
    if (tab.private && !this.swarm.tabs.all.some((each) => each.private === tab.private)) forgetPrivate(tab.private)
    const view = this.views.get(tab)
    if (!view) return
    this.views.delete(tab)
    if (!this.swarm.window.isDestroyed()) this.swarm.window.contentView.removeChildView(view)
    if (view.webContents && !view.webContents.isDestroyed()) view.webContents.close()
  }

  /** Ends every page. A tab loads its own again when it is shown. */
  end() {
    this.hide()
    for (const tab of [...this.views.keys()]) this.drop(tab)
  }

  /** The window is gone, and what its private tabs held with it. */
  forget() {
    this.end()
    for (const { private: name } of this.swarm.tabs.all) if (name) forgetPrivate(name)
  }

  /** `options` is what Electron gives for a window that a website opens, so that the two can talk, as sign-ins do. */
  add(tab, options = {}) {
    // The session has its terms before the page is made, so that they hold from its first moment.
    if (tab.private) privateSession(tab.private)
    const view = new WebContentsView({
      ...options,
      // webviewTag: SWARM shows members' sites in one, on siteSandbox.cjs's terms, which refuse it to a website.
      webPreferences: { partition: tab.private ?? PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: !!tab.private }
    })
    view.setBackgroundColor(BACKGROUND)
    this.views.set(tab, view)
    this.swarm.window.contentView.addChildView(view)
    this.connect(tab, view)
    const page = view.webContents
    // SWARM is answered from this device there too. Only its own page is: a website that names SWARM's address gets nothing.
    view.ready = tab.private
      ? this.swarm.connection.watch(page, { isPrivate: true, only: (kind) => kind === 'Document' || isAppUrl(page.getURL()) })
      : Promise.resolve()
    if (tab.private) this.swarm.holds(page)
    return view
  }

  connect(tab, view) {
    const { swarm } = this
    const page = view.webContents
    const here = () => this.shown === tab
    const { private: priv } = tab
    /** SWARM's own page in a private tab. What it asks for is the app's doing, as in SWARM's own tab. */
    const atSwarm = () => !!priv && isAppUrl(page.getURL())
    let pressed = 0
    page.on('input-event', (_event, input) => { if (PRESSES.has(input.type)) pressed = Date.now() })
    /** Only a press by the person leads out of a website, never the website by itself. */
    const wanted = () => atSwarm() || (here() && Date.now() - pressed < PRESS_MS)
    /** Does something in place of opening a page, and closes the tab when it was opened only for that. */
    const leaveFor = (action) => setImmediate(() => {
      if (swarm.window.isDestroyed() || !swarm.tabs.all.includes(tab)) return
      if (tab.path === BLANK) swarm.closeTab(tab)
      action()
    })

    const elsewhere = (url) => {
      const own = toAppUrl(url)?.slice(APP_ORIGIN.length) ?? linkPath(url)
      if (own) return priv ? () => this.toSwarm(tab, own) : () => swarm.openTab(own)
      if (!opensHere(url) && isSystemLink(url)) return () => { shell.openExternal(url).catch(() => {}) }
      return null
    }
    const guard = (event) => {
      if (!event.isMainFrame) return
      // SWARM loading a page of its own afresh.
      if (atSwarm() && isAppUrl(event.url)) return
      const action = elsewhere(event.url)
      if (!action && (/^https?:/i.test(event.url) || event.url === BLANK)) return
      event.preventDefault()
      if (action && wanted()) leaveFor(action)
    }
    page.on('will-navigate', guard)
    page.on('will-redirect', guard)
    page.setWindowOpenHandler(({ url, disposition }) => {
      if (!wanted() || swarm.tabs.full) return { action: 'deny' }
      const action = elsewhere(url)
      if (action) leaveFor(action)
      if (action || !(opensHere(url) || url === BLANK || url === '')) return { action: 'deny' }
      if (atSwarm()) {
        // SWARM gets no line to a website it opens: the tab only shares its session.
        if (opensHere(url)) setImmediate(() => swarm.openTab(url, { behind: disposition === 'background-tab', from: tab, private: priv }))
        return { action: 'deny' }
      }
      return {
        action: 'allow',
        createWindow: (options) => {
          const opened = swarm.tabs.add(BLANK, { private: priv })
          opened.from = tab
          const window = this.add(opened, options.webContents ? { webContents: options.webContents } : {})
          if (!options.webContents) window.webContents.loadURL(url).catch(() => {})
          if (disposition === 'background-tab') {
            window.setVisible(false)
            swarm.changed()
          } else setImmediate(() => { if (swarm.tabs.all.includes(opened)) swarm.showTab(opened) })
          return window.webContents
        }
      }
    })

    const moved = (url) => {
      if (priv && isAppUrl(url)) {
        tab.entry.path = url.slice(APP_ORIGIN.length)
      } else if (isWeb(url)) {
        tab.entry.path = url
        // What a private tab visits is not written down.
        if (here() && !priv) swarm.visited(url)
      }
      swarm.changed()
    }
    page.on('did-navigate', (_event, url) => moved(url))
    page.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) moved(url) })
    for (const event of ['did-start-loading', 'did-stop-loading', 'page-title-updated']) page.on(event, () => swarm.tell())
    page.on('did-fail-load', (_event, code, _text, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) page.executeJavaScript(FAILED).catch(() => {})
      swarm.tell()
    })
    swarm.connectScreen(page)
    // A website may not hold up leaving it.
    page.on('will-prevent-unload', (event) => event.preventDefault())
    page.on('render-process-gone', (_event, { reason }) => {
      if (reason === 'clean-exit') return
      leaveFor(() => {
        const wasHere = here()
        this.drop(tab)
        if (!wasHere) return
        swarm.closeTab(tab)
        swarm.say(priv ? 'That private tab stopped working' : 'That website stopped working')
      })
    })
    // window.close(), which only a tab that a website opened can do.
    page.on('destroyed', () => {
      if (this.views.get(tab) === view) leaveFor(() => swarm.closeTab(tab))
    })
  }

  /** A link that only led to a file leaves nothing to look at. */
  downloaded(page) {
    const tab = this.tabOf(page)
    if (tab && !page.isDestroyed() && ['', BLANK].includes(page.getURL())) this.swarm.closeTab(tab)
  }
}

module.exports = { WebTabs, connectWeb, showsWeb, isWebPage, isPrivatePage, newPrivate, PARTITION }
