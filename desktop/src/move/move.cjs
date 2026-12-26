'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { setTimeout } = require('node:timers/promises')
const { BrowserWindow } = require('electron')
const { HOSTED, OWN, readMove, writeMove } = require('../origin.cjs')

/** A move that failed is tried again after this long, or by another version of the app. */
const RETRY_MS = 24 * 60 * 60 * 1000
/** Most moves are over before a window would help. */
const SHOW_MS = 1500
const PAGE = '/swarm-move.html'
const WINDOW = {
  show: false,
  width: 640,
  height: 400,
  title: 'Swarm Browser',
  icon: path.join(__dirname, '../icon.png'),
  backgroundColor: '#14161c',
  autoHideMenuBar: true,
  webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
}

/** Copies the account from HOSTED to OWN (page/swarm-move.html). Resolves to what the page reports. */
async function copyAccount(session, { dir, show = true }) {
  const html = await fs.promises.readFile(path.join(__dirname, 'page/swarm-move.html'))
  const { bavail, bsize } = await fs.promises.statfs(dir)
  // Both addresses are answered here, so this needs no network and reaches nobody.
  session.protocol.handle('https', ({ url }) => {
    const { origin, pathname } = new URL(url)
    if (pathname !== PAGE || ![HOSTED, OWN].includes(origin)) return new Response(null, { status: 404 })
    return new Response(html, { headers: { 'content-type': 'text/html' } })
  })
  const window = new BrowserWindow({ ...WINDOW, webPreferences: { ...WINDOW.webPreferences, session } })
  const { webContents: page } = window
  const over = new AbortController()
  setTimeout(SHOW_MS, null, over).then(() => { if (show && !window.isDestroyed()) window.show() }, () => {})
  try {
    page.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: WINDOW }))
    const gone = new Promise((done) => {
      page.once('render-process-gone', () => done({ failed: 'the page stopped' }))
      window.once('closed', done)
    })
    const moved = page.loadURL(OWN + PAGE)
      .then(() => page.executeJavaScript(`moveHere(${JSON.stringify({ from: HOSTED, free: bavail * bsize })})`))
      .catch((error) => ({ failed: error.message }))
    const result = await Promise.race([gone, moved])
    if (window.isDestroyed()) return { closed: true }
    // The copied settings must be on the disk before the move is noted as done.
    session.flushStorageData()
    await setTimeout(500)
    return result
  } finally {
    over.abort()
    for (const each of BrowserWindow.getAllWindows()) each.destroy()
    session.protocol.unhandle('https')
  }
}

/**
 * Decides where the account is, moving it first when that is due. Resolves to
 * { origin } and, for a move that didn't happen, `failed`; or to { closed } when
 * the member closed the window, to be tried again at the next start.
 */
async function settleAddress(session, { dir, version, show, now = Date.now() }) {
  const move = readMove(dir)
  if (move.own === true) return { origin: OWN }
  if (move.own === false) return { origin: HOSTED }
  if (move.failed?.version === version && Math.abs(now - move.failed.at) < RETRY_MS) return { origin: HOSTED }
  const result = await copyAccount(session, { dir, show }).catch((error) => ({ failed: error.message }))
  if (result.closed) return { closed: true }
  if (!result.moved) {
    console.warn('The account stays at its old address:', result.failed)
    writeMove(dir, { failed: { at: now, version } })
    return { origin: HOSTED, failed: result.failed, need: result.need }
  }
  console.log(`The account is at the app's own address (${result.moved}, ${result.records ?? 0} records)`)
  writeMove(dir, { own: true, copied: result.moved !== 'nothing', movedAt: new Date(now).toISOString() })
  return { origin: OWN }
}

module.exports = { settleAddress, copyAccount }
