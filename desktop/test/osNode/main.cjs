'use strict'

// Run by osNode.test.cjs inside Electron: two small sites in place of SWARM's, and a door in place of the one of SwarmOS's
// node (os/node/src/door.ts) that says back what it hears.

const { createHash } = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, session, webContents } = require('electron')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-os-node-test-'))
app.setPath('userData', path.join(root, 'data'))

const { APP_ORIGIN, isAppUrl } = require('../../src/address.cjs')
const { Connection } = require('../../src/connection.cjs')
const { LocalServices } = require('../../src/localServices.cjs')
const { OsNode } = require('../../src/osNode.cjs')

function site(dir, says) {
  const text = `<title>SWARM</title><p>${says}`
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), text)
  fs.writeFileSync(path.join(dir, 'offline-files.json'), JSON.stringify({
    release: 1, id: 'r1', hosts: [new URL(APP_ORIGIN).host], files: { 'index.html': createHash('sha256').update(text).digest('hex') }, frames: {}
  }))
  return dir
}

async function main() {
  const own = site(path.join(root, 'web'), 'own page'), theirs = site(path.join(root, 'node/web'), 'page of the node')
  await session.defaultSession.setProxy({ mode: 'direct' })

  const lines = new Set()
  let shows = true
  let moving = false
  const told = []
  let shares = { on: false, out: true }
  const openDoor = () => new Promise((resolve) => {
    const door = net.createServer({ allowHalfOpen: true }, (socket) => {
      let heard = '', line = null
      lines.add(socket.on('error', () => {}).on('close', () => lines.delete(socket)))
      socket.setEncoding('utf8').on('data', (part) => {
        heard += part
        for (let at = heard.indexOf('\n'); at >= 0; at = heard.indexOf('\n')) {
          const text = heard.slice(0, at)
          heard = heard.slice(at + 1)
          if (line) { if (text === 'end') socket.end(); else socket.write(`${line}: ${text}\n`); continue }
          const { ask, choice } = JSON.parse(text)
          if (['storage', 'mesh', 'local'].includes(ask)) { line = ask; continue }
          if (ask === 'sharing' && choice?.on !== undefined && typeof choice.on !== 'boolean') { socket.end('{"error":"no"}\n'); continue }
          if (ask === 'sharing') shares = { ...shares, ...choice }
          if (['moved', 'unmoved'].includes(ask)) { told.push(ask); moving = false; socket.end('{}\n'); continue }
          socket.end(`${JSON.stringify({ status: moving ? { moving } : { phase: 'online' }, page: shows ? { dir: theirs } : { error: 'none' }, sharing: shares }[ask] ?? { error: 'unknown' })}\n`)
        }
      })
    })
    door.listen(path.join(root, 'swarm-node.sock'), () => resolve(async () => {
      for (const each of lines) each.destroy()
      await new Promise((done) => door.close(done))
    }))
  })

  const lives = path.join(root, 'lives')
  // As in main.cjs.
  const entries = () => webContents.getAllWebContents().filter((each) => isAppUrl(each.getURL())).map(({ navigationHistory: pages }) =>
    Buffer.from(pages.getEntryAtIndex(pages.getActiveIndex())?.pageState ?? '', 'base64'))
  const node = new OsNode({ origin: APP_ORIGIN, lives, entries, run: root })
  const account = { offer: () => ({ name: 'the set-up' }), take: () => ({}) }
  const followed = []
  const sharing = { offer: () => ({ on: false, out: false, app: true }), take: () => ({ app: true }), follow: ({ on }) => followed.push(on) }
  const connection = new Connection(session.defaultSession, {
    bundledDir: own, savedDir: path.join(root, 'saved'), version: '1.12.98', node,
    services: new LocalServices({ account: node.without(account), sharing: node.sharing(sharing), node })
  })
  connection.save = async () => {}
  const open = async (options) => {
    const { webContents } = new BrowserWindow({ show: false, webPreferences: { sandbox: true, ...(options?.isPrivate && { partition: 'private-test' }) } })
    await connection.watch(webContents, options)
    return webContents
  }
  const page = await open(), hidden = await open({ isPrivate: true })
  const run = (code, where = page) => where.executeJavaScript(`(async () => { ${code} })()`)
  const load = async (where = page) => {
    await where.loadURL(`${APP_ORIGIN}/brain`)
    return run('return document.body.innerText', where)
  }
  const line = `const line = (url, say) => new Promise((done) => {
    const socket = new WebSocket(url)
    socket.onopen = () => socket.send(say)
    socket.onmessage = ({ data }) => { done(data); socket.close() }
    socket.onclose = ({ code }) => done('closed ' + code)
  }); const { url } = await (await fetch('/?local=node')).json();`
  const seen = {}

  seen.before = [await load(), await run('return (await fetch("/?local=node")).status'),
    await run('return (await (await fetch("/?local=account")).json()).name'), await run('return (await (await fetch("/?local=sharing")).json()).app')]

  // One that runs and has no page, as while a new version is put in its place.
  shows = false
  let close = await openDoor()
  seen.withoutPage = [await load(), await load(hidden), await run('return (await fetch("/?local=account")).status')]
  shows = true
  fs.writeFileSync(lives, `${path.join(root, 'node')}\n`)
  seen.page = await load()
  seen.account = await run('return (await fetch("/?local=account")).status')
  seen.said = await run(`${line} return Promise.all(['storage', 'mesh', 'local'].map((each) => line(url + '/' + each, 'hello')))`)
  seen.large = await run(`${line} return (await line(url + '/storage', 'x'.repeat(3_000_000 - 9))).length`)
  seen.ended = await run(`${line} return (await line(url + '/mesh', 'end')).startsWith('closed')`)

  const { url } = await run('return (await fetch("/?local=node")).json()')
  const stranger = new BrowserWindow({ show: false, webPreferences: { sandbox: true } }).webContents
  await stranger.loadURL('data:text/html,x')
  const knock = (at) => `return new Promise((done) => { const socket = new WebSocket(${JSON.stringify(at)}); socket.onopen = () => done('open'); socket.onclose = ({ code }) => done('closed ' + code) })`
  seen.refused = [await run(knock(`${url}/mesh`), stranger), await run(knock(`${url.slice(0, -1)}x/mesh`)), await run(knock(`${url}/status`))]
  seen.private = [await load(hidden), await run('return (await fetch("/?local=node")).status', hidden)]
  const choose = (body) => `const res = await fetch('/?local=sharing', { method: 'POST', body: ${JSON.stringify(JSON.stringify(body))} }); return res.ok ? res.json() : res.status`
  seen.sharing = [await run('return (await fetch("/?local=sharing")).json()'), await run(choose({ on: true })), await run(choose({ on: 'yes' })), followed]

  // The account goes from this browser to the node, and with it keys that no script can read.
  const tell = (body) => `const say = async (body) => { const res = await fetch('/?local=node', { method: 'POST', body: JSON.stringify(body) }); return res.ok ? res.json() : res.status }; ${body}`
  const word = `keys-${require('node:crypto').randomUUID()}`
  const closed = tell(`
    const { subtle } = crypto, same = (a, b) => String(new Uint8Array(a)) === String(new Uint8Array(b)), text = new TextEncoder().encode('hello'), how = { name: 'AES-GCM', iv: new Uint8Array(12) }
    const lock = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const pen = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']))
    const half = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-384' }, false, ['deriveBits']))
    const stamp = await subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const seed = await subtle.importKey('raw', text, 'HKDF', false, ['deriveBits'])
    const keys = [lock, pen.privateKey, half.privateKey, stamp, seed]
    history.replaceState({ word: '${word}', keys }, '')
    const { keys: said } = await say({ keys: 5, word: '${word}' })
    history.replaceState(null, '')
    const [l, p, h, s, d] = await Promise.all(said.map(({ format, bytes }, at) => subtle.importKey(format, Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0)), keys[at].algorithm, false, keys[at].usages)))
    const from = (key) => subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: text, info: text }, key, 256)
    return [same(await subtle.encrypt(how, lock, text), await subtle.encrypt(how, l, text)),
      await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pen.publicKey, await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, p, text), text),
      same(await subtle.deriveBits({ name: 'ECDH', public: half.publicKey }, half.privateKey, 384), await subtle.deriveBits({ name: 'ECDH', public: half.publicKey }, h, 384)),
      same(await subtle.sign('HMAC', stamp, text), await subtle.sign('HMAC', s, text)), same(await from(seed), await from(d))]`)
  seen.notMoving = [await run(tell(`return say({ keys: 1, word: '${word}' })`)), await run(tell('return say({ moved: 3 })'))]
  moving = true
  seen.moving = await run('return (await (await fetch("/?local=node")).json()).moving')
  seen.keys = await run(closed)
  seen.odd = [await run(tell("return say({ keys: 1, word: 'https' })")), await run(tell('return say({ moved: 3 })'), hidden), await run(tell('return say({ moved: 3 })')), told.join()]

  await close()
  // It answers 503, which Electron shows as any page. The page looks again by itself.
  seen.waits = await load()
  seen.privateWaits = await load(hidden)
  const back = new Promise((resolve) => page.on('did-finish-load', async () => {
    const says = await run('return document.body.innerText')
    if (says !== seen.waits) resolve(says)
  }))
  close = await openDoor()
  seen.back = await back
  fs.rmSync(path.join(theirs, 'index.html'))
  seen.broken = await load()
  fs.rmSync(theirs, { recursive: true })
  shows = false
  seen.gone = await load()
  await close()
  fs.rmSync(path.join(root, 'node'), { recursive: true })
  seen.removed = await load()

  node.close()
  console.log(`RESULT ${JSON.stringify(seen)}`)
  fs.rmSync(root, { recursive: true, force: true })
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
