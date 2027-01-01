'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { app, BrowserWindow, Menu, WebContentsView, clipboard, dialog, shell } = require('electron')
const { APP_ORIGIN, NEW_TAB, isAppUrl, toAppUrl, readAddress, showAddress, showPlace, isSystemLink, opensHere, keepable, pageTitle } = require('./address.cjs')
const { Tabs, PageHistory } = require('./tabs.cjs')
const { WebTabs, showsWeb, newPrivate } = require('./webTabs.cjs')
const { getLibrary } = require('./library.cjs')
const { showContextMenu, showEditMenu, showMainMenu } = require('./menus.cjs')
const { keepsSharing, sharingNow, staysOpen, stayedOpen, whenSharingChanges } = require('./keepSharing.cjs')
const { barAtBottom, whenBarMoves } = require('./barPlace.cjs')
const { showTray, hideTray } = require('./tray.cjs')
const { getAppUpdate, stayWithVersion, useNewVersion } = require('./appUpdate.cjs')
const { followWipe } = require('./move/otherCopy.cjs')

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
/** How long a page that hangs may hold up closing, and how long it may hang where nobody sees it. */
const PATIENCE = { closing: 5_000, outOfSight: 120_000 }
const BACKGROUND = '#14161c'
/** Where the page is while no window shows it. */
const OUT_OF_SIGHT = '/sites'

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
 * Tabs share one running page (see tabs.cjs), because only one can hold the peers. Websites and private tabs have their own (webTabs.cjs).
 */
class SwarmWindow {
  /**
   * `saved` is what `getLibrary().savedTabs()` gave, to go on with instead of `url`. `standby` starts out of sight, on a
   * plain page: the tabs wait untouched until somebody opens the browser (nodeMode.cjs).
   */
  constructor(connection, url, { show = true, saved = null, standby = false } = {}) {
    this.connection = connection
    this.note = ''
    this.fullscreen = false
    this.panel = null
    /** Closed by the person, and about to go on out of sight. */
    this.hiding = standby
    /** No person has this window: what its page gives away then is their choice (keepSharing.cjs). */
    this.out = standby
    this.standby = standby

    const { width, height, maximized } = savedSize()
    this.window = new BrowserWindow({
      width,
      height,
      minWidth: 420,
      minHeight: 480,
      show: show && !standby,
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
    if (!showsWeb()) this.tabs.withoutWeb()
    /** The tab whose place SWARM's page is at. It is not the active one while a website is, and may be closed already. */
    this.onPage = this.tabs.active.hasOwnPage ? this.tabs.all.find((tab) => !tab.hasOwnPage) ?? Tabs.lone('/') : this.tabs.active

    // webviewTag: the app shows members' sites in one, on siteSandbox.cjs's terms.
    this.view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: true } })
    this.view.setBackgroundColor(BACKGROUND)
    this.page = this.view.webContents
    this.history = new PageHistory()
    this.history.expected = this.onPage.entry
    this.window.contentView.addChildView(this.view)
    byPage.set(this.page, this)
    this.web = new WebTabs(this)

    this.connectToolbar()
    this.connectPage()
    this.connectWindow()
    /** A window that was never shown would come on screen by this. */
    this.maximized = maximized && show
    if (this.maximized && !standby) this.window.maximize()
    this.layout()

