'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { APP_ORIGIN } = require('../src/address.cjs')
const { runElectron } = require('./runElectron.cjs')

test('the last window goes on out of sight only when asked to, and quitting still quits', async () => {
  assert.deepEqual(await runElectron(path.join(__dirname, 'keepSharing/main.cjs')), {
    atFirst: false, otherCloses: true, hides: true, runsOn: `${APP_ORIGIN}/sites`, callOver: true,
    comesBack: true, tray: [1, 0], closes: true, quits: true
  })
})
