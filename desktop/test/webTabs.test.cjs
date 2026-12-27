'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { runElectron } = require('./runElectron.cjs')

test('websites in tabs of the real window, apart from SWARM', async () => {
  assert.equal(await runElectron(path.join(__dirname, 'webTabs/main.cjs')), true)
})
