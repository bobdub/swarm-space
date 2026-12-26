'use strict'

const { APP_ORIGIN, isAppUrl } = require('./address.cjs')
const { copies, respond, saveNewest } = require('./offlineCopy.cjs')
const { Updates } = require('./updates.cjs')

/** Only its clock is read: a page can't tell the time from files on the device. */
const CLOCK = 'https://github.com/robots.txt'
const CLOCK_WAIT_MS = 6000

/**
 * Where the app's pages come from: always the newest checked copy on this device,
 * never the host the address names. The address is only the name under which the
 * browser keeps the member's account, so changing it would strand the account
 * (docs/features/swarm-browser.md).
 *
 * Requests are answered through Chromium's own interception, which touches this one
 * address. `session.protocol.handle` would take every https request of the page with
 * it, and lose their CORS checks, cookies rules, redirects and streaming.
 */
class Connection {
  constructor(session, { bundledDir, savedDir }) {
    this.session = session
    this.bundledDir = bundledDir
    this.savedDir = savedDir
    this.copies = null
    this.saving = null
  }

  /** Newest first. Read again for each page, so a refresh moves on to a release saved meanwhile. */
  async look() {
    const found = await copies(this.bundledDir, this.savedDir)
    if (found.length) this.copies = found
    return this.copies
  }

  /** What the app's address answers. */
  async answer(url, { method = 'GET', isPage = false } = {}) {
    const { pathname, searchParams } = new URL(url)
    if (searchParams.has('clock')) return this.clock()
    if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405 })
    const isVersion = pathname === '/version.json'
    const found = isPage || isVersion || !this.copies ? await this.look() : this.copies
    if (!found) return new Response('Swarm Browser is damaged. Install it again: your account stays.', { status: 500 })
    if (isVersion) {
      const { release, id } = found[0].list
      return Response.json({ release, id }, { headers: { 'cache-control': 'no-store' } })
    }
    return respond(found, url)
  }

  async clock() {
    try {
      const res = await this.session.fetch(CLOCK, {
        method: 'HEAD', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(CLOCK_WAIT_MS)
      })
      const date = res.headers.get('date')
      if (date) return new Response(null, { headers: { date, 'cache-control': 'no-store' } })
    } catch { /* offline: the page keeps the clock it has */ }
    return new Response(null, { status: 503 })
  }

  /** Brings the saved copy up to date with the newest published release, in the background. */
  save() {
    this.saving ??= (async () => {
      try {
        const [current] = await copies(this.bundledDir, this.savedDir)
        const saved = await saveNewest({
          updates: new Updates((url, init) => this.session.fetch(url, init)),
          savedDir: this.savedDir,
          current
        })
        if (saved) console.log(`The saved copy is now release ${saved.list.release}`)
      } catch (error) {
        console.warn('The saved copy was not updated:', error.message)
      } finally {
        this.saving = null
      }
    })()
    return this.saving
  }

  /** Answers for a page from now on. Load nothing in it before this has resolved. */
  async watch(contents) {
    const { debugger: line } = contents
    const fulfil = async ({ requestId, request, resourceType }) => {
      let res
      try {
        res = await this.answer(request.url, { method: request.method, isPage: resourceType === 'Document' })
      } catch (error) {
        console.error(`No answer for ${request.url}:`, error.message)
        res = new Response(null, { status: 500 })
      }
      await line.sendCommand('Fetch.fulfillRequest', {
        requestId,
        responseCode: res.status,
        responseHeaders: [...res.headers].map(([name, value]) => ({ name, value })),
        body: Buffer.from(await res.arrayBuffer()).toString('base64')
      })
    }
    line.on('message', (_event, method, params) => {
      // The page may be gone before its answer; that is no failure.
      if (method === 'Fetch.requestPaused') fulfil(params).catch(() => {})
    })
    // This covers the page's frames, and what its workers fetch, but not the file a worker
    // starts from: the app builds its workers in ("?worker&inline"). Target.setAutoAttach
    // doesn't help, and leaves workers paused for good.
    const attach = async () => {
      line.attach('1.3')
      await line.sendCommand('Fetch.enable', { patterns: [{ urlPattern: `${APP_ORIGIN}/*` }] })
    }
    // Later, because a page that is closing also detaches, before it counts as destroyed:
    // attaching to it again right away would keep the app from ever quitting.
    line.on('detach', () => setImmediate(() => {
      if (contents.isDestroyed() || line.isAttached()) return
      attach().catch((error) => console.error('Lost hold of the page:', error.message))
    }))
    contents.on('did-navigate', (_event, url) => { if (isAppUrl(url)) void this.save() })
    await attach()
  }
}

module.exports = { Connection }
