// The node's storage: what a browser's IndexedDB and localStorage promise, and that it is still there afterwards.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const module = JSON.stringify(new URL('../src/storage.mjs', import.meta.url).href)
const program = (folder, code) => `
  const { openStorage } = await import(${module})
  const storage = openStorage(${JSON.stringify(folder)})
  const { indexedDB, IDBKeyRange } = storage.idb
  const localStorage = storage.localStorage
  const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
  const end = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error ?? new Error('aborted')) })
  const open = (name, version, upgrade) => { const r = indexedDB.open(name, version); if (upgrade) r.onupgradeneeded = (e) => upgrade(r.result, r.transaction, e); return done(r) }
  const say = (value) => process.stdout.write(JSON.stringify(value) + '\\n')
  ${code}
  storage.close()`
const flags = ['--no-warnings', '--input-type=module', '-e']
/** Runs `code` as a node of its own, so each call starts from what is on the drive. */
function run(folder, code) {
  const { stdout, stderr, status } = spawnSync(process.execPath, [...flags, program(folder, code)], { encoding: 'utf8' })
  assert.equal(status, 0, stderr)
  return stdout.trim() ? JSON.parse(stdout.trim().split('\n').pop()) : undefined
}
const place = (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-node-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  return folder
}
const PEOPLE = `const db = await open('people', 1, (db) => {
  const s = db.createObjectStore('people', { keyPath: 'id' }); s.createIndex('town', 'town'); s.createIndex('mail', 'mail', { unique: true }); s.createIndex('tags', 'tags', { multiEntry: true })
  db.createObjectStore('log', { autoIncrement: true })
});`

test('what was stored is there at the next start, and is found by every index', (t) => {
  const folder = place(t)
  run(folder, `${PEOPLE}
    const tx = db.transaction(['people', 'log'], 'readwrite')
    tx.objectStore('people').put({ id: 'ada', town: 'Turin', mail: 'a', tags: ['x', 'y'], bytes: new Uint8Array([1, 2, 3]), at: new Date(5), map: new Map([[1, 2]]) })
    tx.objectStore('people').put({ id: 'bob', town: 'Turin', mail: 'b', tags: ['y'] })
    tx.objectStore('people').put({ id: 'eve', town: 'Bonn', mail: 'e', tags: [] })
    tx.objectStore('log').add('one'); tx.objectStore('log').add('two')
    await end(tx)
    const again = db.transaction('people', 'readwrite'); again.objectStore('people').put({ id: 'bob', town: 'Bonn', mail: 'b2', tags: ['z'] }); again.objectStore('people').delete('eve'); await end(again)`)
  assert.deepEqual(run(folder, `${PEOPLE}
    const log = db.transaction('log', 'readwrite').objectStore('log'); const third = await done(log.add('three'))
    const s = db.transaction('people').objectStore('people'), ada = await done(s.get('ada'))
    const keys = async (index, key) => done(s.index(index).getAllKeys(key))
    say({ ada: [[...ada.bytes], ada.bytes.buffer.byteLength, ada.at.getTime(), ada.map.get(1)], turin: await keys('town', 'Turin'), bonn: await keys('town', 'Bonn'),
      old: await keys('mail', 'b'), y: await keys('tags', 'y'), z: await keys('tags', 'z'), all: await done(s.getAllKeys()), third, names: await indexedDB.databases() })`), {
    ada: [[1, 2, 3], 3, 5, 2], turin: ['ada'], bonn: ['bob'], old: [], y: ['ada'], z: ['bob'], all: ['ada', 'bob'], third: 3, names: [{ name: 'people', version: 1 }],
  })
})

test('keys of every kind come back as they were, and in their order', (t) => {
  const folder = place(t)
  run(folder, `const db = await open('k', 1, (db) => db.createObjectStore('k')); const tx = db.transaction('k', 'readwrite')
    for (const key of ['b', '\\u0000\\ud800', 10, 9, -Infinity, new Date(7), ['a', 2], new Uint8Array([9, 8])]) tx.objectStore('k').put('v', key)
    await end(tx)`)
  assert.deepEqual(run(folder, `const db = await open('k'); const s = () => db.transaction('k').objectStore('k'); const keys = await done(s().getAllKeys())
    say([keys.map((k) => k instanceof Date ? 'date' + k.getTime() : k instanceof ArrayBuffer ? [...new Uint8Array(k)] : k === -Infinity ? 'least' : k), await done(s().get(['a', 2])), await done(s().get('\\u0000\\ud800')), await done(s().get(new Uint8Array([9, 8])))])`),
  [['least', 9, 10, 'date7', '\u0000\ud800', 'b', [9, 8], ['a', 2]], 'v', 'v', 'v'])
})

