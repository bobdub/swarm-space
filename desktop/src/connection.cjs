'use strict'

const path = require('node:path')
const { APP_ORIGIN, isAppUrl } = require('./address.cjs')
const { HOSTED } = require('./origin.cjs')
const { copies, fileFor, find, send, sha256, saveNewest } = require('./offlineCopy.cjs')
const { Updates } = require('./updates.cjs')

/** Only its clock is read: a page can't tell the time from files on the device. */
const CLOCK = 'https://github.com/robots.txt'
const CLOCK_WAIT_MS = 6000

/** SwarmOS has SWARM's engine, and starts it or puts a newer one in its place. */
const waitForNode = () => new Response(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>SWARM</title>
<style>body{display:grid;place-items:center;height:100vh;margin:0;font:16px system-ui;background:#0b0f1a;color:#dbe4ff}</style><p>SwarmOS is starting SWARM…`, {
  status: 503, headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
})

/** For a file that comes from the hosted site, when this device's own is missing or damaged. */
const HOST_WAIT_MS = 15_000

/**
 * Where the app's pages come from: always the newest checked copy on this device,
 * and a host only for what that copy can't give (`fromHost`). The address is only the name under which the
 * browser keeps the member's account (origin.cjs).
 *
 * Requests are answered through Chromium's own interception, which touches this one
 * address. `session.protocol.handle` would take every https request of the page with
 * it, and lose their CORS checks, cookies rules, redirects and streaming.
 */
class Connection {
  constructor(session, { bundledDir, savedDir, version, services = null, swarmos = null, node = null }) {
    this.session = session
    /** What the page may reach on this computer (localServices.cjs), if this app has any. */
    this.services = services
    /** Where the page says who signed in, on a SwarmOS (swarmosLink.cjs), if this app has it. */
    this.swarmos = swarmos
    /** SwarmOS's own engine, whose window this app is when there is one (osNode.cjs). */
    this.node = node
    this.bundledDir = bundledDir
    this.savedDir = savedDir
    /** The app's own. The page tells members of an app without one that it can't update itself (src/lib/app/oldApp.ts). */
    this.version = version
    this.copies = []
    /** The page that came with SwarmOS's node. Private tabs never get that one. */
    this.nodeCopies = []
    /** The page came from a host, so files this device doesn't know are that page's. */
    this.hosted = false
    this.saving = null
    /** Told the file list of a release that was saved. */
    this.onSaved = () => {}
  }

  /** Newest first. Read again for each page, so a refresh moves on to a release saved meanwhile. */
  async look() {
    const found = await copies(this.bundledDir, this.savedDir)
    this.copies = found
    return found
  }

  /** As `look`, for a page: that of SwarmOS's node when there is one, or null while that has to be waited for. */
  async lookForPage(isPrivate) {
    const node = isPrivate ? null : await this.node?.page()
    if (node?.wait) return null
    this.nodeCopies = node ? await copies(node.dir, path.join(node.dir, 'none')) : this.nodeCopies
    return node ? this.nodeCopies : this.look()
  }

