'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { runElectron } = require('./runElectron.cjs')
const { available, tell } = require('../src/swarmosLink.cjs')

test("SWARM's own page tells SwarmOS who signed in, and no other page does", async () => {
  const seen = await runElectron(path.join(__dirname, 'swarmosLink/main.cjs'))
  assert.deepEqual(seen.elsewhere, [false, 404], 'not on a computer without SwarmOS')
  assert.equal(seen.here, true)
  assert.equal(seen.said, 202)
  assert.equal(seen.nameOnly, 202)
  assert.deepEqual(seen.bad, [400, 400, 400])
  assert.deepEqual(seen.told, [
    { name: 'bob', password: 'swarm-päss "1"', before: 'older-pass' },
    { name: 'bob', password: '', before: '' }
  ])
  assert.equal(seen.frames, 2)
  assert.equal(seen.fromFrames, 0)
  assert.deepEqual(seen.private, [false, 404])
  assert.equal(seen.fromPrivate, 0)
})

test('the password goes to the program through a pipe, and not in its words', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-swarmos-link-'))
  try {
    const program = path.join(dir, 'swarm-account')
    fs.writeFileSync(program, `#!/bin/sh\nprintf '%s|' "$@" > "${dir}/words"\ncat > "${dir}/new"\nmv "${dir}/new" "${dir}/heard"\n`, { mode: 0o755 })
    assert.equal(tell('{"name":"bob; id","password":"swarm-pass-1"}', { program }), false)
    assert.equal(tell('{"name":"bob","password":"swarm-pass-1","before":"older-pass"}', { program }), true)
    while (!fs.existsSync(path.join(dir, 'heard'))) await new Promise((done) => setTimeout(done, 20))
    assert.equal(fs.readFileSync(path.join(dir, 'words'), 'utf8'), 'from-browser|bob|')
    assert.equal(fs.readFileSync(path.join(dir, 'heard'), 'utf8'), 'swarm-pass-1\nolder-pass\n')
    assert.equal(available({ program, saved: path.join(dir, 'none') }), false, 'nothing without a saved space')
    assert.equal(available({ program, saved: program }), process.platform === 'linux')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
