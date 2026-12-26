'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { app, BrowserWindow, WebContentsView, dialog, shell } = require('electron')
const { APP_ORIGIN, NEW_TAB, isAppUrl, readAddress, showAddress } = require('./address.cjs')
const { showContextMenu, showMainMenu } = require('./menus.cjs')
const { staysOpen, stayedOpen } = require('./keepSharing.cjs')
const { barAtBottom, whenBarMoves } = require('./barPlace.cjs')
const { showTray, hideTray } = require('./tray.cjs')
const { followWipe } = require('./move/otherCopy.cjs')

const TOOLBAR_HEIGHT = 44
const NOTE_MS = 6000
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

/**
 * One window: our toolbar at the top or the bottom, and the page in a view of its own over the rest.
 * The toolbar is the only part with a line to this process; the page has none.
 */
class SwarmWindow {
  constructor(connection, url, { show = true } = {}) {
    this.connection = connection
    this.note = ''
    this.fullscreen = false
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
    // webviewTag: the app shows members' sites in one, on siteSandbox.cjs's terms.
    this.view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: true } })
    this.view.setBackgroundColor(BACKGROUND)
    this.page = this.view.webContents
    this.window.contentView.addChildView(this.view)
    byPage.set(this.page, this)
    byFrame.set(this.window, this)

    this.connectToolbar()
    this.connectPage()
    this.connectWindow()
    if (maximized && show) this.window.maximize()
    this.layout()

    this.window.loadFile(path.join(__dirname, 'toolbar/toolbar.html')).catch(() => {})
    connection.watch(this.page)
      .then(() => this.page.loadURL(url))
      .catch((error) => { if (!this.page.isDestroyed()) console.error('The page did not open:', error.message) })
    this.page.focus()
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
    this.page.loadURL(`${APP_ORIGIN}/sites`).catch(() => {})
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
    this.view.setBounds({ x: 0, y: barAtBottom() ? 0 : bar, width, height: Math.max(0, height - bar) })
  }

  connectToolbar() {
    const { page } = this
    const actions = {
      go: (typed) => this.go(String(typed ?? '')),
      back: () => page.navigationHistory.goBack(),
      forward: () => page.navigationHistory.goForward(),
      reload: () => this.reload(),
      stop: () => page.stop(),
      home: () => this.open('/'),
      newtab: () => this.newTab(),
      menu: () => showMainMenu(this),
      page: () => page.focus()
    }
    // contents.ipc hears only this window's toolbar.
    this.window.webContents.ipc.on('toolbar', (_event, name, value) => {
      if (Object.hasOwn(actions, name)) actions[name](value)
    })
    this.window.webContents.on('did-finish-load', () => this.tell())
  }

  tell() {
    if (this.window.isDestroyed() || this.page.isDestroyed()) return
    this.window.webContents.send('toolbar:state', {
      address: showAddress(this.page.getURL()),
      canGoBack: this.page.navigationHistory.canGoBack(),
      canGoForward: this.page.navigationHistory.canGoForward(),
      loading: this.page.isLoadingMainFrame(),
      atBottom: barAtBottom(),
      note: this.note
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
   * meeting (see src/components/routing/SwarmLinkInterceptor.tsx).
   */
  open(appPath) {
    const url = `${APP_ORIGIN}${appPath}`
    const load = () => this.page.loadURL(url).catch(() => {})
    if (!isAppUrl(this.page.getURL()) || this.page.isLoadingMainFrame()) return load()
    // SwarmLinkInterceptor cancels the event when the router took it.
    this.page.executeJavaScript(
      `!dispatchEvent(new CustomEvent('swarm:open', { cancelable: true, detail: ${JSON.stringify(appPath)} }))`
    ).then((taken) => taken || load(), load)
  }

  /** The slim page with a search, the newest pages and a way to begin one. */
  newTab() {
    this.open(NEW_TAB)
    this.page.focus()
  }

  reload() {
    this.page.reload()
  }

  focusAddress() {
    this.window.webContents.focus()
    this.window.webContents.send('toolbar:focus')
  }

  connectPage() {
    const { page, window } = this
    for (const event of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading', 'did-fail-load']) {
      page.on(event, () => this.tell())
    }
    page.on('did-navigate', () => this.hide())
    page.on('did-finish-load', () => {
      if (isAppUrl(page.getURL())) followWipe(page).catch((error) => console.error('The other copy was not looked at:', error.message))
    })
    page.on('did-fail-load', (_event, code, _text, _url, isMainFrame) => { if (isMainFrame && code !== -3) this.hide() })
    page.on('page-title-updated', (_event, title) => {
      if (!window.isDestroyed()) window.setTitle(`${title} - Swarm Browser`)
    })
    page.on('context-menu', (_event, params) => showContextMenu(window, page, params))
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

    page.on('render-process-gone', async (_event, { reason }) => {
      if (reason === 'clean-exit' || window.isDestroyed()) return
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
    const { window, page } = this
    for (const event of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
      window.on(event, () => this.layout())
    }
    // Lets the page save (and object) before the window goes: closing a window
    // on its own would drop the view without its unload events.
    let pageClosed = false
    page.once('destroyed', () => {
      pageClosed = true
      if (!window.isDestroyed()) window.close()
    })
    window.on('close', (event) => {
      if (pageClosed) return
      event.preventDefault()
      if (this.hiding && staysOpen()) return
      this.hiding = false
      const { width, height } = window.getNormalBounds()
      try {
        fs.writeFileSync(sizeFile(), JSON.stringify({ width, height, maximized: window.isMaximized() }))
      } catch { /* the size is a nicety */ }
      const last = BrowserWindow.getAllWindows().every((other) => other === window || !byFrame.has(other))
      if (last && staysOpen()) this.goOutOfSight()
      else page.close({ waitForBeforeUnload: true })
    })
    window.on('show', hideTray)
    window.on('closed', () => {
      clearTimeout(this.noteTimer)
      // A view's page outlives a window that was destroyed outright.
      if (!page.isDestroyed()) page.close()
    })
  }
}

whenBarMoves(() => {
  for (const window of BrowserWindow.getAllWindows()) {
    byFrame.get(window)?.layout()
    byFrame.get(window)?.tell()
  }
})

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

module.exports = { SwarmWindow, showAnyWindow, windowOfPage }
