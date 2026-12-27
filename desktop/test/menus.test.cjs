'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { runElectron } = require('./runElectron.cjs')

test('the menu item for the newest version gets it, and stands out once there is one', async () => {
  assert.deepEqual(await runElectron(path.join(__dirname, 'menus/main.cjs')), {
    before: { label: 'Get the newest version', sign: false },
    after: { label: 'Get the newest version: 99.0.0', sign: true },
    did: ['newest', 'newest']
  })
})
