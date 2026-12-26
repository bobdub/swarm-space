'use strict'

// Run by move.test.cjs inside Electron: `main.cjs <profile> <step>`. Each step is a start of the
// app on the same profile, up to where the app itself would open.

const { app, BrowserWindow, protocol, session } = require('electron')
const { HOSTED, OWN, settle, readMove, writeMove } = require('../../src/origin.cjs')
const { settleAddress } = require('../../src/move/move.cjs')

const [dir, step] = process.argv.slice(2)
app.setPath('userData', dir)
app.on('window-all-closed', () => {})

const helpers = `
  const reply = (r) => new Promise((done, fail) => { r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error) })
  const all = (t) => new Promise((done, fail) => { t.oncomplete = done; t.onabort = () => fail(t.error) })
`

/** An account in the ways SWARM really keeps one: locked keys, blobs, bytes, indexes, keys of every kind. */
const SEED = `${helpers}
  localStorage.setItem('me', '{"id":"alice"}')
  const open = indexedDB.open('swarm-groupware', 7)
  open.onupgradeneeded = () => {
    open.result.createObjectStore('keys')
    const posts = open.result.createObjectStore('posts', { keyPath: 'id', autoIncrement: true })
    posts.createIndex('byAuthor', ['author', 'at'], { unique: false })
    posts.createIndex('byTag', 'tags', { multiEntry: true })
    open.result.createObjectStore('empty', { keyPath: ['a', 'b.c'] })
  }
  const db = await reply(open)
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  const t = db.transaction(['keys', 'posts'], 'readwrite')
  t.objectStore('keys').put(pair, 'host')
  t.objectStore('keys').put(new Map([['when', new Date(5)], ['set', new Set([1n, NaN, undefined])]]), ['a', 2])
  t.objectStore('keys').put(null, new Date(9))
  for (let i = 0; i < COUNT; i++) {
    t.objectStore('posts').add({ author: 'u' + i % 7, at: i, tags: ['t' + i % 3, 'all'], bytes: new Uint8Array(SIZE).fill(i), blob: new Blob(['b' + i], { type: 'text/x' }) })
  }
  await all(t)
  db.close()
  const handles = indexedDB.open('external-storage-handles', 1)
  handles.onupgradeneeded = () => handles.result.createObjectStore('handles')
  ;(await reply(handles)).close()
`

const LOOK = `${helpers}
  const names = (await indexedDB.databases()).map(({ name }) => name).sort()
  if (!names.includes('swarm-groupware')) return { names, me: localStorage.getItem('me') }
  const db = await reply(indexedDB.open('swarm-groupware'))
  const t = db.transaction(['keys', 'posts'])
  const [pair, map, posts, tagged] = await Promise.all([
    reply(t.objectStore('keys').get('host')), reply(t.objectStore('keys').get(['a', 2])),
    reply(t.objectStore('posts').getAll()), reply(t.objectStore('posts').index('byTag').count('t1'))
  ])
  const data = new Uint8Array(5)
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, data)
  const result = {
    names, me: localStorage.getItem('me'), version: db.version, stores: [...db.objectStoreNames], posts: posts.length, tagged,
    intact: posts.every((post, i) => post.bytes.every((byte) => byte === i % 256)), blob: await posts[9].blob.text() + posts[9].blob.type,
    set: map.get('set').size, locked: !pair.privateKey.extractable,
    signs: await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, signature, data)
  }
  db.close()
  return result
`

/** Runs something in a page at an address, as the app would later. */
async function at(origin, code) {
  protocol.handle('https', () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }))
  const window = new BrowserWindow({ show: false })
  await window.loadURL(`${origin}/`)
  const result = await window.webContents.executeJavaScript(`(async () => { ${code} })()`)
  session.defaultSession.flushStorageData()
  window.destroy()
  protocol.unhandle('https')
  return result
}

const seed = (count, size) => at(HOSTED, SEED.replace('COUNT', count).replace('SIZE', size))
const move = (options) => settleAddress(session.defaultSession, { dir, version: '1', show: false, ...options })

const steps = {
  async fresh() {
    return { result: await move(), note: readMove(dir) }
  },
  async seed() {
    return seed(300, 20_000)
  },
  async move() {
    const result = await move()
    return { result, note: readMove(dir), here: await at(OWN, LOOK), there: await at(HOSTED, LOOK) }
  },
  async lostNote() {
    await at(OWN, "localStorage.setItem('me', 'newer')")
    writeMove(dir, {})
    return { result: await move(), me: await at(OWN, "return localStorage.getItem('me')") }
  },
  /** Ends without any goodbye once half of it is copied, as when the power fails. */
  async cut() {
    app.on('browser-window-created', (_event, { webContents: page }) => {
      setInterval(async () => {
        const done = await page.executeJavaScript("document.querySelector('progress').value").catch(() => 0)
        if (done > 0.3 && done < 1) process.kill(process.pid, 'SIGKILL')
      }, 5)
    })
    return { finished: await move() }
  },
  /** Something no other address can hold. */
  async impossible() {
    await at(HOSTED, `${helpers}
      const open = indexedDB.open('odd', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('odd')
      const db = await reply(open)
      const t = db.transaction('odd', 'readwrite')
      t.objectStore('odd').put(new ImageData(1, 1), 'x')
      await all(t)`)
    const first = await move()
    const soon = await move()
    return { first, soon, there: await at(HOSTED, LOOK), note: readMove(dir) }
  },
  async possible() {
    await at(HOSTED, "indexedDB.deleteDatabase('odd')")
    return { nextVersion: await move({ version: '2' }), here: await at(OWN, LOOK) }
  },
  async full() {
    const { statfs } = require('node:fs').promises
    require('node:fs').promises.statfs = async (path) => ({ ...(await statfs(path)), bavail: 10 })
    return { result: await move(), there: await at(HOSTED, LOOK) }
  },
  /** The member deletes the account from this device. */
  async wipe() {
    settle(OWN)
    const { followWipe, hasOtherCopy } = require('../../src/move/otherCopy.cjs')
    const had = hasOtherCopy()
    protocol.handle('https', () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }))
    const { webContents: page } = new BrowserWindow({ show: false })
    await page.loadURL(`${OWN}/`)
    await followWipe(page)
    const before = await page.executeJavaScript("localStorage.getItem('swarm-browser:wiped')")
    await page.executeJavaScript("localStorage.clear(); localStorage.setItem('swarm-browser:wiped', 'x')")
    const kept = hasOtherCopy()
    await followWipe(page)
    protocol.unhandle('https')
    return { had, before, kept, has: hasOtherCopy(), there: await at(HOSTED, LOOK) }
  }
}

app.whenReady().then(() => steps[step]()).then((result) => {
  console.log(`RESULT ${JSON.stringify(result ?? null)}`)
  app.exit(0)
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
