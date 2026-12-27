'use strict'

const { WebContentsView, app, session, shell } = require('electron')
const { APP_ORIGIN, isSystemLink, isWeb, opensHere, toAppUrl } = require('./address.cjs')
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

/**
 * Settles the terms for websites. `refuse` leaves them to the person's own browser: without
 * Chromium's sandbox a website is one browser bug away from the computer.
 */
function connectWeb({ refuse }) {
  refused = refuse
  const ses = session.fromPartition(PARTITION)
  // Some websites turn away what they don't know, and none needs to know which app this is.
  ses.setUserAgent(ses.getUserAgent().replace(/ (?!Mozilla|AppleWebKit|Chrome|Safari)[\w.-]+\/[\d.]+(?= Chrome| Safari)/g, ''))
  ses.setPermissionRequestHandler((_contents, permission, callback) => callback(PERMISSIONS.has(permission)))
  ses.setPermissionCheckHandler((_contents, permission) => PERMISSIONS.has(permission))
  ses.setDevicePermissionHandler(() => false)
  ses.setDisplayMediaRequestHandler(null)
  // Otherwise the first certificate on the computer would be shown to any website that asks who this is.
  app.on('select-client-certificate', (event, contents, _url, _list, callback) => {
    if (contents.session !== ses) return
    event.preventDefault()
    callback()
  })
  return ses
}

const showsWeb = () => !refused

/** True for a website's page, which has rules of its own here. */
const isWebPage = (contents) => contents.session === session.fromPartition(PARTITION)

/**
 * The websites of one window. Each has a page of its own, laid over SWARM's, which goes on
 * beneath. They have no preload, Node or permission, and another session than SWARM's.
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
      const { webContents } = this.add(tab)
      webContents.loadURL(tab.path).catch(() => {})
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

  /** Ends a closed tab's page. */
  drop(tab) {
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

  /** `options` is what Electron gives for a window that a website opens, so that the two can talk, as sign-ins do. */
  add(tab, options = {}) {
    const view = new WebContentsView({
      ...options,
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false }
    })
    view.setBackgroundColor(BACKGROUND)
    this.views.set(tab, view)
    this.swarm.window.contentView.addChildView(view)
    this.connect(tab, view)
    return view
  }

  connect(tab, view) {
    const { swarm } = this
    const page = view.webContents
    const here = () => this.shown === tab
    let pressed = 0
    page.on('input-event', (_event, input) => { if (PRESSES.has(input.type)) pressed = Date.now() })
    /** Only a press by the person leads out of a website, never the website by itself. */
    const wanted = () => here() && Date.now() - pressed < PRESS_MS
    /** Does something in place of opening a page, and closes the tab when it was opened only for that. */
    const leaveFor = (action) => setImmediate(() => {
      if (swarm.window.isDestroyed() || !swarm.tabs.all.includes(tab)) return
      if (tab.path === BLANK) swarm.closeTab(tab)
      action()
    })

    const elsewhere = (url) => {
      const own = toAppUrl(url)?.slice(APP_ORIGIN.length) ?? linkPath(url)
      if (own) return () => swarm.openTab(own)
      if (!opensHere(url) && isSystemLink(url)) return () => { shell.openExternal(url).catch(() => {}) }
      return null
    }
    const guard = (event) => {
      if (!event.isMainFrame) return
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
      return {
        action: 'allow',
        createWindow: (options) => {
          const opened = swarm.tabs.add(BLANK)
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
      if (isWeb(url)) {
        tab.entry.path = url
        if (here()) swarm.visited(url)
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
        swarm.say('That website stopped working')
      })
    })
    // window.close(), which only a tab that a website opened can do.
    page.on('destroyed', () => {
      if (this.views.get(tab) === view) leaveFor(() => swarm.closeTab(tab))
    })
  }

  /** A link that only led to a file leaves nothing to look at. */
  downloaded(page) {
    const tab = [...this.views.keys()].find((each) => this.pageOf(each) === page)
    if (tab && !page.isDestroyed() && ['', BLANK].includes(page.getURL())) this.swarm.closeTab(tab)
  }
}

module.exports = { WebTabs, connectWeb, showsWeb, isWebPage, PARTITION }
