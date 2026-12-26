'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { app, BrowserWindow, WebContentsView, dialog, shell } = require('electron')
const { APP_ORIGIN, NEW_TAB, isAppUrl, toAppUrl, readAddress, showAddress, keepable, pageTitle, isRoom, needsPeers } = require('./address.cjs')
const { Tabs, PageHistory } = require('./tabs.cjs')
const { getLibrary } = require('./library.cjs')
const { showContextMenu, showMainMenu } = require('./menus.cjs')
const { staysOpen, stayedOpen } = require('./keepSharing.cjs')
const { barAtBottom, whenBarMoves } = require('./barPlace.cjs')
const { showTray, hideTray } = require('./tray.cjs')

/** The tabs and the bar under them, as in toolbar.css. */
const TOOLBAR_HEIGHT = 80
/** Bookmarks, history or downloads beside the page, or over all of it in a narrow window. */
const PANEL_WIDTH = 340
const PANEL_BESIDE = 760
const PANELS = ['bookmarks', 'history', 'downloads']
const NOTE_MS = 6000
/** A move through the app's router takes a moment; one that never comes was refused. */
const ARRIVE_MS = 1000
const REVIVE_MS = 30_000
const BACKGROUND = '#14161c'

const sizeFile = () => path.join(app.getPath('userData'), 'window.json')

function savedSize() {
  try {
    const { width, height, maximized } = JSON.parse(fs.readFileSync(sizeFile(), 'utf8'))
    if (width >= 400 && height >= 300) return { width, height, maximized: maximized === true }
  } catch { /* first start */ }
  return { width: 1280, height: 900, maximized: false }
}

/** Every open window, by its page and by its frame. */
const byPage = new WeakMap()
const byFrame = new WeakMap()

const pathOf = (url) => toAppUrl(url)?.slice(APP_ORIGIN.length) ?? null

/**
 * One window: our toolbar at the top or the bottom, and the page in a view of its own over the rest.
 * The toolbar is the only part with a line to this process; the page has none.
 *
 * Tabs share one running page (see tabs.cjs), because only one can hold the
 * peers. A Roleplay game would end if its page went elsewhere, so while one is open
 * its tab keeps that page, out of sight, and the other tabs share a second.
 */