    this.window.loadFile(path.join(__dirname, 'toolbar/toolbar.html')).catch(() => {})
    /** What to load once the connection answers for the page. Before that a page would be asked for on the network. */
    this.first = standby ? OUT_OF_SIGHT : this.onPage.path
    connection.watch(this.page)
      .then(() => {
        const first = this.first
        this.first = null
        return this.load(first)
      })
      .catch((error) => { if (!this.page.isDestroyed()) console.error('The page did not open:', error.message) })
    if (standby) return
    if (this.tabs.active.hasOwnPage) this.web.show(this.tabs.active)
    this.here.focus()
  }

  /** The page on screen: a website's or a private tab's, or SWARM's. */
  get here() { return this.web.page ?? this.page }

  /** A private tab's page is this window's too, for what asks which window a page is in. */
  holds(page) { byPage.set(page, this) }

  /** Whether the page answers within `ms`. One in an endless loop never does. */
  answers(ms) {
    let timer
    return Promise.race([
      this.page.mainFrame.executeJavaScript('0').then(() => true, () => true),
      new Promise((resolve) => { timer = setTimeout(resolve, ms, false) })
    ]).finally(() => clearTimeout(timer))
  }

  /**
   * Said before the page is asked to go. A page that hangs would never answer that either: the window would stay, and the
   * app could not be quit, which on SwarmOS keeps a processor busy for good. So such a page is ended.
   */
  async insist() {
    const leaving = this.leaving = {}
    if (await this.answers(PATIENCE.closing) || this.leaving !== leaving || this.page.isDestroyed()) return
    this.gaveUp = true
    this.page.forcefullyCrashRenderer()
  }

  load(appPath) {
    if (this.first !== null) {
      this.first = appPath
      return Promise.resolve()
    }
    return this.page.loadURL(`${APP_ORIGIN}${appPath}`).catch(() => {})
  }

  // Tabs

  /** Puts a tab on screen. */
  showTab(tab) {
    if (!tab) return
    this.tabs.active = tab
    if (tab.hasOwnPage) {
      this.web.show(tab)
    } else {
      this.web.hide()
      this.onPage = tab
      this.bring()
    }
    this.here.focus()
    this.changed()
  }

  /** Brings the place of SWARM's tab on screen. */
  bring() {
    const { page, history, onPage: tab } = this
    clearTimeout(this.bringTimer)
    if (history.expected === tab.entry) return
    if (history.expected && !page.isLoadingMainFrame()) {
      // The router is on its way to another tab's place. `pageMoved` comes back here once it arrives.
      this.bringTimer = setTimeout(() => { history.expected = null; this.bring() }, ARRIVE_MS)
      return
    }
    if (!history.expected && history.entry === tab.entry) return
    const step = history.expected ? null : history.stepTo(tab.entry)
    if (step === null) return this.route(tab.path, tab.entry)
    history.expected = tab.entry
    page.navigationHistory.goToIndex(step)
  }

  /** Back or Forward in this tab. */
  step(by) {
    const { active } = this.tabs
    if (active.hasOwnPage) {
      const { navigationHistory } = this.here
      if (navigationHistory.canGoToOffset(by)) navigationHistory.goToOffset(by)
      // Back from a website's first page is where the member came from.
      else if (by < 0 && this.tabs.all.includes(active.from)) this.closeTab(active)
      return
    }
    if (this.tabs.active.step(by)) this.bring()
    this.changed()
  }

  /** `behind` leaves the tab in use on screen. `private` names the private session it is to share. */
  openTab(place, { behind = false, from = null, private: privately = null } = {}) {
    const tab = this.tabs.add(place, { private: privately })
    if (!tab) return this.say('Too many tabs are open')
    tab.from = from
    if (behind) this.changed()
    else this.showTab(tab)
  }

  /** Opens a website: in the tab in use when that is one already, or in one after it. */
  openWeb(url, { behind = false } = {}) {
    if (!showsWeb() || !opensHere(url)) return this.openOutside(url)
    const { active } = this.tabs
    if (active.hasOwnPage && !behind) this.here.loadURL(url).catch(() => {})
    else this.openTab(url, { behind, from: active, private: active.private })
  }

  /**
   * Opens what another program handed over, in a tab of its own: a page of SWARM or a website (links.cjs). A website
   * is never handed on to the system from here: where the system sends web links to this app, it would come straight back.
   */
  openLink(place) {
    if (!place.startsWith('/') && !showsWeb()) return this.say('Websites are not shown here')
    this.openTab(place)
  }

  openOutside(url) {
    if (!isSystemLink(url)) return
    shell.openExternal(url).catch(() => {})
    this.say('Opened in your web browser')
  }

  /** The slim page with a search, the newest pages and a way to begin one. */
  newTab() {
    this.openTab(NEW_TAB)
  }

  /**
   * A tab that starts as nobody: SWARM finds no account in it, and it shares no cookies with any other tab. All of
   * that is forgotten when it is closed. `place` is where it starts, the new tab's page if none is given.
   */
  newPrivateTab(place = NEW_TAB) {
    if (!showsWeb()) return this.say('Private tabs need the safety layer that is missing here')
    this.openTab(place, { private: newPrivate() })
    this.say('Private tab: nothing in it is kept once it is closed')
  }

  /** Closing the last tab closes the window. */
  closeTab(tab = this.tabs.active) {
    if (!tab) return
    const next = this.tabs.neighbour(tab)
    if (!next) return this.window.close()
    this.tabs.remove(tab)
    if (tab === this.tabs.active) this.showTab(next)
    else this.changed()
    this.web.drop(tab)
  }

  reopenTab() {
    this.showTab(this.tabs.reopen())
  }

  /** Tells the toolbar, and keeps the tabs for the next start. */
  changed() {
    if (this.standby) return
    getLibrary().saveTabs(this.tabs.save(keepable))
    this.tell()
  }

  pageMoved(url, loaded) {
    const appPath = pathOf(url)
    // On standby the page is at none of the tabs, and they are kept as they are.
    if (appPath === null || this.standby) return
    const { navigationHistory } = this.page
    const move = { path: appPath, index: navigationHistory.getActiveIndex(), length: navigationHistory.length(), loaded }
    if (Tabs.pageMoved(this.onPage, this.history, move)) this.bring()
    this.visited(appPath)
    this.changed()
  }

  visited(place) {
    if (!this.hiding) getLibrary().visited(place)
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
      // In a private tab a page of SWARM never gets a tab of its own: it would be an ordinary one, under the member's account.
      if (behind && key.startsWith('/') && !this.tabs.active.private) this.openTab(key, { behind })
      else if (behind && !key.startsWith('/')) this.openWeb(key, { behind })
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
    this.out = true
    // Nothing private goes on out of sight.
    this.tabs.withoutPrivate()
    if (!this.tabs.active.hasOwnPage) this.onPage = this.tabs.active
    this.web.end()
    // The tabs wait as they are until somebody comes back.
    this.standby = true
    void this.load(OUT_OF_SIGHT)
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
    this.out = false
    this.tellSharing()
    if (this.standby) this.takeUp()
    if (this.tabs.active.hasOwnPage) this.web.show(this.tabs.active)
    if (this.window.isMinimized()) this.window.restore()
    this.window.show()
    // A Mac says only later that it is shown.
    hideTray()
    this.window.focus()
  }

  /** The tabs of the last time come on, in the page that runs already: loading it afresh would drop its peers. */
  takeUp() {
    this.standby = false
    if (this.maximized) this.window.maximize()
    this.maximized = false
    if (this.onPage.path !== OUT_OF_SIGHT) this.route(this.onPage.path, this.onPage.entry)
    else this.pageMoved(this.page.getURL(), true)
  }

  /** Tells the page whether its files may go to others. While it loads, Electron keeps this until it is there. */
  tellSharing() {
    if (this.page.isDestroyed() || !isAppUrl(this.page.getURL())) return
    this.page.executeJavaScript(`dispatchEvent(new CustomEvent('swarm:sharing', { detail: ${JSON.stringify(sharingNow(this.out))} })); 0`).catch(() => {})
  }

  layout() {
    if (this.window.isDestroyed()) return
    const { width, height } = this.window.getContentBounds()
    const bar = this.fullscreen ? 0 : TOOLBAR_HEIGHT
    const panel = !this.panel || this.fullscreen ? 0 : width < PANEL_BESIDE ? width : PANEL_WIDTH
    const bounds = { x: 0, y: barAtBottom() ? 0 : bar, width: width - panel, height: Math.max(0, height - bar) }
    this.view.setBounds(bounds)
    this.web.layout(bounds)
  }

  leaveFullscreen() {
    this.fullscreen = false
    this.window.setFullScreen(false)
    this.here.executeJavaScript('document.exitFullscreen().catch(() => {})').catch(() => {})
  }

  connectToolbar() {
    const actions = {
      go: (typed) => this.go(String(typed ?? '')),
      back: () => this.step(-1),
      forward: () => this.step(1),
      reload: () => this.reload(),
      stop: () => this.here.stop(),
      home: () => this.open('/'),
      newtab: () => this.newTab(),
      newprivate: () => this.newPrivateTab(),
      menu: () => showMainMenu(this),
      page: () => this.here.focus(),
      tab: (id) => this.showTab(this.tabs.find(id)),
      closetab: (id) => this.closeTab(this.tabs.find(id)),
      star: () => this.toggleBookmark(),
      update: () => this.update(),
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
    this.window.webContents.on('context-menu', (_event, params) => showEditMenu(this.window, this.window.webContents, params))
  }

  tell() {
    if (this.window.isDestroyed() || this.page.isDestroyed()) return
    const library = getLibrary()
    const { all, active } = this.tabs
    const { page: site } = this.web
    const at = site?.getURL()
    this.window.setTitle(`${(active.isWeb ? site?.getTitle() : !site && this.page.getTitle()) || pageTitle(active.path)} - Swarm Browser`)
    this.window.webContents.send('toolbar:state', {
      // Until a website is there, where it was asked to go. A private tab may be at a page of SWARM.
      address: at ? showAddress(at) || showPlace(at) : showPlace(active.path),
      private: active.private !== null,
      canGoBack: site ? site.navigationHistory.canGoBack() || all.includes(active.from) : active.canGoBack,
      canGoForward: site ? site.navigationHistory.canGoForward() : active.canGoForward,
      loading: this.here.isLoadingMainFrame(),
      atBottom: barAtBottom(),
      note: this.note,
      update: getAppUpdate()?.ready ?? null,
      tabs: all.map((tab) => ({ id: tab.id, title: (tab.isWeb && this.web.pageOf(tab)?.getTitle()) || pageTitle(tab.path), active: tab === active, private: tab.private !== null })),
      canStar: keepable(active.path) !== null,
      starred: library.isBookmarked(active.path),
      panel: this.panel && { name: this.panel, rows: library.rows(this.panel) }
    })
  }

  /** The person asked for the newest version: fetches it unless that was done already, and goes on with it. */
  async getNewest() {
    if (this.fetching) return
    this.fetching = true
    try {
      const update = getAppUpdate()
      // A copy that is not updated, such as one run from the source.
      if (!update?.how) return this.open('/download')
      if (!update.ready) {
        this.say('Getting the newest version. This can take a few minutes.', { stays: true })
        const found = await update.look()
        if (this.window.isDestroyed()) return
        this.say(found === 'newest' ? 'You have the newest version' : '')
        if (found === 'newest') return
      }
      if (update.ready) await this.update()
      else this.updateByHand()
    } finally {
      this.fetching = false
    }
  }

  updateByHand() {
    this.open('/download')
    this.say(getAppUpdate()?.how?.byHand
      ? 'Download the newest version here, and put it in the place of this one.'
      : 'The update did not work. Download it here instead.')
  }

  /** Goes on with the new version, after asking, or shows where to get it. */
  update() {
    return useNewVersion(app, {
      byHand: () => this.updateByHand(),
      refused: async (command) => {
        const { response } = await dialog.showMessageBox(this.window, {
          type: 'warning',
          message: 'The new version was not installed',
          detail: `Your system did not let Swarm Browser install it. It is downloaded already, so you can install it with this command in a terminal, and then open Swarm Browser again:\n\n${command}`,
          buttons: ['Copy the command', 'Close'],
          defaultId: 0,
          cancelId: 1
        })
        if (response === 0) clipboard.writeText(command)
      },
      ask: async (version) => (await dialog.showMessageBox(this.window, {
        type: 'question',
        message: `Restart to use Swarm Browser ${version}?`,
        detail: 'Your tabs come back. A call or game you are in ends. If you wait, the new version is there the next time you open Swarm Browser.',
        buttons: ['Restart', 'Later'],
        defaultId: 0,
        cancelId: 1
      })).response === 0
    })
  }

  /** Tells the page about a newer release of the site, which it then offers to move on to (appVersion.ts). */
  tellRelease({ release, id }) {
    if (this.page.isDestroyed() || !isAppUrl(this.page.getURL())) return
    this.page.executeJavaScript(`dispatchEvent(new CustomEvent('swarm:release', { detail: ${JSON.stringify({ release, id })} })), 0`).catch(() => {})
  }

  say(note, { stays = false } = {}) {
    this.note = note
    this.tell()
    clearTimeout(this.noteTimer)
    if (stays) return
    this.noteTimer = setTimeout(() => { this.note = ''; this.tell() }, NOTE_MS)
  }

  /** What the address bar does on Enter. */
  go(typed) {
    const target = readAddress(typed)
    if (!target) return this.say('That is not an address')
    if (target.external) this.openWeb(target.external)
    else this.open(target.path)
    this.here.focus()
  }

  /** Opens a page of SWARM or a website in this tab, or in one of its own kind when this is the other. */
  open(place) {
    if (!place.startsWith('/')) return this.openWeb(place)
    // A private tab stays private, whatever is opened in it.
    if (this.tabs.active.private) return this.web.toSwarm(this.tabs.active, place)
    if (this.tabs.active.isWeb) {
      if (!this.tabs.all.includes(this.onPage)) return this.openTab(place)
      this.showTab(this.onPage)
    }
    this.route(place)
  }

  /**
   * Opens a page of the app. When the app is already running this goes through
   * its own router, because loading it afresh would drop every peer and any
   * meeting (see src/components/routing/SwarmLinkInterceptor.tsx). `entry` is the
   * tab's own place when it goes back to one, or null for somewhere new.
   */
  route(appPath, entry = null) {
    const { page } = this
    this.history.expected = entry
    const load = () => this.load(appPath)
    if (!isAppUrl(page.getURL()) || page.isLoadingMainFrame()) return load()
    // SwarmLinkInterceptor cancels the event when the router took it.
    page.executeJavaScript(
      `!dispatchEvent(new CustomEvent('swarm:open', { cancelable: true, detail: ${JSON.stringify(appPath)} }))`
    ).then((taken) => taken || load(), load)
  }

  reload() {
    this.here.reload()
  }

  focusAddress() {
    this.window.webContents.focus()
    this.window.webContents.send('toolbar:focus')
  }

  /** What every page needs of the window, SWARM's or a website's. */
  connectScreen(page) {
    const { window } = this
    page.on('context-menu', (_event, params) => showContextMenu(this, page, params))
    page.on('enter-html-full-screen', () => { this.fullscreen = true; window.setFullScreen(true); this.layout() })
    page.on('leave-html-full-screen', () => { this.fullscreen = false; window.setFullScreen(false); this.layout() })
  }

  connectPage() {
    const { window, page } = this
    for (const event of ['did-start-loading', 'did-stop-loading', 'did-fail-load']) page.on(event, () => this.tell())
    page.on('did-navigate', (_event, url) => this.pageMoved(url, true))
    page.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) this.pageMoved(url, false) })
    page.on('did-navigate', () => this.hide())
    page.on('did-finish-load', () => {
      if (isAppUrl(page.getURL())) followWipe(page).catch((error) => console.error('The other copy was not looked at:', error.message))
    })
    page.on('did-fail-load', (_event, code, _text, _url, isMainFrame) => { if (isMainFrame && code !== -3) this.hide() })
    page.on('page-title-updated', () => this.tell())
    this.connectScreen(page)

    // Without this a page that asks "Leave site?" could never be closed.
    page.on('will-prevent-unload', (event) => {
      this.leaving = null // it answers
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
      this.standby = false
      this.out = false
      stayedOpen()
      stayWithVersion()
    })

    page.once('destroyed', () => {
      if (!window.isDestroyed()) window.close()
    })

    page.on('render-process-gone', async (_event, { reason }) => {
      if (reason === 'clean-exit' || window.isDestroyed()) return
      if (this.gaveUp) {
        this.gaveUp = false
        if (this.hiding && staysOpen()) void this.load(OUT_OF_SIGHT)
        else window.destroy()
        return
      }
      if (!window.isVisible()) {
        // Nobody is there to ask, and what is shared should stay available.
        if (staysOpen()) setTimeout(() => { if (!page.isDestroyed()) page.reload() }, REVIVE_MS)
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
      if (response === 0) page.reload()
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
      this.out = false
      const { width, height } = window.getNormalBounds()
      try {
        fs.writeFileSync(sizeFile(), JSON.stringify({ width, height, maximized: window.isMaximized() }))
      } catch { /* the size is a nicety */ }
      const last = BrowserWindow.getAllWindows().every((other) => other === window || !byFrame.has(other))
      void this.insist()
      if (last && staysOpen()) this.goOutOfSight()
      else this.page.close({ waitForBeforeUnload: true })
    })
    window.on('show', hideTray)
    // A page that hangs out of sight is seen by nobody and slows the whole computer. Ended, it is loaded anew (REVIVE_MS).
    const pulse = setInterval(async () => {
      if (!this.out || this.page.isDestroyed() || await this.answers(PATIENCE.outOfSight)) return
      if (this.out && !this.page.isDestroyed()) this.page.forcefullyCrashRenderer()
    }, PATIENCE.outOfSight * 1.5)
    window.on('closed', () => {
      clearInterval(pulse)
      clearTimeout(this.noteTimer)
      clearTimeout(this.bringTimer)
      // A view's page outlives a window that was destroyed outright.
      if (!this.page.isDestroyed()) this.page.close()
      this.web.forget()
    })
  }
}

