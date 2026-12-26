'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { EventEmitter } = require('node:events')
const { createHash, generateKeyPairSync, sign } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { gzipSync } = require('node:zlib')
const { APP_ORIGIN, NEW_TAB, isAppUrl, toAppUrl, readAddress, showAddress, keepable, pageTitle, isRoom, needsPeers, isSystemLink, isAllowed } = require('../src/address.cjs')
const { newestCopy, respond, saveNewest, readList } = require('../src/offlineCopy.cjs')
const { Connection } = require('../src/connection.cjs')
const { Updates } = require('../src/updates.cjs')

const sha = (text) => createHash('sha256').update(text).digest('hex')
const page = (script) => `<script src="/assets/${script}"></script>`

function site(release, files) {
  const list = { release, id: `r${release}`, files: Object.fromEntries(Object.entries(files).map(([n, t]) => [n, sha(t)])) }
  return { list, files: { ...files, 'offline-files.json': JSON.stringify(list) } }
}
function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
}
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const sized = (bytes) => {
  const size = Buffer.alloc(4)
  size.writeUInt32BE(bytes.length)
  return Buffer.concat([size, Buffer.from(bytes)])
}
const pack = (files) => gzipSync(Buffer.concat(Object.entries(files).flatMap(([name, text]) => [sized(Buffer.from(name)), sized(Buffer.from(text))])))

/** The published release, as scripts/app-release.mjs makes it. */
function published({ list, files }, { key = privateKey, text = JSON.stringify(list) } = {}) {
  const asked = []
  const media = Object.entries(files).filter(([name]) => name.startsWith('sounds/'))
  const app = Object.entries(files).filter(([name]) => !name.startsWith('sounds/') && name !== 'offline-files.json')
  const served = {
    'swarm-site.json': JSON.stringify({ list: text, signature: sign('sha256', Buffer.from(JSON.stringify(list)), key).toString('base64') }),
    [`app-${list.release}.pack`]: pack(Object.fromEntries(app)),
    [`media-${list.release}.pack`]: pack(Object.fromEntries(media))
  }
  const updates = new Updates(async (url) => {
    const name = url.slice('https://updates.test/'.length)
    asked.push(name)
    return name in served ? new Response(served[name]) : new Response('no', { status: 404 })
  }, { address: 'https://updates.test', publicKey })
  return { asked, updates }
}
function folders(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return { bundled: path.join(root, 'web'), saved: path.join(root, 'saved') }
}

test('only the one app address counts as the app', () => {
  assert.equal(isAppUrl(`${APP_ORIGIN}/brain`), true)
  for (const url of ['http://swarm-space.lovable.app/', 'https://swarm-space.lovable.app.evil.com/', 'https://swarm-space.lovable.app:8443/', 'nonsense']) {
    assert.equal(isAppUrl(url), false, url)
    assert.equal(toAppUrl(url), null, url)
  }
  assert.equal(toAppUrl('https://www.swarm-space.network/posts/1?a=b#c'), `${APP_ORIGIN}/posts/1?a=b#c`)
})

test('the address bar tells sites, app pages and the web apart', () => {
  assert.deepEqual(readAddress(' Garden '), { path: '/sites/garden' })
  assert.deepEqual(readAddress('swarm://garden~ab12'), { path: '/sites/garden~ab12' })
  assert.deepEqual(readAddress('swarm://Garden~ab12/about/'), { path: '/sites/garden~ab12/about' })
  assert.deepEqual(readAddress('home'), { path: '/' })
  assert.deepEqual(readAddress('swarm://home/wallet?tab=1'), { path: '/wallet?tab=1' })
  assert.deepEqual(readAddress('https://swarm-space.network/brain#x'), { path: '/brain#x' })
  assert.deepEqual(readAddress('example.com/a'), { external: 'https://example.com/a' })
  assert.deepEqual(readAddress('http://example.com'), { external: 'http://example.com' })
  assert.deepEqual(readAddress('bread & butter'), { path: '/sites?q=bread%20%26%20butter' })
  assert.deepEqual(readAddress('Recipe: soup'), { path: '/sites?q=Recipe%3A%20soup' })
  for (const text of ['', 'javascript:alert(1)', 'file:///etc/passwd', '../x']) assert.equal(readAddress(text), null, text)
  assert.equal(showAddress(`${APP_ORIGIN}/sites/edit/garden`), 'swarm://home/sites/edit/garden')
  for (const typed of ['swarm://garden', 'swarm://garden/about', 'swarm://home', 'swarm://home/brain?a=1#b']) {
    assert.equal(showAddress(APP_ORIGIN + readAddress(typed).path), typed)
  }
})

