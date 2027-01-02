'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { pbkdf2Sync } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { NodeAccount } = require('../src/nodeAccount.cjs')
const { asks } = require('../src/nodeMode.cjs')
const { runElectron } = require('./runElectron.cjs')

// SwarmOS is a Linux.
const only = { skip: process.platform !== 'linux' }

test('SwarmOS starts the node without a window, and opening the browser attaches to it', only, async () => {
  const seen = await runElectron(path.join(__dirname, 'nodeMode/main.cjs'), '--node')
  const key = pbkdf2Sync('zyx87654', Buffer.alloc(16, 7), 200_000, 32, 'sha256').toString('base64')
  assert.deepEqual(seen, {
    standby: ['/sites', false, 1],
    tabsWait: true,
    waits: '{"name":"tester_1"}',
    key: [200, JSON.stringify({ key })],
    refused: [400, 400, 400],
    private: [404, 400],
    stillWaits: true,
    made: 200,
    after: [false, 'tester_1\n', 404],
    attached: [true, 0, 'the same', { paths: ['/brain', '/wallet', '/feed'], active: 2 }],
    stays: true,
    again: { paths: ['/brain', '/wallet', '/feed'], active: 2 },
    hung: ['/sites', 2, false],
    unseen: true,
    early: [],
    late: true
  })
})

test('only a second start without --node asks for a window', only, () => {
  assert.deepEqual(asks(['swarm-browser', '--node']), { node: true, window: false })
  assert.deepEqual(asks(['swarm-browser', '--node', '--show']), { node: true, window: true })
  assert.deepEqual(asks(['swarm-browser', 'swarm://home/feed']), { node: false, window: true })
})

test('the account of the set-up is read only from a file that is this person\'s alone', only, () => {
  const run = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-node-account-'))
  try {
    const file = path.join(run, 'swarmos-node-account')
    const account = new NodeAccount({ run, home: run })
    const write = (text, mode = 0o600) => { fs.rmSync(file, { force: true }); fs.writeFileSync(file, text); fs.chmodSync(file, mode) }
    assert.equal(account.offer(), null)
    write('tester_1\nzyx87654\n')
    assert.deepEqual(account.offer(), { name: 'tester_1' })
    for (const [text, mode] of [['tester_1\nzyx87654\n', 0o644], ['a-b\nzyx87654\n'], ['tester_1\nshort\n'], ['tester_1']]) {
      write(text, mode)
      assert.equal(account.offer(), null)
    }
    fs.rmSync(file)
    fs.writeFileSync(path.join(run, 'other'), 'tester_1\nzyx87654\n', { mode: 0o600 })
    fs.symlinkSync(path.join(run, 'other'), file)
    assert.equal(account.offer(), null)
  } finally {
    fs.rmSync(run, { recursive: true, force: true })
  }
})