const everyWindow = (action) => BrowserWindow.getAllWindows().forEach((window) => {
  const swarm = byFrame.get(window)
  if (swarm) action(swarm)
})

/** Whether the app runs with no window open. */
function outOfSight() {
  let out = true
  everyWindow((swarm) => { out &&= swarm.out })
  return out
}

whenSharingChanges(() => {
  const item = Menu.getApplicationMenu()?.getMenuItemById('keep-sharing')
  if (item) item.checked = keepsSharing()
  everyWindow((swarm) => swarm.tellSharing())
})

whenBarMoves(() => everyWindow((swarm) => { swarm.layout(); swarm.tell() }))

/** Shows bookmarks, history and downloads as they change, in every window, and follows what `ses` saves. */
function connectLibrary(ses, { listed = true } = {}) {
  const library = getLibrary()
  library.onChange = () => everyWindow((swarm) => swarm.tell())
  ses.on('will-download', (_event, item, contents) => {
    // What a private tab saves is on the computer, but not on the list.
    if (listed) library.download(item)
    item.once('done', () => everyWindow((swarm) => swarm.web.downloaded(contents)))
  })
}

/** SWARM's own page in one of the windows, also one that is out of sight, or null. */
function runningPage() {
  const window = BrowserWindow.getAllWindows().find((each) => byFrame.has(each))
  return window ? byFrame.get(window).page : null
}

