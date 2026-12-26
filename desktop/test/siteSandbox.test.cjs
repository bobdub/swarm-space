'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const path = require('node:path')
const electron = require('electron')
const { APP_ORIGIN } = require('../src/address.cjs')

/** Runs siteSandbox/main.cjs in the real Electron and returns what it saw. */
function runElectron(...extra) {
  // Test machines often block Chromium's sandbox and have no screen.
  const args = [path.join(__dirname, 'siteSandbox/main.cjs'), ...extra,
    ...(process.platform === 'linux' ? ['--no-sandbox', '--ozone-platform=headless', '--disable-gpu'] : [])]
  return new Promise((resolve, reject) => {
    // Electron's advice to developers would mix with what the sites say.
    const env = { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
    const child = spawn(electron, args, { timeout: 60_000, env })
    let out = ''
    child.stdout.on('data', (data) => { out += data })
    child.stderr.on('data', (data) => { out += data })
    child.on('error', reject)
    child.on('close', (code) => {
      const line = /^RESULT (.*)$/m.exec(out)
      if (code === 0 && line) resolve(JSON.parse(line[1]))
      else reject(new Error(`Electron exited with ${code}:\n${out}`))
    })
  })
}

test('a hostile site gets nothing, even without its content policy', async () => {
  const seen = await runElectron()
  const { results } = seen
  assert.ok(seen.control.includes('udp') && seen.control.some((line) => line.includes('/control')), `the listeners work: ${seen.control}`)
  assert.deepEqual(seen.leaked, [], 'nothing reached the network')
  for (const [name, { stayed }] of Object.entries(results)) {
    if (name !== 'stuck') assert.equal(stayed, true, `${name} stayed where it was`)
  }
  assert.deepEqual(results.reach.said.toSorted(), [
    'above true', 'geolocation denied', 'indexedDB refused', 'localStorage refused',
    'node undefined,undefined,undefined', 'notifications denied'
  ])
  assert.ok(results.popup.said.includes('popup null'))
  assert.ok(results.nested.said.includes('nested undefined'))
  assert.equal(seen.downloads, 0)
  assert.equal(seen.windows, 1)
  assert.equal(seen.ownSession, true)
  // Asking for Node, a preload or another session changes nothing.
  assert.deepEqual(seen.greedy.said, ['undefined undefined'])
  assert.equal(seen.opened, 0, 'only a page made by the app may be shown')
  // The home page answered all of this while one site sat in an endless loop.
  assert.deepEqual(results.stuck.said, ['stuck'])
  assert.equal(seen.home, `${APP_ORIGIN}/`)
})

test('without the system sandbox no site runs at all', async () => {
  const { results } = await runElectron('--refuse-sites')
  for (const [name, { said, refused }] of Object.entries(results)) {
    assert.equal(refused, true, name)
    assert.deepEqual(said, [], name)
  }
})