test('a transaction that is called off leaves nothing behind, here or on the drive', (t) => {
  const folder = place(t)
  const look = `const s = db.transaction('people').objectStore('people'); say([await done(s.getAll()), await done(s.index('town').getAllKeys('Bonn'))])`
  const kept = [[{ id: 'ada', town: 'Turin', mail: 'a', tags: [] }], []]
  assert.deepEqual(run(folder, `${PEOPLE}
    const first = db.transaction('people', 'readwrite'); first.objectStore('people').put(${JSON.stringify(kept[0][0])}); await end(first)
    const tx = db.transaction('people', 'readwrite'), s0 = tx.objectStore('people')
    s0.put({ id: 'ada', town: 'Bonn', mail: 'z', tags: [] }); s0.put({ id: 'bob', town: 'Bonn', mail: 'b', tags: [] }); await done(s0.delete('ada')); await done(s0.clear()); tx.abort()
    ${look}
    // What comes after it is kept as usual.
    const next = db.transaction('log', 'readwrite'); next.objectStore('log').add(1); await end(next)`), kept)
  assert.deepEqual(run(folder, `${PEOPLE}${look}`), kept)
})

test('a node that is killed while it writes leaves whole transactions', async (t) => {
  const folder = place(t)
  const child = spawn(process.execPath, [...flags, program(folder, `
    const db = await open('pairs', 1, (db) => { db.createObjectStore('a'); db.createObjectStore('b') })
    for (let i = 0; ; i++) { const tx = db.transaction(['a', 'b'], 'readwrite'); tx.objectStore('a').put('x'.repeat(50000), i); tx.objectStore('b').put('y', i); await end(tx); if (i === 100) say('going') }`)])
  const over = new Promise((resolve) => child.once('exit', resolve))
  await new Promise((resolve) => child.stdout.once('data', resolve))
  child.kill('SIGKILL')
  await over
  const [a, b] = run(folder, `const db = await open('pairs'); const tx = db.transaction(['a', 'b']); const keys = (n) => done(tx.objectStore(n).getAllKeys()); say([await keys('a'), await keys('b')])`)
  assert.ok(a.length > 100)
  assert.deepEqual(a, b)
  assert.deepEqual(a, a.map((_, i) => i))
})

test('a new version of a database changes what is there, and one that fails changes nothing', (t) => {
  const folder = place(t)
  run(folder, `const db = await open('v', 1, (db) => { db.createObjectStore('old').put(1, 1); db.createObjectStore('stay', { keyPath: 'id' }) })
    const tx = db.transaction('stay', 'readwrite'); tx.objectStore('stay').put({ id: 1, n: 'one' }); tx.objectStore('stay').put({ id: 2, n: 'two' }); await end(tx)`)
  assert.equal(run(folder, `say(await open('v', 2, (db, tx) => { db.deleteObjectStore('old'); tx.objectStore('stay').clear(); db.createObjectStore('half'); throw new Error('no') }).then(() => 'opened', (e) => e.name))`), 'AbortError')
  assert.deepEqual(run(folder, `const db = await open('v', 2, (db, tx, e) => { if (e.oldVersion !== 1 || !db.objectStoreNames.contains('old')) process.exit(3); db.deleteObjectStore('old'); tx.objectStore('stay').createIndex('n', 'n') })
    say([...db.objectStoreNames])`), ['stay'])
  assert.deepEqual(run(folder, `const db = await open('v'); say([db.version, [...db.objectStoreNames], await done(db.transaction('stay').objectStore('stay').index('n').get('two'))])`), [2, ['stay'], { id: 2, n: 'two' }])
  assert.deepEqual(run(folder, `await done(indexedDB.deleteDatabase('v')); say([await indexedDB.databases(), storage.sql.prepare('SELECT count(*) AS n FROM records').get().n])`), [[], 0])
})

