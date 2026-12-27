'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash, generateKeyPairSync, sign } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { gzipSync } = require('node:zlib')
const { APP_ORIGIN, NEW_TAB, isAppUrl, toAppUrl, readAddress, showAddress, isWeb, opensHere, keepable, pageTitle, isSystemLink, isAllowed } = require('../src/address.cjs')
const { copies, newestCopy, fileFor, find, saveNewest, readList } = require('../src/offlineCopy.cjs')
const { HOSTED, OWN, settle } = require('../src/origin.cjs')
const { Updates } = require('../src/updates.cjs')

const sha = (text) => createHash('sha256').update(text).digest('hex')
const page = (script) => `<script src="/assets/${script}"></script>`

function site(release, files) {
  const list = { release, id: `r${release}`, hosts: ['swarm.localhost'], files: Object.fromEntries(Object.entries(files).map(([n, t]) => [n, sha(t)])) }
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
  assert.equal(toAppUrl('https://Swarm-Space.lovable.app/posts/1?a=b#c'), `${APP_ORIGIN}/posts/1?a=b#c`)
})

test('the address bar tells sites, app pages and the web apart', () => {
  assert.deepEqual(readAddress(' Garden '), { path: '/sites/garden' })
  assert.deepEqual(readAddress('swarm://garden~ab12'), { path: '/sites/garden~ab12' })
  assert.deepEqual(readAddress('swarm://Garden~ab12/about/'), { path: '/sites/garden~ab12/about' })
  assert.deepEqual(readAddress('home'), { path: '/' })
  assert.deepEqual(readAddress('swarm://home/wallet?tab=1'), { path: '/wallet?tab=1' })
  assert.deepEqual(readAddress('https://swarm-space.lovable.app/brain#x'), { path: '/brain#x' })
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
  assert.equal(keepable('https://example.com/a?b#c'), 'https://example.com/a?b')
  assert.equal(pageTitle('https://www.example.com/a'), 'example.com')
  for (const page of ['about:blank', 'https://me@example.com/', 'https://swarm.localhost/wallet', 'file:///x']) assert.equal(isWeb(page), false, page)
  for (const page of ['about:blank', 'https://me@example.com/', '/new-tab', '/hotbox/peer-1#secret', '/recover?id=1', '/auth', '@evil.example/']) assert.equal(keepable(page), null, page)
})

test('only ordinary links are handed to the system', () => {
  assert.equal(isSystemLink('https://example.com'), true)
  assert.equal(isSystemLink('mailto:a@example.com'), true)
  for (const url of ['file:///etc/passwd', 'ms-msdt:/id', 'javascript:alert(1)', 'smb://x/y']) assert.equal(isSystemLink(url), false, url)
})

test('websites open here, and links for other apps there', () => {
  assert.equal(opensHere('https://duckduckgo.com/'), true)
  for (const url of ['https://metamask.app.link/x', 'mailto:a@example.com', 'intent://x', 'file:///x']) assert.equal(opensHere(url), false, url)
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
  assert.equal(String((await find([copy], 'assets/b.js')).bytes), 'b')
  const four = published(site(4, { 'index.html': page('d.js'), 'assets/d.js': 'd' }))
  await saveNewest({ updates: four.updates, savedDir: saved, current: await newestCopy(bundled, saved) })
  assert.deepEqual(fs.readdirSync(saved).sort(), ['3', '4'])

  // An older release is never put back, even one that is properly signed.
  assert.equal(await saveNewest({ updates: two.updates, savedDir: saved, current: await newestCopy(bundled, saved) }), null)
  assert.equal((await newestCopy(bundled, saved)).list.release, 4)
})

test('a release that does not know the address in use is neither saved nor opened', async (t) => {
  const { bundled, saved } = folders(t)
  write(bundled, site(1, { 'index.html': page('a.js') }).files)
  const old = site(2, { 'index.html': page('b.js') })
  delete old.list.hosts
  old.files['offline-files.json'] = JSON.stringify(old.list)
  assert.equal(await saveNewest({ updates: published(old).updates, savedDir: saved, current: await newestCopy(bundled, saved) }), null)
  write(path.join(saved, '2'), old.files)
  assert.equal((await newestCopy(bundled, saved)).list.release, 1)

  t.after(() => settle(OWN))
  settle(HOSTED)
  assert.equal((await newestCopy(bundled, saved)).list.release, 2)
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

test('a path leads to its file, and only a sound one is used', async (t) => {
  assert.equal(fileFor('/brain'), 'index.html')
  assert.equal(fileFor('/assets/a.js'), 'assets/a.js')
  assert.equal(fileFor('/%zz'), null)

  const { bundled, saved } = folders(t)
  write(bundled, site(1, { 'index.html': page('a.js'), 'assets/a.js': 'a', 'x.css': 'old' }).files)
  write(path.join(saved, '2'), site(2, { 'index.html': page('b.js'), 'assets/b.js': 'b', 'x.css': 'new' }).files)
  const both = await copies(bundled, saved)
  const get = async (name) => { const { bytes, listed } = await find(both, name); return [bytes && String(bytes), listed] }
  assert.deepEqual(await get('assets/a.js'), ['a', true])
  assert.deepEqual(await get('x.css'), ['new', true])
  assert.deepEqual(await get('../secret.txt'), [null, false])

  const badged = `${page('b.js')}<aside id="lovable-badge"></aside></html>\n`
  fs.writeFileSync(path.join(saved, '2/index.html'), badged)
  assert.deepEqual(await get('index.html'), [badged, true], 'as older apps saved it')
  fs.writeFileSync(path.join(saved, '2/index.html'), badged.slice(0, 20))
  assert.deepEqual(await get('index.html'), [null, true], 'cut short')

  fs.writeFileSync(path.join(saved, '2/assets/b.js'), 'half')
  fs.rmSync(path.join(saved, '2/index.html'))
  assert.deepEqual(await get('assets/b.js'), [null, true])
  assert.deepEqual(await get('index.html'), [null, true], 'an older page never takes its place')
})
