'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { HOSTED, OWN } = require('../src/origin.cjs')
const { runElectron } = require('./runElectron.cjs')

/** A profile of its own, and a way to start the app on it. */
function profile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-move-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  return (step) => runElectron(path.join(__dirname, 'move/main.cjs'), dir, step)
}

const ACCOUNT = {
  names: ['swarm-groupware'], me: '{"id":"alice"}', version: 7, stores: ['empty', 'keys', 'posts'], posts: 300, tagged: 100,
  intact: true, blob: 'b9text/x', set: 3, locked: true, signs: true
}
const ORIGINAL = { ...ACCOUNT, names: ['external-storage-handles', 'swarm-groupware'] }

test('a new member starts at the own address', async (t) => {
  const { result, note } = await profile(t)('fresh')
  assert.deepEqual(result, { origin: OWN })
  assert.equal(note.own, true)
  assert.equal(note.copied, false)
})

test('an account moves whole, once, and deleting it takes the old copy along', async (t) => {
  const start = profile(t)
  await start('seed')
  const { result, note, here, there } = await start('move')
  assert.deepEqual(result, { origin: OWN })
  assert.equal(note.copied, true)
  assert.deepEqual(here, ACCOUNT)
  assert.deepEqual(there, ORIGINAL, 'the original is as it was')

  const lost = await start('lostNote')
  assert.deepEqual(lost, { result: { origin: OWN }, me: 'newer' }, 'never copied over newer work')

  assert.deepEqual(await start('wipe'), { had: true, before: null, kept: true, has: false, there: { names: [], me: null } })
})

test('a move that is cut off starts over', async (t) => {
  const start = profile(t)
  await start('seed')
  await assert.rejects(start('cut'), /exited with/)
  const { result, here, there } = await start('move')
  assert.deepEqual(result, { origin: OWN })
  assert.deepEqual(here, ACCOUNT)
  assert.deepEqual(there, ORIGINAL)
})

test('when it can\'t move, the account stays usable where it is', async (t) => {
  const start = profile(t)
  await start('seed')
  const { first, soon, there, note } = await start('impossible')
  assert.equal(first.origin, HOSTED)
  assert.match(first.failed, /ImageData/)
  assert.deepEqual(soon, { origin: HOSTED }, 'not tried again right away')
  assert.equal(note.own, undefined)
  assert.equal(there.posts, 300)
  const { nextVersion, here } = await start('possible')
  assert.deepEqual(nextVersion, { origin: OWN })
  assert.deepEqual(here, ACCOUNT)
})

test('without room for a second copy it stays, and says so', async (t) => {
  const start = profile(t)
  await start('seed')
  const { result, there } = await start('full')
  assert.equal(result.origin, HOSTED)
  assert.equal(result.failed, 'space')
  assert.ok(result.need > 50e6)
  assert.deepEqual(there, ORIGINAL)
})