  /** What the app's address answers. */
  async answer(url, { method = 'GET', isPage = false, origin = null, body = null, isPrivate = false } = {}) {
    const { pathname, searchParams } = new URL(url)
    if (searchParams.has('clock')) return this.clock()
    if (searchParams.has('swarmos-link') && !isPage) return this.link(method, origin, body, isPrivate)
    if (searchParams.has('local') && !isPage && method === 'POST') return this.say(searchParams.get('local'), origin, body, isPrivate)
    if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405 })
    // swarm://local/<service>. Releases from before 31 December 2026 ask for the miner's by its own name. Only a page at this address gets to read it.
    if ((searchParams.has('local') || searchParams.has('mintme-bridge')) && !isPage) {
      const offer = await this.services?.offer(searchParams.get('local') ?? 'mintme-bridge', { isPrivate })
      return Response.json(offer ?? { url: null }, { status: offer ? 200 : 404, headers: { 'cache-control': 'no-store' } })
    }
    const isVersion = pathname === '/version.json'
    const isNew = isPage || isVersion || !(this.copies.length || this.nodeCopies.length)
    const found = isNew ? await this.lookForPage(isPrivate) : [...this.nodeCopies, ...this.copies]
    if (!found) return isPage ? waitForNode() : new Response(null, { status: 503 })
    if (isVersion && found.length && !this.hosted) {
      const { release, id } = found[0].list
      return Response.json({ release, id, app: this.version }, { headers: { 'cache-control': 'no-store' } })
    }
    const name = fileFor(pathname)
    if (!name) return new Response('Bad address', { status: 400 })
    const { bytes, listed } = await find(found, name)
    const isApp = name === 'index.html'
    if (bytes) {
      if (isApp) this.hosted = false
      return send(name, bytes)
    }
    if (!isApp && !listed && !this.hosted && found.length) return new Response('Not found', { status: 404 })
    // A page from the host would start an engine of its own beside the node's.
    if (isApp && found === this.nodeCopies) return new Response(null, { status: 503 })
    const theirs = await this.fromHost(name, isApp || this.hosted ? null : found.map(({ list }) => list.files[name]))
    if (theirs && isApp) this.hosted = true
    if (theirs) return send(name, theirs)
    if (!isApp) return new Response('Not found', { status: 404 })
    return new Response('<!doctype html><meta charset="utf-8"><p>Some files of Swarm Browser are missing, and the internet can\'t be reached for them. Connect and refresh, or install it again: your account stays.', {
      status: 503, headers: { 'content-type': 'text/html' }
    })
  }

  /**
   * Asked by src/lib/app/swarmosLink.ts. What is said may hold a password, so it goes to SwarmOS on this computer and nowhere
   * else. Every page can send something to this address without reading the answer. Only SWARM's own is listened to.
   */
  link(method, origin, body, isPrivate) {
    // Who signs in in a private tab is nobody's business, SwarmOS's included.
    const here = !isPrivate && (this.swarmos?.available() ?? false)
    if (method === 'GET') return Response.json({ swarmos: here }, { headers: { 'cache-control': 'no-store' } })
    if (method !== 'POST') return new Response(null, { status: 405 })
    if (!here) return new Response(null, { status: 404 })
    if (origin !== APP_ORIGIN) return new Response(null, { status: 403 })
    return new Response(null, { status: this.swarmos.tell(body) ? 202 : 400 })
  }

  /** What SWARM's page says to a service of this computer. Other pages can send here too, and are not listened to. */
  async say(service, origin, body, isPrivate) {
    if (origin !== APP_ORIGIN) return new Response(null, { status: 403 })
    const answer = await this.services?.take(service, body, { isPrivate })
    return Response.json(answer ?? {}, { status: answer ? 200 : 400, headers: { 'cache-control': 'no-store' } })
  }

  /** The hosted site's own file, or null. Only one with a hash in `hashes` counts, when there are any to go by. */
  async fromHost(name, hashes) {
    try {
      const res = await this.session.fetch(`${HOSTED}/${name === 'index.html' ? '' : encodeURI(name)}`, {
        cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(HOST_WAIT_MS)
      })
      // It answers with its page for a file it doesn't have.
      const isPage = res.headers.get('content-type')?.includes('text/html') ?? false
      if (!res.ok || isPage !== name.endsWith('.html')) return null
      const bytes = Buffer.from(await res.arrayBuffer())
      if (hashes && !hashes.includes(sha256(bytes))) return null
      console.warn(`${name} came from ${HOSTED}`)
      return bytes
    } catch {
      return null
    }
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
        if (!saved) return
        console.log(`The saved copy is now release ${saved.list.release}`)
        this.onSaved(saved.list)
      } catch (error) {
        console.warn('The saved copy was not updated:', error.message)
      } finally {
        this.saving = null
      }
    })()
    return this.saving
  }

  /**
   * Answers for a page from now on. Load nothing in it before this has resolved. `only` is for a page that also
   * shows websites: it is given what kind of file is asked for, and what it turns away is not answered at all.
   */
  async watch(contents, { only = null, isPrivate = false } = {}) {
    const { debugger: line } = contents
    const fulfil = async ({ requestId, request, resourceType }) => {
      if (only && !only(resourceType)) return line.sendCommand('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
      let res
      try {
        res = await this.answer(request.url, {
          method: request.method,
          isPage: resourceType === 'Document',
          isPrivate,
          origin: Object.entries(request.headers).find(([name]) => name.toLowerCase() === 'origin')?.[1] ?? null,
          body: request.postData ?? null
        })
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
