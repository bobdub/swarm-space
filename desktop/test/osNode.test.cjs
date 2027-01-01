'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { runElectron } = require('./runElectron.cjs')

test('with an engine in SwarmOS this app is its window, and never an engine beside it', { skip: process.platform !== 'linux' }, async () => {
  const seen = await runElectron(path.join(__dirname, 'osNode/main.cjs'))
  assert.deepEqual(seen.before, ['own page', 404, 'the set-up', true], 'without a node everything is as it was')

  const waits = 'SwarmOS is starting SWARM…'
  assert.deepEqual(seen.withoutPage, [waits, 'own page', 404], 'a node that runs is waited for, also when it has no page yet')
  assert.equal(seen.page, 'page of the node')
  assert.equal(seen.account, 404, 'the account is made by the node')
  assert.deepEqual(seen.said, ['storage: hello', 'mesh: hello', 'local: hello'])
  assert.equal(seen.large, 3_000_000, 'what is long arrives whole')
  assert.equal(seen.ended, true, 'the page learns that its line ended')

  assert.deepEqual(seen.refused, ['closed 1006', 'closed 1006', 'closed 1006'], 'another address, a wrong word, and a line there is none of')
  assert.deepEqual(seen.private, ['own page', 404], 'a private tab is nobody')
  assert.deepEqual(seen.sharing, [{ on: false, out: false }, { on: true, out: false }, 400, [false, true]], "what is shared is the node's choice, and the app's menu follows it")

  assert.deepEqual(seen.notMoving, [400, 400], 'keys are for a move alone')
  assert.equal(seen.moving, true)
  assert.deepEqual(seen.keys, [true, true, true, true, true], 'each key does on SwarmOS what it did in the browser')
  assert.deepEqual(seen.odd, [400, 400, {}, 'moved'])

  assert.equal(seen.waits, waits, 'a node that is away is waited for')
  assert.equal(seen.privateWaits, 'own page')
  assert.equal(seen.back, 'page of the node')
  assert.deepEqual([seen.broken, seen.gone], [waits, waits], 'nor is there a second engine when its page is damaged or gone')
  assert.equal(seen.removed, 'own page', 'and not once SwarmOS has none any more')
})
