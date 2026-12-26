'use strict'

const path = require('node:path')
const { BrowserWindow, desktopCapturer, webContents } = require('electron')
const logic = require('./logic.cjs')

const PAGE = path.join(__dirname, 'picker.html')
const PRELOAD = path.join(__dirname, 'preload.cjs')

// True from the moment a request is accepted until it is answered.
let busy = false

/**
 * Let the SWARM site share the screen (navigator.mediaDevices.getDisplayMedia).
 * Refused requests reject in the page with an AbortError. `windowFor` gives the
 * window that shows a page.
 */
function installScreenPicker(session, { isAppUrl, windowFor }) {
  session.setDisplayMediaRequestHandler((request, callback) => {
    const answer = logic.once((reply) => {
      // null is Electron's way to refuse. It can still throw if the page has gone.
      try {
        callback(reply)
      } catch (error) {
        console.warn('Screen share: could not answer the page:', error.message)
      }
    })

    const contents = appContentsFor(request.frame, isAppUrl)
    const parent = contents && windowFor(contents)
    if (!parent || !request.videoRequested || busy) {
      answer(null)
      return
    }

    busy = true
    handleRequest(parent, contents, request.audioRequested)
      .catch((error) => {
        // Also the normal result of cancelling the system chooser on Wayland.
        console.warn('Screen share: nothing shared:', error?.message ?? error)
        return null
      })
      .then((reply) => {
        busy = false
        answer(reply)
      })
  })
}

/** The page that asked, or null if the request isn't the site's. */
function appContentsFor(frame, isAppUrl) {
  try {
    if (!frame || !isAppUrl(frame.url) || !frame.top || !isAppUrl(frame.top.url)) return null
    return webContents.fromFrame(frame) ?? null
  } catch {
    // The frame went away while we were looking at it.
    return null
  }
}

async function handleRequest(parent, contents, audioRequested) {
  const gone = watchForGone(parent, contents)
  try {
    const systemChooser = logic.usesSystemChooser(process.platform, process.env)
    const sources = await Promise.race([
      desktopCapturer.getSources(logic.sourceOptions(systemChooser)),
      gone.promise
    ])
    if (!sources) return null

    const plan = logic.planForSources(sources, systemChooser)
    if (!plan.pick) return logic.replyFor(plan.source, false)

    const soundOffered = logic.canShareSound(process.platform, audioRequested)
    const choice = await showPicker(parent, { items: sources.map(logic.toItem), soundOffered }, gone.promise)
    return logic.chooseReply(sources, choice, soundOffered)
  } finally {
    gone.stop()
  }
}

/** Resolves with null when the requesting page closes, crashes or moves on. */
function watchForGone(parent, contents) {
  const events = new AbortController()
  const promise = new Promise((resolve) => {
    const leave = () => resolve(null)
    const navigate = (details) => {
      if (details.isMainFrame && !details.isSameDocument) leave()
    }
    parent.once('closed', leave)
    contents.once('destroyed', leave)
    contents.once('render-process-gone', leave)
    contents.on('did-start-navigation', navigate)
    events.signal.addEventListener('abort', () => {
      parent.removeListener('closed', leave)
      contents.removeListener('destroyed', leave)
      contents.removeListener('render-process-gone', leave)
      contents.removeListener('did-start-navigation', navigate)
    })
  })
  return { promise, stop: () => events.abort() }
}

/** Resolves with { id, sound }, or null if cancelled. Never rejects. */
function showPicker(parent, details, gone) {
  return new Promise((resolve) => {
    const picker = new BrowserWindow({
      parent,
      modal: true,
      show: false,
      width: 760,
      height: 600,
      minWidth: 420,
      minHeight: 360,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      title: 'Share your screen',
      backgroundColor: '#14161c',
      webPreferences: {
        preload: PRELOAD,
        partition: 'screen-picker', // in memory, apart from the site's session
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
        spellcheck: false
      }
    })
    picker.removeMenu()

    const contents = picker.webContents
    const finish = (choice) => {
      resolve(choice)
      if (!picker.isDestroyed()) picker.destroy()
    }

    picker.once('closed', () => finish(null))
    contents.once('render-process-gone', () => finish(null))
    gone.then(() => finish(null))

    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())

    // contents.ipc only hears this window, unlike the shared ipcMain.
    contents.ipc.handle('screen-picker:details', () => details)
    contents.ipc.once('screen-picker:done', (_event, choice) => finish(choice))

    picker.once('ready-to-show', () => picker.show())
    picker.loadFile(PAGE).catch(() => finish(null))
  })
}

module.exports = { installScreenPicker }
