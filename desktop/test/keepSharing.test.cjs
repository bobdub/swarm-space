'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { APP_ORIGIN } = require('../src/address.cjs')
const { runElectron } = require('./runElectron.cjs')

test('the last window goes on out of sight only when asked to, and quitting still quits', async () => {
  assert.deepEqual(await runElectron(path.join(__dirname, 'keepSharing/main.cjs')), {
    atFirst: false,
    offers: { on: false, speed: 1, data: 50, out: true, node: false },
    refuses: [null, null, null, null, null],
    takes: { on: true, speed: 2, data: 0, out: true, node: false },
    kept: { keep: true, speed: 2, data: 0 },
    out: true,
    told: [[true, true, 5], [false, true, 5]],
    otherCloses: true, hides: true, runsOn: `${APP_ORIGIN}/sites`, callOver: true,
    follows: { on: false, speed: 3, data: 4, out: false, node: false }, chosen: [{ on: true }, { on: true }],
    comesBack: true, tray: [1, 0], closes: true, quits: true
  })
})
