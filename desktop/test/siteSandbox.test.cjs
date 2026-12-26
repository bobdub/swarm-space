'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { APP_ORIGIN } = require('../src/address.cjs')
const { runElectron } = require('./runElectron.cjs')

const run = (...extra) => runElectron(path.join(__dirname, 'siteSandbox/main.cjs'), ...extra)

test('a hostile site gets nothing, even without its content policy', async () => {
  const seen = await run()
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
  const { results } = await run('--refuse-sites')
  for (const [name, { said, refused }] of Object.entries(results)) {
    assert.equal(refused, true, name)
    assert.deepEqual(said, [], name)
  }
})
