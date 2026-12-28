'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash, generateKeyPairSync, sign } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { AppUpdate, installedAs, isNewer } = require('../src/appUpdate.cjs')
const { Updates } = require('../src/updates.cjs')
const { runElectron } = require('./runElectron.cjs')

const SETUP = 'Swarm-Browser-Setup.exe'
const LIST = 'swarm-browser-desktop.json'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const sha = (text) => createHash('sha256').update(text).digest('hex')

function seal(list, key = privateKey) {
  const text = JSON.stringify(list)
  return JSON.stringify({ list: text, signature: sign('sha256', Buffer.from(text), key).toString('base64') })
}

/** An app in a folder of its own, and what is published for it. `start` starts it again. */
function setUp(t, how = { file: SETUP, closed: true }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-update-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const served = {}
  const asked = []
  const runs = []
  const publish = (version, bytes = `app ${version}`, list = {}) => {
    served[how.file] = bytes
    served[LIST] = seal({ app: 'desktop', version, files: { [how.file]: sha(bytes) }, ...list })
  }
  const updates = new Updates(async (url) => {
    const name = path.posix.basename(url)
    asked.push(name)
    return name in served ? new Response(served[name]) : new Response('no', { status: 404 })
  }, { address: 'https://updates.test', publicKey })
  const run = (file, { open }) => {
    runs.push([fs.readFileSync(file, 'utf8'), open])
    return { on() {}, unref() {} }
  }
  const start = (version) => new AppUpdate({ dir: path.join(root, 'update'), version, how, updates, run })
  return { root, served, asked, runs, publish, start }
}

test('each way of installing the app is updated in its own way', () => {
  const as = (platform, env = {}, execPath = '/x', packaged = true, more = {}) =>
    installedAs({ platform, arch: 'x64', env, execPath, packaged, isDeb: () => true, ...more })
  const opt = '/opt/Swarm Browser/swarm-browser'
  assert.deepEqual(as('win32'), { file: SETUP, closed: true })
  assert.deepEqual(as('win32', { PORTABLE_EXECUTABLE_FILE: 'D:\\S.exe' }), { file: 'Swarm-Browser-Portable.exe', target: 'D:\\S.exe', closed: true })
  assert.deepEqual(as('linux', { APPIMAGE: '/home/b/S.AppImage' }), { file: 'Swarm-Browser.AppImage', target: '/home/b/S.AppImage' })
  assert.deepEqual(as('linux', {}, opt), { file: 'Swarm-Browser.deb', asks: 'apt-get' })
  assert.deepEqual(as('linux', {}, opt, true, { isDeb: () => false }), { file: 'Swarm-Browser.rpm', asks: 'dnf' })
  assert.equal(as('linux'), null)
  assert.deepEqual(as('darwin'), { file: 'Swarm-Browser-x64.dmg', byHand: true })
  assert.equal(as('win32', {}, '/x', false), null)
  // Each on ARM takes the file for ARM.
  const onArm = (platform, env, execPath, isDeb = () => true) => as(platform, env, execPath, true, { arch: 'arm64', isDeb }).file
  assert.equal(onArm('win32'), 'Swarm-Browser-Setup-arm64.exe')
  assert.equal(onArm('win32', { PORTABLE_EXECUTABLE_FILE: 'D:\\S.exe' }), 'Swarm-Browser-Portable-arm64.exe')
  assert.equal(onArm('linux', { APPIMAGE: '/S.AppImage' }), 'Swarm-Browser-arm64.AppImage')
  assert.equal(onArm('linux', {}, opt), 'Swarm-Browser-arm64.deb')
  assert.equal(onArm('linux', {}, opt, () => false), 'Swarm-Browser-arm64.rpm')
  assert.equal(onArm('darwin'), 'Swarm-Browser-arm64.dmg')
})

test('versions are compared as numbers', () => {
  assert.equal(isNewer('1.12.100', '1.12.99'), true)
  assert.equal(isNewer('2.0.1', '1.99.99'), true)
  assert.equal(isNewer('1.11.500', '1.12.0'), false)
  assert.equal(isNewer('1.12.0', '1.12.0'), false)
})

