'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { APP_ORIGIN } = require('../src/address.cjs')
const { runElectron } = require('./runElectron.cjs')

test('SWARM comes from this device alone, and nothing else changes for the page', async () => {
  const seen = await runElectron(path.join(__dirname, 'connection/main.cjs'))
  assert.equal(seen.hostAsked, 0, 'the host the address names was never contacted')
  assert.deepEqual(seen.first, [APP_ORIGIN, true, 1])
  assert.deepEqual(seen.version, { release: 1, id: 'r1', app: '1.12.98' })
  assert.equal(seen.missing, 404)
  assert.equal(seen.posted, 405)
  assert.equal(seen.worker, 1)
  assert.equal(seen.frame, 'frame null')

  assert.equal(seen.allowed, APP_ORIGIN, 'other servers see who asks')
  assert.equal(seen.refused, 'TypeError', 'and their refusals hold')

  assert.equal(seen.newVersion, 2)
  assert.equal(seen.oldFile, 'window.later = 1')
  assert.deepEqual(seen.refreshed, [2, 'kept'])
  assert.equal(seen.afterCrash, 2)
  assert.equal(seen.afterDetach, 2)

  assert.deepEqual(seen.fallback, [APP_ORIGIN, 'host', 'kept', 404])
  assert.deepEqual(seen.back, [2, 404], 'a file that fails its hash is refused, from the host too')
  assert.equal(seen.nothing, true)
  assert.equal(seen.saves, 7)
})
