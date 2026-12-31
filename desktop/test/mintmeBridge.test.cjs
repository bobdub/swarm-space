'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { runElectron } = require('./runElectron.cjs')
const { mountedServer, POOL } = require('../src/mintmeBridge.cjs')

test("SWARM's page mines through the Personal Server on this computer, and nobody else does", async () => {
  const seen = await runElectron(path.join(__dirname, 'mintmeBridge/main.cjs'))
  assert.deepEqual(seen.none, [404, null], 'nothing is offered without a Personal Server')
  assert.equal(seen.listeningBefore, false, 'and nothing listens')

  assert.deepEqual(seen.offered, [200, true])
  assert.equal(seen.sameAgain, true)
  assert.equal(seen.byName, true, 'swarm://local/mintme-bridge is the same place')
  assert.deepEqual(seen.unknown, [404, 404, 404, 404], 'only what is on the list is offered')
  assert.equal(seen.posted, 405)
  assert.equal(seen.mined, 'pool heard login')
  assert.deepEqual(seen.asked, [[`/mintme-bridge?pool=${encodeURIComponent(POOL)}`, null, null]], 'the server is asked for its one pool, by the app and not the page')
  assert.equal(seen.passwordInPage, false)

  assert.equal(seen.stranger, 'closed 1006', 'a page of another address is turned away')
  assert.equal(seen.guess, 'closed 1006', 'and so is a wrong word')
  assert.equal(seen.elsewhere, 'closed 1006', 'and a word with more behind it')
  assert.equal(seen.askedAfterRefusals, 1, 'none of them reached the server')

  assert.equal(seen.second, 'pool heard next')
  assert.equal(seen.third, 'closed 1006', 'two lines are all there are')

  assert.equal(seen.refused, 'closed 1011')
  assert.equal(seen.unmounted, 'closed 1011')
  assert.deepEqual(seen.noneAgain, [404, null])
})

test('the mounted Personal Server is read from what SwarmOS keeps of it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-personal-server-'))
  const put = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
  try {
    assert.equal(mountedServer(dir), null, 'none was ever set up')
    put('servers/Home', 'a-good-password\n7778\n')
    assert.equal(mountedServer(dir), null, 'none is mounted')
    put('mounted', 'Home\n')
    assert.deepEqual(mountedServer(dir), { port: 7778, password: 'a-good-password' })

    put('mounted', 'Gone\n')
    assert.equal(mountedServer(dir), null)
    for (const name of ['../servers/Home', 'servers/Home', '.', '..', '']) {
      put('mounted', `${name}\n`)
      assert.equal(mountedServer(dir), null, `"${name}" is no server's name`)
    }
    put('mounted', 'Home\n')
    // Only the ports SwarmOS gives a Personal Server: nothing else on this computer is ever dialled.
    for (const port of ['22', '7776', '7800', '80', '7778.5', 'x', '']) {
      put('servers/Home', `a-good-password\n${port}\n`)
      assert.equal(mountedServer(dir), null, `port "${port}"`)
    }
    for (const password of ['', 'with space', 'new\rline']) {
      put('servers/Home', `${password}\n7778\n`)
      assert.equal(mountedServer(dir), null)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