test('a new version is fetched once and installed when the app closes', async (t) => {
  const { publish, start, runs, asked, root } = setUp(t)
  publish('1.12.99')
  const app = start('1.12.98')
  let told = 0
  app.onChange = () => { told += 1 }
  assert.deepEqual(await Promise.all([app.look(), app.look()]), ['ready', 'ready'])
  await app.look()
  assert.equal(app.ready, '1.12.99')
  assert.equal(told, 1)
  assert.deepEqual(asked, [LIST, SETUP])
  app.closing()
  app.closing()
  assert.deepEqual(runs, [['app 1.12.99', false]])

  const next = start('1.12.99')
  assert.equal(await next.finishWaiting(), false)
  assert.equal(await next.look(), 'newest')
  assert.equal(next.ready, null)
  assert.equal(fs.existsSync(path.join(root, 'update', SETUP)), false, 'the used installer is cleared away')
})

test('a restart that was asked for opens the app again', async (t) => {
  const { publish, start, runs } = setUp(t)
  publish('1.12.99')
  const app = start('1.12.98')
  await app.look()
  app.reopen = true
  app.closing()
  assert.deepEqual(runs, [['app 1.12.99', true]])
})

test('what the last run fetched is installed at the start, and one that never works is given up', async (t) => {
  const { publish, start, runs, asked } = setUp(t)
  publish('1.12.99')
  await start('1.12.98').look() // and then the computer was switched off
  assert.equal(await start('1.12.98').finishWaiting(), true)
  assert.equal(await start('1.12.98').finishWaiting(), true)
  assert.equal(await start('1.12.98').finishWaiting(), false)
  assert.equal(runs.length, 2)

  const app = start('1.12.98')
  await app.look()
  assert.deepEqual([app.ready, app.failed], ['1.12.99', true])
  app.closing()
  assert.equal(runs.length, 2)
  assert.equal(asked.filter((name) => name === SETUP).length, 1, 'the file was not fetched again')

  publish('1.12.100')
  const later = start('1.12.98')
  await later.look()
  assert.deepEqual([later.ready, later.failed], ['1.12.100', false])
})

test('nothing but a newer version that we signed is ever used', async (t) => {
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  const good = { app: 'desktop', version: '1.12.99', files: { [SETUP]: sha('new') } }
  for (const [what, list, bytes = 'new'] of [
    ['another key', seal(good, other)],
    ['a changed file', seal(good), 'evil'],
    ['the phone\'s list', seal({ ...good, app: 'android' })],
    ['the site\'s list', seal({ release: 9, id: 'x', files: good.files })],
    ['an older version', seal({ ...good, version: '1.11.200' })],
    ['a strange version', seal({ ...good, version: '1.13' })],
    ['no list', 'oops']
  ]) {
    const { served, start, root, runs } = setUp(t)
    Object.assign(served, { [LIST]: list, [SETUP]: bytes })
    const app = start('1.12.98')
    await app.look()
    assert.equal(app.ready, null, what)
    app.closing()
    assert.equal(runs.length, 0, what)
    assert.equal(fs.existsSync(path.join(root, 'update', SETUP)), false, what)
  }
})

test('a file changed on the disk since it was fetched is not run', async (t) => {
  const { publish, start, root, runs } = setUp(t)
  publish('1.12.99')
  await start('1.12.98').look()
  fs.writeFileSync(path.join(root, 'update', SETUP), 'evil')
  assert.equal(await start('1.12.98').finishWaiting(), false)
  assert.equal(runs.length, 0)
})

test('an AppImage is replaced at once, and otherwise left as it was', async (t) => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-one-file-')), 'Mine.AppImage')
  t.after(() => fs.rmSync(path.dirname(target), { recursive: true, force: true }))
  fs.writeFileSync(target, 'app 1.12.98')
  const { publish, start, runs } = setUp(t, { file: 'Swarm-Browser.AppImage', target })
  publish('1.12.99')
  const app = start('1.12.98')
  await app.look()
  assert.deepEqual([app.ready, app.failed], ['1.12.99', false])
  assert.equal(fs.readFileSync(target, 'utf8'), 'app 1.12.99')
  if (process.platform !== 'win32') assert.equal(fs.statSync(target).mode & 0o777, 0o755)
  app.closing()
  assert.equal(runs.length, 0)
  await start('1.12.99').finishWaiting()
  assert.deepEqual(fs.readdirSync(path.dirname(target)), ['Mine.AppImage'])

  const gone = setUp(t, { file: 'Swarm-Browser.AppImage', target: path.join(target, 'not/there') })
  gone.publish('1.12.99')
  const stuck = gone.start('1.12.98')
  await stuck.look()
  assert.deepEqual([stuck.ready, stuck.failed], ['1.12.99', true], 'then the person is sent to the downloads')
})