test('the + button and Ctrl/Cmd+T open a page the app has', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8')
  assert.match(read('../../src/App.tsx'), new RegExp(`<Route path="${NEW_TAB}"`))
  assert.match(read('../src/toolbar/toolbar.html'), /<button id="newtab"/)
  assert.match(read('../src/toolbar/toolbar.js'), /'newtab'/)
  assert.match(read('../src/browserWindow.cjs'), /newtab: \(\) => this\.newTab\(\)/)
  assert.match(read('../src/menus.cjs'), /'CmdOrCtrl\+T', click: on\(\(w\) => w\.newTab\(\)\)/)
  assert.equal(showAddress(APP_ORIGIN + NEW_TAB), 'swarm://home/new-tab')
})

test('an address gives a page its name, and says whether it may be kept', () => {
  const names = {
    '/': 'Home', '/new-tab': 'New tab', '/wallet?tab=1': 'Wallet', '/sites/garden~ab12': 'garden', '/sites/garden~ab12/about': 'garden/about',
    '/sites?q=bread%20soup': 'Search: bread soup', '/sites/edit/garden~ab12': 'Edit garden', '/u/bob': '@bob', '/meetings/tea/peer-1': 'Meeting: tea', '/%zz': 'Home'
  }
  for (const [page, name] of Object.entries(names)) assert.equal(pageTitle(page), name, page)
  assert.equal(keepable('/posts/1?a=b#key'), '/posts/1?a=b')
  for (const page of ['/new-tab', '/hotbox/peer-1#secret', '/recover?id=1', '/auth', '@evil.example/']) assert.equal(keepable(page), null, page)
  for (const page of ['/roleplay', '/roleplay?a=1']) assert.equal(isRoom(page), true, page)
  for (const page of ['/meetings/tea/peer-1', '/', '/brain', '/roleplaying']) assert.equal(isRoom(page), false, page)
  for (const page of ['/roleplay', '/meetings/tea/peer-1', '/brain', '/brain/join?a=1', '/brain-dev', '/projects/1/hub']) assert.equal(needsPeers(page), true, page)
  for (const page of ['/meetings', '/meetings/tea', '/', '/brainstorm', '/projects/1']) assert.equal(needsPeers(page), false, page)
})

test('only ordinary links are handed to the system', () => {
  assert.equal(isSystemLink('https://example.com'), true)
  assert.equal(isSystemLink('mailto:a@example.com'), true)
  for (const url of ['file:///etc/passwd', 'ms-msdt:/id', 'javascript:alert(1)', 'smb://x/y']) assert.equal(isSystemLink(url), false, url)
})

test('embedded pages never get the microphone, camera or screen', () => {
  const app = `${APP_ORIGIN}/`
  assert.equal(isAllowed('media', app, app), true)
  assert.equal(isAllowed('geolocation', app, app), false)
  for (const p of ['media', 'display-capture', 'clipboard-read', 'fileSystem']) assert.equal(isAllowed(p, app, 'https://www.youtube.com/'), false, p)
  assert.equal(isAllowed('fullscreen', app, 'https://www.youtube.com/'), true)
  assert.equal(isAllowed('media', 'https://evil.example/', app), false)
})

test('a file list may not reach outside its folder', () => {
  const good = site(1, { 'index.html': 'x' }).list
  assert.ok(readList(good))
  for (const name of ['../x', '/etc/x', 'a/../../x', 'a\\..\\x', 'C:/x']) {
    assert.equal(readList({ ...good, files: { ...good.files, [name]: sha('x') } }), null, name)
  }
})

test('a newer release is saved, keeping unchanged files and the copy it replaces', async (t) => {
  const { bundled, saved } = folders(t)
  write(bundled, site(1, { 'index.html': page('a.js'), 'assets/a.js': 'a', 'sounds/s.mp3': 's' }).files)
  const current = await newestCopy(bundled, saved)
  assert.equal(current.list.release, 1)

  const two = published(site(2, { 'index.html': page('b.js'), 'assets/b.js': 'b', 'sounds/s.mp3': 's' }))
  await saveNewest({ updates: two.updates, savedDir: saved, current })
  assert.deepEqual(two.asked, ['swarm-site.json', 'app-2.pack'])

  const copy = await newestCopy(bundled, saved)
  assert.equal(copy.list.release, 2)
  assert.equal(fs.readFileSync(path.join(copy.dir, 'sounds/s.mp3'), 'utf8'), 's')
  assert.equal(await saveNewest({ updates: two.updates, savedDir: saved, current: copy }), null)

  const three = published(site(3, { 'index.html': page('c.js'), 'assets/c.js': 'c' }))
  await saveNewest({ updates: three.updates, savedDir: saved, current: copy })
  // Release 2 may be in use right now; it goes with the update after this one.
  assert.equal(await (await respond(copy, `${APP_ORIGIN}/assets/b.js`)).text(), 'b')
  const four = published(site(4, { 'index.html': page('d.js'), 'assets/d.js': 'd' }))
  await saveNewest({ updates: four.updates, savedDir: saved, current: await newestCopy(bundled, saved) })
  assert.deepEqual(fs.readdirSync(saved).sort(), ['3', '4'])

  // An older release is never put back, even one that is properly signed.
  assert.equal(await saveNewest({ updates: two.updates, savedDir: saved, current: await newestCopy(bundled, saved) }), null)
  assert.equal((await newestCopy(bundled, saved)).list.release, 4)
})