test('a key of WebCrypto opens the same things after a start, and still can not be taken out', (t) => {
  const folder = place(t)
  run(folder, `const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']), pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify'])
    const iv = new Uint8Array(12), sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('hello'))
    const db = await open('c', 1, (db) => db.createObjectStore('c')); const tx = db.transaction('c', 'readwrite'); tx.objectStore('c').put({ v: { key, sealed, pair: [pair.privateKey, pair.publicKey] } }, 1); await end(tx)`)
  assert.deepEqual(run(folder, `const db = await open('c'); const { v } = await done(db.transaction('c').objectStore('c').get(1)); const [priv, pub] = v.pair
    const text = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, v.key, v.sealed)), data = new Uint8Array(3)
    say([text, await crypto.subtle.verify('Ed25519', pub, await crypto.subtle.sign('Ed25519', priv, data), data), v.key.extractable, await crypto.subtle.exportKey('raw', v.key).then(() => 'taken', () => 'refused')])`),
  ['hello', true, false, 'refused'])
})

test('a Blob is refused out loud, and not kept as nothing', (t) => {
  assert.deepEqual(run(place(t), `const db = await open('b', 1, (db) => db.createObjectStore('b')); const tx = db.transaction('b', 'readwrite'); tx.objectStore('b').put(new Blob(['x']), 1)
    const why = await end(tx).then(() => 'kept', (e) => e.name); say([why, await done(db.transaction('b').objectStore('b').getAllKeys())])`), ['DataCloneError', []])
})

test('large files stay on the drive, and not in memory', (t) => {
  const folder = place(t)
  run(folder, `const db = await open('big', 1, (db) => db.createObjectStore('chunks', { keyPath: 'ref' }))
    for (let i = 0; i < 300; i++) { const tx = db.transaction('chunks', 'readwrite'); tx.objectStore('chunks').put({ ref: 'c' + i, cipher: String(i % 10).repeat(1_400_000) }); await end(tx) }`)
  const [megabytes, length] = run(folder, `const db = await open('big'); const before = (await done(db.transaction('chunks').objectStore('chunks').getAllKeys())).length
    const one = await done(db.transaction('chunks').objectStore('chunks').get('c7')); say([process.memoryUsage.rss() / 1e6, before === 300 && one.cipher.length])`)
  assert.equal(length, 1_400_000)
  assert.ok(megabytes < 200, `${megabytes} MB`) // the files are 420 MB
})

test('only one engine has it open, and only this person reads it', async (t) => {
  const folder = place(t)
  const child = spawn(process.execPath, [...flags, program(folder, `say('open'); await new Promise((r) => setInterval(r, 1e6).ref())`)])
  t.after(() => child.kill('SIGKILL'))
  await new Promise((resolve) => child.stdout.once('data', resolve))
  const second = spawnSync(process.execPath, [...flags, program(folder, '')], { encoding: 'utf8' })
  assert.notEqual(second.status, 0)
  assert.match(second.stderr, /locked/)
  assert.equal(fs.statSync(folder).mode & 0o777, 0o700)
  for (const file of fs.readdirSync(folder)) assert.equal(fs.statSync(path.join(folder, file)).mode & 0o077, 0, file)
})

test('localStorage is one of a browser, and is kept', (t) => {
  const folder = place(t)
  run(folder, `localStorage.setItem('a', 1); localStorage['b.c'] = 'two'; localStorage.setItem('gone', 'x'); localStorage.removeItem('gone'); localStorage.setItem('getItem2', 'y')`)
  assert.deepEqual(run(folder, `say([Object.keys(localStorage), localStorage.length, localStorage.a, localStorage.getItem('gone'), 'b.c' in localStorage, { ...localStorage }, typeof localStorage.getItem, localStorage.nothing === undefined])`),
    [['a', 'b.c', 'getItem2'], 3, '1', null, true, { a: '1', 'b.c': 'two', getItem2: 'y' }, 'function', true])
})

