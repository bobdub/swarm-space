'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { runElectron } = require('./runElectron.cjs')

test('private tabs in the real window, apart from the account and from each other', async () => {
  assert.equal(await runElectron(path.join(__dirname, 'privateTabs/main.cjs')), true)
})