test('an update that is unsigned, changed or incomplete is not kept', async (t) => {
  const { bundled, saved } = folders(t)
  write(bundled, site(1, { 'index.html': page('a.js'), 'assets/a.js': 'a' }).files)
  const current = await newestCopy(bundled, saved)
  const two = site(2, { 'index.html': page('b.js'), 'assets/b.js': 'b' })
  const without = { ...two.files }
  delete without['assets/b.js']
  const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  for (const [what, { updates }] of Object.entries({
    'a changed file': published({ ...two, files: { ...two.files, 'assets/b.js': 'tampered' } }),
    'a changed page': published({ ...two, files: { ...two.files, 'index.html': `${page('b.js')}<aside>badge</aside>` } }),
    'a missing file': published({ ...two, files: without }),
    'another key': published(two, { key: otherKey }),
    'a list changed after signing': published(two, { text: JSON.stringify({ ...two.list, release: 9 }) })
  })) {
    await assert.rejects(saveNewest({ updates, savedDir: saved, current }), what)
    assert.equal((await newestCopy(bundled, saved)).list.release, 1, what)
    assert.deepEqual(fs.existsSync(saved) ? fs.readdirSync(saved) : [], [], what)
  }
})

test('both apps trust the same key, and read what the release script writes', async (t) => {
  const { bundled, saved } = folders(t)
  const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8')
  const inDesktop = /BEGIN PUBLIC KEY-----([^-]+)-----END/.exec(read('../src/updates.cjs'))[1].replace(/\s/g, '')
  const java = read('../../mobile/android/app/src/main/java/network/swarmspace/browser/Updates.java')
  const inAndroid = [.../PUBLIC_KEY =([^;]+);/.exec(java)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).join('')
  assert.equal(inDesktop, inAndroid)

  const dist = path.join(bundled, 'dist')
  const out = path.join(bundled, 'out')
  write(dist, site(7, { 'index.html': page('a.js'), 'assets/a.js': 'a', 'raven/r.webp': 'r' }).files)
  const run = (...args) => execFileSync(process.execPath, [path.join(__dirname, '../../scripts/app-release.mjs'), ...args])
  run('pack', dist, out)
  const list = path.join(out, 'offline-files.json')
  fs.writeFileSync(path.join(out, 'signature'), sign('sha256', fs.readFileSync(list), privateKey))
  run('seal', list, path.join(out, 'signature'), path.join(out, 'swarm-site.json'))
  const updates = new Updates(async (url) => new Response(fs.readFileSync(path.join(out, path.basename(url)))), { publicKey })
  await saveNewest({ updates, savedDir: saved, current: null })
  const copy = await newestCopy(bundled, saved)
  assert.equal(copy.list.release, 7)
  assert.equal(fs.readFileSync(path.join(copy.dir, 'raven/r.webp'), 'utf8'), 'r')
})

test('the copy answers like the host does', async (t) => {
  const { bundled, saved } = folders(t)
  write(bundled, site(1, { 'index.html': page('a.js'), 'assets/a.js': 'a' }).files)
  const copy = await newestCopy(bundled, saved)
  const get = (p) => respond(copy, `${APP_ORIGIN}${p}`)
  assert.match((await get('/assets/a.js')).headers.get('content-type'), /javascript/)
  assert.equal(await (await get('/brain?x=1')).text(), page('a.js'))
  assert.equal((await get('/assets/gone.js')).status, 404)
  assert.equal((await get('/%2e%2e%2fsecret.txt')).status, 404)
})

test('without the site the app still looks for updates, and opens them with the next page', async (t) => {
  const { bundled, saved } = folders(t)
  write(bundled, site(1, { 'index.html': page('a.js'), 'assets/a.js': 'a' }).files)
  let answer
  const session = { protocol: { handle: (_scheme, handler) => { answer = handler } }, fetch: async () => { throw new Error('no network') } }
  const connection = new Connection(session, { bundledDir: bundled, savedDir: saved })
  connection.hostServes = async () => false
  let looked = 0
  connection.save = () => { looked++ }
  const contents = new EventEmitter()
  connection.watch(contents)
  await connection.goOffline()
  contents.emit('did-navigate', {}, `${APP_ORIGIN}/`, 200)
  assert.equal(looked, 1)

  const ask = async (at, accept) => (await answer(new Request(`${APP_ORIGIN}${at}`, { headers: { accept } }))).text()
  assert.equal(await ask('/', 'text/html'), page('a.js'))
  write(path.join(saved, '2'), site(2, { 'index.html': page('b.js'), 'assets/b.js': 'b' }).files)
  assert.equal(await ask('/assets/a.js', '*/*'), 'a')
  assert.equal(await ask('/brain', 'text/html'), page('b.js'))
})