test('the slim copy has the account without what is large, and puts it back beside what is large now', (t) => {
  const folder = place(t), copy = path.join(folder, 'copy.db')
  const slim = `const { copySlim, putBack } = await import(${JSON.stringify(new URL('../src/slim.mjs', import.meta.url).href)});`
  run(folder, `${PEOPLE} ${slim}
    const files = await open('files', 2, (db) => { db.createObjectStore('pieces') })
    const tx = db.transaction(['people', 'log'], 'readwrite')
    tx.objectStore('people').put({ id: 1, town: 'Rotorua', mail: 'a' }); tx.objectStore('log').add('first'); await end(tx)
    const more = files.transaction('pieces', 'readwrite')
    for (let i = 0; i < 4; i++) more.objectStore('pieces').put('x'.repeat(50_000), i)
    await end(more)
    localStorage.setItem('me', 'ada')
    copySlim(storage, ${JSON.stringify(copy)}, { large: 100_000 })`)
  assert.ok(fs.statSync(copy).size < 150_000, 'the pieces are not in it')
  assert.equal(fs.statSync(copy).mode & 0o077, 0, 'only this person reads it')
  // Time goes by.
  run(folder, `const db = await open('people', 2, (db) => { db.createObjectStore('newer').put(1, 1) })
    const tx = db.transaction(['people', 'log'], 'readwrite')
    tx.objectStore('people').put({ id: 1, town: 'Taupo', mail: 'b' }); tx.objectStore('people').put({ id: 2, town: 'Taupo', mail: 'c' }); tx.objectStore('log').clear(); await end(tx)
    const files = await open('files'), more = files.transaction('pieces', 'readwrite')
    more.objectStore('pieces').put('new', 9); await end(more)
    localStorage.setItem('me', 'bob'); localStorage.setItem('other', '1'); await open('late', 1)`)
  run(folder, `${slim} putBack(storage, ${JSON.stringify(copy)})`)
  const now = run(folder, `const db = await open('people'), files = await open('files')
    const all = (from, name) => done(from.transaction(name).objectStore(name).getAll())
    const found = await done(db.transaction('people').objectStore('people').index('town').getKey('Rotorua')), log = await all(db, 'log')
    const next = await done(db.transaction('log', 'readwrite').objectStore('log').add('second'))
    say([db.version, [...db.objectStoreNames], await all(db, 'people'), found, log, next,
      await done(files.transaction('pieces').objectStore('pieces').getAllKeys()), { ...localStorage }, (await indexedDB.databases()).map(({ name }) => name).sort()])`)
  assert.deepEqual(now, [1, ['log', 'people'], [{ id: 1, town: 'Rotorua', mail: 'a' }], 1, ['first'], 2, [0, 1, 2, 3, 9], { me: 'ada' }, ['files', 'people']])
  // One that is no copy changes nothing.
  fs.writeFileSync(path.join(folder, 'odd'), 'odd')
  run(folder, `${slim} let failed = false; try { putBack(storage, ${JSON.stringify(path.join(folder, 'odd'))}) } catch { failed = true } say(failed)`)
  assert.equal(run(folder, `say(localStorage.getItem('me'))`), 'ada')
})

test('while it is held for a backup the file stays as it was, and what is written meanwhile is not lost', (t) => {
  const folder = place(t), copy = place(t)
  const same = run(folder, `
    const fs = await import('node:fs')
    const db = await open('it', 1, (db) => db.createObjectStore('all'))
    const put = (key, value) => { const tx = db.transaction('all', 'readwrite'); tx.objectStore('all').put(value, key); return end(tx) }
    await put('before', 'here')
    const first = storage.hold(), second = storage.hold()
    const before = fs.readFileSync(storage.file)
    // Far more than SQLite keeps beside the file otherwise.
    for (let i = 0; i < 20; i++) await put(i, new Uint8Array(1_000_000).fill(i))
    storage.settle()
    first(); first()
    await put('after', 'there')
    const same = before.equals(fs.readFileSync(storage.file))
    fs.copyFileSync(storage.file, ${JSON.stringify(path.join(copy, 'swarm.db'))})
    second()
    say([same, before.equals(fs.readFileSync(storage.file)), fs.statSync(storage.file + '-wal').size])`)
  assert.deepEqual(same, [true, false, 0])
  const keys = `const db = await open('it'); say(await done(db.transaction('all').objectStore('all').getAllKeys()))`
  assert.deepEqual(run(copy, keys), ['before'])
  assert.equal(run(folder, keys).length, 22)
})