test('a Mac is told of a new version and sent to the downloads', async (t) => {
  const { publish, start, asked, runs } = setUp(t, { file: 'Swarm-Browser-arm64.dmg', byHand: true })
  publish('1.12.99')
  const app = start('1.12.98')
  let told = 0
  app.onChange = () => { told += 1 }
  assert.equal(await app.look(), 'ready')
  assert.deepEqual([app.ready, app.failed, told], ['1.12.99', true, 1])
  app.closing()
  assert.equal(await start('1.12.98').finishWaiting(), false)
  assert.equal(runs.length, 0)
  assert.deepEqual(asked, [LIST], 'nothing is fetched that would not be used')
})

test('a version without the file for this computer is not for it', async (t) => {
  const { served, start, asked } = setUp(t, { file: 'Swarm-Browser-arm64.dmg', byHand: true })
  // As when GitHub had no Mac to build on: the others are published, and the Mac keeps what it has.
  served[LIST] = seal({ app: 'desktop', version: '1.12.99', files: { [SETUP]: sha('new') } })
  const app = start('1.12.98')
  let told = 0
  app.onChange = () => { told += 1 }
  assert.equal(await app.look(), 'newest')
  assert.deepEqual([app.ready, told, asked], [null, 0, [LIST]])
})

test('the app reads what the release scripts write, and each build gets a higher version', { skip: process.platform === 'win32' }, async (t) => {
  const { root, served, start } = setUp(t)
  const scripts = path.join(__dirname, '../../scripts')
  const at = (name) => path.join(root, name)
  fs.writeFileSync(at(SETUP), 'new')
  execFileSync(process.execPath, [path.join(scripts, 'app-release.mjs'), 'describe', 'desktop', '1.12.99', at('list'), at(SETUP)])
  fs.writeFileSync(at('key'), privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const quiet = { stdio: ['ignore', 'pipe', 'ignore'] }
  execFileSync('openssl', ['req', '-x509', '-key', at('key'), '-subj', '/CN=Test', '-out', at('cert')], quiet)
  const key = execFileSync('openssl', ['pkcs12', '-export', '-inkey', at('key'), '-in', at('cert'), '-passout', 'pass:swarm-browser'], quiet)
  execFileSync('bash', [path.join(scripts, 'app-sign.sh'), at('list'), at('sealed')], { env: { ...process.env, KEY: key.toString('base64') } })
  Object.assign(served, { [LIST]: fs.readFileSync(at('sealed')), [SETUP]: 'new' })
  const app = start('1.12.98')
  await app.look()
  assert.equal(app.ready, '1.12.99')

  fs.mkdirSync(at('scripts'))
  fs.mkdirSync(at('desktop'))
  fs.copyFileSync(path.join(scripts, 'app-version.mjs'), at('scripts/app-version.mjs'))
  fs.writeFileSync(at('desktop/package.json'), '{\n  "version": "1.12.0",\n  "main": "x"\n}\n')
  execFileSync(process.execPath, [at('scripts/app-version.mjs'), 'desktop', '412'])
  assert.equal(fs.readFileSync(at('desktop/package.json'), 'utf8'), '{\n  "version": "1.12.412",\n  "main": "x"\n}\n')
})

test('the Update button and the menu ask first, and then restart into the new version', async () => {
  const question = 'Restart to use Swarm Browser 1.12.99?'
  assert.deepEqual(await runElectron(path.join(__dirname, 'appUpdate/main.cjs')), {
    atFirst: false, told: { release: 385, id: 'abc' }, shown: true, byHand: true, waits: true,
    newest: ['You have the newest version', 0],
    failed: 'The update did not work. Download it here instead.',
    while: 'Getting the newest version. This can take a few minutes.',
    fromMenu: [question],
    ...(process.platform === 'linux' && { refused: [question, 'The new version was not installed'], command: true, dnf: true, cancelled: [question] }),
    asked: [question, question], installs: [SETUP, true]
  })
})
