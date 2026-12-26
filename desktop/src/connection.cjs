'use strict'

const { net } = require('electron')
const { APP_ORIGIN, isAppUrl } = require('./address.cjs')
const { newestCopy, respond, saveNewest } = require('./offlineCopy.cjs')
const { Updates } = require('./updates.cjs')

const HOST_WAIT_MS = 6000

/**
 * Where the app's pages come from. Normally that is the live site, untouched.
 * When the site can't be reached, `goOffline` answers its address from the
 * copy on this device instead: the address stays the same, so the account and
 * everything stored under it are there either way. The next page load that
 * finds the site back returns to it.
 */
class Connection {
  constructor(session, { bundledDir, savedDir }) {
    this.session = session
    this.bundledDir = bundledDir
    this.savedDir = savedDir
    this.offline = false
    this.saving = null
  }

  /** Resolves false if there is no copy to use. `forced` never asks the host (smoke test). */
  async goOffline({ forced = false } = {}) {
    if (this.offline) return true
    const copy = await newestCopy(this.bundledDir, this.savedDir)
    if (!copy) return false
    if (this.offline) return true
    this.offline = true
    this.forced = forced
    this.copy = copy
    // The page that just failed comes from the copy, whatever the host says now.
    this.askHost = false
    this.session.protocol.handle('https', (request) => this.answer(request))
    return true
  }

  goLive() {
    if (!this.offline) return
    this.offline = false
    this.session.protocol.unhandle('https')
  }

  async answer(request) {
    const url = new URL(request.url)
    const live = () => this.session.fetch(request, { bypassCustomProtocolHandlers: true })
    if (url.origin !== APP_ORIGIN) return live()
    // The network clock and the update check only mean something from the host.
    if (url.pathname === '/version.json' || url.searchParams.has('clock')) return live()

    const isPage = request.headers.get('accept')?.includes('text/html')
    const ask = this.askHost && !this.forced
    if (isPage) this.askHost = true
    if (isPage && ask && await this.hostServes(request.url)) {
      this.goLive()
      // This load is still tied to the handler; the next one goes to the host.
      return new Response('<meta http-equiv="refresh" content="0">', { headers: { 'content-type': 'text/html' } })
    }
    // A release saved since then starts with a page, never in the middle of one.
    if (isPage && !url.pathname.endsWith('.html')) this.copy = await newestCopy(this.bundledDir, this.savedDir) ?? this.copy
    return respond(this.copy, request.url)
  }

  /** Asks for the very page, because a host in trouble may still serve other files. */
  async hostServes(url) {
    if (!net.isOnline()) return false
    try {
      const res = await this.session.fetch(url, {
        bypassCustomProtocolHandlers: true,
        cache: 'no-store',
        signal: AbortSignal.timeout(HOST_WAIT_MS)
      })
      return res.ok
    } catch {
      return false
    }
  }

  /** Brings the offline copy up to date with the newest published release, in the background. */
  save() {
    this.saving ??= (async () => {
      try {
        const current = await newestCopy(this.bundledDir, this.savedDir)
        const saved = await saveNewest({
          updates: new Updates((url, init) => this.session.fetch(url, { ...init, bypassCustomProtocolHandlers: true })),
          savedDir: this.savedDir,
          current
        })
        if (saved) console.log(`Offline copy is now release ${saved.list.release}`)
      } catch (error) {
        console.warn('Offline copy not updated:', error.message)
      } finally {
        this.saving = null
      }
    })()
    return this.saving
  }

  /**
   * Follows a window's page loads: a failed one moves to the offline copy, a
   * good one updates it.
   */
  watch(contents) {
    const fallBack = async (url) => {
      if (this.offline || !isAppUrl(url)) return
      if (await this.goOffline() && !contents.isDestroyed()) contents.loadURL(url).catch(() => {})
    }
    contents.on('did-fail-load', (_event, code, _text, url, isMainFrame) => {
      // -3 is a load that was replaced by another, not a failure.
      if (isMainFrame && code !== -3) void fallBack(url)
    })
    contents.on('did-navigate', (_event, url, status) => {
      if (status >= 500) void fallBack(url)
      // Offline means the site is gone. GitHub, where updates are, may well answer.
      else if (!this.forced && isAppUrl(url)) void this.save()
    })
  }
}

module.exports = { Connection }