class SwarmWindow {
  /** `saved` is what `getLibrary().savedTabs()` gave, to go on with instead of `url`. */
  constructor(connection, url, { show = true, saved = null } = {}) {
    this.connection = connection
    this.note = ''
    this.fullscreen = false
    this.panel = null
    this.asking = false
    /** Closed by the person, and about to go on out of sight. */
    this.hiding = false

    const { width, height, maximized } = savedSize()
    this.window = new BrowserWindow({
      width,
      height,
      minWidth: 420,
      minHeight: 480,
      show,
      title: 'Swarm Browser',
      icon: path.join(__dirname, 'icon.png'),
      backgroundColor: BACKGROUND,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'toolbar/preload.cjs'),
        partition: 'toolbar', // in memory, apart from the page's session
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    byFrame.set(this.window, this)

    this.tabs = new Tabs()
    for (const each of saved?.paths ?? [pathOf(url) ?? '/']) this.tabs.active = this.tabs.add(each) ?? this.tabs.active
    this.tabs.active = this.tabs.all[saved?.active ?? 0]
    /** Every running page, and the one on screen: { view, page, history, tab }. */
    this.pages = []
    this.shown = null
    this.addPage(this.tabs.active)

    this.connectToolbar()
    this.connectWindow()
    if (maximized && show) this.window.maximize()
    this.layout()

    this.window.loadFile(path.join(__dirname, 'toolbar/toolbar.html')).catch(() => {})
    this.page.focus()
  }

  get page() { return this.shown.page }
  get view() { return this.shown.view }

  /** Starts a page at a tab's place. */
  addPage(tab) {
    // webviewTag: the app shows members' sites in one, on siteSandbox.cjs's terms.
    const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: true } })
    view.setBackgroundColor(BACKGROUND)
    const running = { view, page: view.webContents, history: new PageHistory(), tab }
    this.window.contentView.addChildView(view)
    byPage.set(running.page, this)
    this.pages.push(running)
    this.shown ??= running
    this.connectPage(running)
    running.history.expected = tab.entry
    /** Nothing may load in the page before the connection follows it. */
    running.ready = Promise.resolve(this.connection.watch(running.page))
    this.load(running, tab.path)
    return running
  }

  load({ page, ready }, appPath) {
    ready.then(() => { if (!page.isDestroyed()) return page.loadURL(`${APP_ORIGIN}${appPath}`) }).catch(() => { /* connection.watch falls back */ })
  }

  /** Ends a page that is not on screen. It is not asked: nobody would see the question. */
  dropPage(running) {
    this.pages = this.pages.filter((each) => each !== running)
    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(running.view)
    if (!running.page.isDestroyed()) running.page.close()
  }

  // Tabs

  /** True while a page has to stay as it is for its tab. */
  isKept({ tab }) {
    return this.tabs.all.includes(tab) && isRoom(tab.path)
  }

  /** Puts a tab on screen. */
  showTab(tab) {
    if (!tab) return
    const from = this.shown
    this.tabs.active = tab
    if (from.tab !== tab) {
      if (this.fullscreen) this.leaveFullscreen()
      let to = this.pages.find((each) => each.tab === tab && this.isKept(each))
      if (!to && !this.isKept(from)) to = from
      to ??= this.pages.find((each) => each !== from && !this.isKept(each))
      if (!to) {
        to = this.addPage(tab)
        this.say('Peers stay with your game')
      }
      to.tab = tab
      this.shown = to
      for (const each of this.pages) {
        const spare = this.isKept(to) && this.tabs.all.includes(each.tab)
        if (each !== to && !this.isKept(each) && !spare) this.dropPage(each)
      }
      this.layout()
      this.bring()
    }
    this.page.focus()
    this.changed()
  }

  /** Brings the active tab's place on screen, in the page it shows. */
  bring() {
    const { page, history, tab } = this.shown
    clearTimeout(this.bringTimer)
    if (history.expected === tab.entry) return
    if (history.expected && !page.isLoadingMainFrame()) {
      // The router is on its way to another tab's place. `pageMoved` comes back here once it arrives.
      this.bringTimer = setTimeout(() => { history.expected = null; this.bring() }, ARRIVE_MS)
      return
    }
    if (!history.expected && history.entry === tab.entry) return
    const step = history.expected ? null : history.stepTo(tab.entry)
    if (step === null) return this.open(tab.path, tab.entry)
    history.expected = tab.entry
    page.navigationHistory.goToIndex(step)
  }

  /** Back or Forward in this tab. */
  step(by) {
    if (this.tabs.active.step(by)) this.bring()
    this.changed()
  }

  /** `behind` leaves the tab in use on screen. */
  openTab(appPath, { behind = false } = {}) {
    const tab = this.tabs.add(appPath)
    if (!tab) return this.say('Too many tabs are open')
    if (behind) this.changed()
    else this.showTab(tab)
  }

  /** The slim page with a search, the newest pages and a way to begin one. */
  newTab() {
    this.openTab(NEW_TAB)
  }

  /** Closing the last tab closes the window. */
  closeTab(tab = this.tabs.active) {
    const next = tab && this.tabs.neighbour(tab)
    if (!tab || !next) return tab && this.window.close()
    this.tabs.remove(tab)
    if (tab === this.tabs.active) return this.showTab(next)
    const own = this.pages.find((each) => each.tab === tab && each !== this.shown)
    if (own) this.dropPage(own)
    this.changed()
  }

  reopenTab() {
    this.showTab(this.tabs.reopen())
  }

  /** Tells the toolbar, and keeps the tabs for the next start. */
  changed() {
    getLibrary().saveTabs(this.tabs.save(keepable))
    this.tell()
  }

  pageMoved(running, url, loaded) {
    const appPath = pathOf(url)
    if (appPath === null) return
    const { navigationHistory } = running.page
    const move = { path: appPath, index: navigationHistory.getActiveIndex(), length: navigationHistory.length(), loaded }
    if (Tabs.pageMoved(running.tab, running.history, move) && running === this.shown) this.bring()
    if (!this.hiding) getLibrary().visited(appPath)
    this.changed()
    if (running === this.shown) void this.oneRoom(running)
  }

  /**
   * Only one running page has the peers, so a meeting, a world or a second game
   * could never connect while a game goes on in another tab. However it was reached, the member picks one.
   */
  async oneRoom(running) {
    const other = this.pages.find((each) => each !== running && this.isKept(each))
    if (!other || !needsPeers(running.tab.path) || this.asking) return
    this.asking = true
    const { response } = await dialog.showMessageBox(this.window, {
      type: 'question',
      message: `Leave "${pageTitle(other.tab.path)}"?`,
      detail: 'Only one of your tabs can be with other members at a time. Entering this page ends the game in your other tab.',
      buttons: ['Leave it', 'Stay in it'],
      defaultId: 1,
      cancelId: 1
    })
    this.asking = false
    const both = this.pages.includes(running) && needsPeers(running.tab.path) && this.pages.includes(other) && this.isKept(other)
    if (this.window.isDestroyed() || !both) return
    // This page then gets the peers by itself, at its next try.
    if (response === 0) return this.dropPage(other)
    // The tab stays where it is, without a running page, and asks again when it is next shown.
    this.showTab(other.tab)
    this.dropPage(running)
  }

  // Bookmarks, history and downloads

  togglePanel(name) {
    this.panel = PANELS.includes(name) && name !== this.panel ? name : null
    this.layout()
    this.tell()
  }

  toggleBookmark() {
    if (!getLibrary().toggleBookmark(this.tabs.active.path)) this.say("This page can't be bookmarked")
  }

  /** `value` comes from a row of the panel: { key, behind }. */
  openRow({ key, behind } = {}) {
    const library = getLibrary()
    if (this.panel === 'downloads') {
      const file = library.fileOf(Number(key))
      // Shown, never opened: a download may be a program.
      if (file && fs.existsSync(file)) shell.showItemInFolder(file)
      else this.say('That file is no longer there')
    } else if (this.panel && library[this.panel].some((row) => row.path === key)) {
      if (behind) this.openTab(key, { behind })
      else this.open(key)
    }
  }

  /** The window in front, if it is one of these. */
  static current() {
    return byFrame.get(BrowserWindow.getFocusedWindow()) ?? null
  }

  /**
   * Goes on without a window. The page is loaded afresh first: that ends any call,
   * so a closed window never leaves a microphone or camera on.
   */
  goOutOfSight() {
    this.hiding = true
    for (const each of this.pages) if (each !== this.shown) this.dropPage(each)
    this.page.loadURL(`${APP_ORIGIN}/sites`).catch(() => { /* connection.watch falls back */ })
  }

  hide() {
    if (!this.hiding || this.window.isDestroyed()) return
    this.hiding = false
    this.window.hide()
    showTray(() => this.comeBack())
  }

  comeBack() {
    this.hiding = false
    if (this.window.isDestroyed()) return
    if (this.window.isMinimized()) this.window.restore()
    this.window.show()
    this.window.focus()
  }

  layout() {
    if (this.window.isDestroyed()) return
    const { width, height } = this.window.getContentBounds()
    const bar = this.fullscreen ? 0 : TOOLBAR_HEIGHT
    const panel = !this.panel || this.fullscreen ? 0 : width < PANEL_BESIDE ? width : PANEL_WIDTH
    for (const each of this.pages) each.view.setVisible(each === this.shown)
    this.view.setBounds({ x: 0, y: barAtBottom() ? 0 : bar, width: width - panel, height: Math.max(0, height - bar) })
  }

  leaveFullscreen() {
    this.fullscreen = false
    this.window.setFullScreen(false)
    this.page.executeJavaScript('document.exitFullscreen().catch(() => {})').catch(() => {})
  }

  connectToolbar() {
    const actions = {
      go: (typed) => this.go(String(typed ?? '')),
      back: () => this.step(-1),
      forward: () => this.step(1),
      reload: () => this.reload(),
      stop: () => this.page.stop(),
      home: () => this.open('/'),
      newtab: () => this.newTab(),
      menu: () => showMainMenu(this),
      page: () => this.page.focus(),
      tab: (id) => this.showTab(this.tabs.find(id)),
      closetab: (id) => this.closeTab(this.tabs.find(id)),
      star: () => this.toggleBookmark(),
      panel: (name) => this.togglePanel(name),
      row: (value) => this.openRow(value ?? {}),
      cancel: (key) => getLibrary().cancel(Number(key)),
      forget: (key) => { if (this.panel) getLibrary().forget(this.panel, String(key)) },
      clear: () => { if (this.panel) getLibrary().clear(this.panel) }
    }
    // contents.ipc hears only this window's toolbar.
    this.window.webContents.ipc.on('toolbar', (_event, name, value) => {
      if (Object.hasOwn(actions, name)) actions[name](value)
    })
    this.window.webContents.on('did-finish-load', () => this.tell())
  }

  tell() {
    if (this.window.isDestroyed() || this.page.isDestroyed()) return
    const library = getLibrary()
    const { all, active } = this.tabs
    this.window.webContents.send('toolbar:state', {
      address: showAddress(`${APP_ORIGIN}${active.path}`),
      canGoBack: active.canGoBack,
      canGoForward: active.canGoForward,
      loading: this.page.isLoadingMainFrame(),
      atBottom: barAtBottom(),
      note: this.note || (this.connection.offline ? 'Offline copy' : ''),
      tabs: all.map((tab) => ({ id: tab.id, title: pageTitle(tab.path), active: tab === active })),
      canStar: keepable(active.path) !== null,
      starred: library.isBookmarked(active.path),
      panel: this.panel && { name: this.panel, rows: library.rows(this.panel) }
    })
  }

  say(note) {
    this.note = note
    this.tell()
    clearTimeout(this.noteTimer)
    this.noteTimer = setTimeout(() => { this.note = ''; this.tell() }, NOTE_MS)
  }

  /** What the address bar does on Enter. */
  go(typed) {
    const target = readAddress(typed)
    if (!target) return this.say('That is not an address')
    if (target.external) {
      shell.openExternal(target.external).catch(() => {})
      return this.say('Opened in your web browser')
    }
    this.open(target.path)
    this.page.focus()
  }

  /**
   * Opens a page of the app. When the app is already running this goes through
   * its own router, because loading it afresh would drop every peer and any
   * meeting (see src/components/routing/SwarmLinkInterceptor.tsx). `entry` is the
   * tab's own place when it goes back to one, or null for somewhere new.
   */
  open(appPath, entry = null) {
    const running = this.shown
    const { page, history } = running
    history.expected = entry
    const load = () => this.load(running, appPath)
    if (!isAppUrl(page.getURL()) || page.isLoadingMainFrame()) return load()
    // SwarmLinkInterceptor cancels the event when the router took it.
    page.executeJavaScript(
      `!dispatchEvent(new CustomEvent('swarm:open', { cancelable: true, detail: ${JSON.stringify(appPath)} }))`
    ).then((taken) => taken || load(), load)
  }

  reload() {
    this.page.reload()
  }

  focusAddress() {
    this.window.webContents.focus()
    this.window.webContents.send('toolbar:focus')
  }

  connectPage(running) {
    const { page } = running
    const { window } = this
    for (const event of ['did-start-loading', 'did-stop-loading', 'did-fail-load']) page.on(event, () => this.tell())
    page.on('did-navigate', (_event, url) => this.pageMoved(running, url, true))
    page.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) this.pageMoved(running, url, false) })
    page.on('did-navigate', () => this.hide())
    page.on('did-fail-load', (_event, code, _text, _url, isMainFrame) => { if (isMainFrame && code !== -3) this.hide() })
    page.on('page-title-updated', (_event, title) => {
      if (!window.isDestroyed() && running === this.shown) window.setTitle(`${title} - Swarm Browser`)
    })
    page.on('context-menu', (_event, params) => showContextMenu(this, page, params))
    page.on('enter-html-full-screen', () => { this.fullscreen = true; window.setFullScreen(true); this.layout() })
    page.on('leave-html-full-screen', () => { this.fullscreen = false; window.setFullScreen(false); this.layout() })

    // Without this a page that asks "Leave site?" could never be closed.
    page.on('will-prevent-unload', (event) => {
      const choice = dialog.showMessageBoxSync(window, {
        type: 'question',
        message: 'Leave this page?',
        detail: 'Changes you made may not be saved.',
        buttons: ['Leave', 'Stay'],
        defaultId: 1,
        cancelId: 1
      })
      if (choice === 0) return event.preventDefault()
      this.hiding = false
      stayedOpen()
    })

    page.once('destroyed', () => {
      if (running === this.shown && !window.isDestroyed()) window.close()
    })

    page.on('render-process-gone', async (_event, { reason }) => {
      if (reason === 'clean-exit' || window.isDestroyed() || !this.pages.includes(running)) return
      // Its tab starts another when it is next shown.
      if (running !== this.shown) return this.dropPage(running)
      if (!window.isVisible()) {
        // Nobody is there to ask, and pinned sites should stay available.
        if (staysOpen()) setTimeout(() => { if (!page.isDestroyed()) this.reload() }, REVIVE_MS)
        return
      }
      const { response } = await dialog.showMessageBox(window, {
        type: 'error',
        message: 'This page stopped working.',
        buttons: ['Reload', 'Close'],
        defaultId: 0,
        cancelId: 1
      })
      if (window.isDestroyed()) return
      if (response === 0) this.reload()
      else window.destroy()
    })
  }

  connectWindow() {
    const { window } = this
    for (const event of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
      window.on(event, () => this.layout())
    }
    // Lets the page save (and object) before the window goes: closing a window
    // on its own would drop the view without its unload events.
    window.on('close', (event) => {
      if (this.page.isDestroyed()) return
      event.preventDefault()
      if (this.hiding && staysOpen()) return
      this.hiding = false
      const { width, height } = window.getNormalBounds()
      try {
        fs.writeFileSync(sizeFile(), JSON.stringify({ width, height, maximized: window.isMaximized() }))
      } catch { /* the size is a nicety */ }
      const last = BrowserWindow.getAllWindows().every((other) => other === window || !byFrame.has(other))
      if (last && staysOpen()) this.goOutOfSight()
      else this.page.close({ waitForBeforeUnload: true })
    })
    window.on('show', hideTray)
    window.on('closed', () => {
      clearTimeout(this.noteTimer)
      clearTimeout(this.bringTimer)
      // A view's page outlives a window that was destroyed outright.
      for (const { page } of this.pages) if (!page.isDestroyed()) page.close()
    })
  }
}

const everyWindow = (action) => BrowserWindow.getAllWindows().forEach((window) => {
  const swarm = byFrame.get(window)
  if (swarm) action(swarm)
})

whenBarMoves(() => everyWindow((swarm) => { swarm.layout(); swarm.tell() }))

/** Shows bookmarks, history and downloads as they change, in every window, and follows what `ses` saves. */
function connectLibrary(ses) {
  const library = getLibrary()
  library.onChange = () => everyWindow((swarm) => swarm.tell())
  ses.on('will-download', (_event, item) => library.download(item))
}

/** Shows the window in use, or the one that went on out of sight. */
function showAnyWindow() {
  const window = BrowserWindow.getAllWindows().find((each) => byFrame.has(each))
  if (window) byFrame.get(window).comeBack()
  return window ?? null
}

/** The Swarm Browser window that shows this page. */
function windowOfPage(contents) {
  return byPage.get(contents) ?? null
}

module.exports = { SwarmWindow, connectLibrary, showAnyWindow, windowOfPage }
