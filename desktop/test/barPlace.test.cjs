'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { runElectron } = require('./runElectron.cjs')

test('the bar moves to the bottom and back in every window, and the choice is kept', async () => {
  const top = { page: [80, 0], bar: [0, 'far'] }
  const bottom = { page: [0, 80], bar: ['far', 0] }
  assert.deepEqual(await runElectron(path.join(__dirname, 'barPlace/main.cjs')), {
    atFirst: [top, top], moved: [bottom, bottom], kept: { bottom: true }, laterWindow: bottom, fullscreen: [0, 0], back: [top, top, top]
  })
})