/** Shows the window in use, or the one that went on out of sight, with `path` in a new tab if there is one. */
function showAnyWindow(path = null) {
  const window = BrowserWindow.getAllWindows().find((each) => byFrame.has(each))
  if (window) {
    byFrame.get(window).comeBack()
    if (path) byFrame.get(window).openLink(path)
  }
  return window ?? null
}

/** The Swarm Browser window that shows this page. */
function windowOfPage(contents) {
  return byPage.get(contents) ?? null
}

/** Gives a member's site or game, shown inside SWARM's page, its right-click menu. */
function connectSite(contents) {
  contents.on('context-menu', async (_event, params) => {
    const host = contents.hostWebContents
    const window = windowOfPage(host)?.window
    if (!window) return
    // The left button takes the focus into a site, the right one does not, and Paste would then reach nothing.
    await host.executeJavaScript(
      `[...document.querySelectorAll('webview')].find((each) => each.getWebContentsId() === ${contents.id})?.focus()`
    ).catch(() => {})
    if (!window.isDestroyed() && !contents.isDestroyed()) showEditMenu(window, contents, params)
  })
}

module.exports = { PATIENCE, SwarmWindow, connectLibrary, connectSite, everyWindow, outOfSight, runningPage, showAnyWindow, windowOfPage }
