'use strict'

const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { inTurn } = require('../src/inTurn.cjs')

const linux = { skip: process.platform !== 'linux' && 'only Linux has turns' }
const folder = (t) => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-turn-'))
  t.after(() => fs.rmSync(made, { recursive: true }))
  return made
}

/** Another program that has the turn for `dir`, and stays in the middle of it. */
async function holder(dir) {
  const child = spawn(process.execPath, ['-e', `
    require(${JSON.stringify(require.resolve('../src/inTurn.cjs'))}).inTurn(${JSON.stringify(dir)}, () => {
      require('node:fs').writeSync(1, 'mine')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
    })`], { stdio: ['ignore', 'pipe', 'inherit'] })
  await once(child.stdout, 'data')
  return child
}

test('whoever comes meanwhile waits, and has its turn when the other is gone, however it went', linux, async (t) => {
  const dir = folder(t)
  const first = await holder(dir)
  t.after(() => first.kill('SIGKILL'))
  const order = []
  const later = [1, 2, 3].map((n) => inTurn(dir, () => { order.push(n); return n }))
  // Another account's start doesn't wait for this one.
  assert.equal(await inTurn(folder(t), () => 'other'), 'other')
  assert.deepEqual(order, [])
  first.kill('SIGKILL')
  assert.deepEqual(await Promise.all(later), [1, 2, 3])
  assert.deepEqual(order.sort(), [1, 2, 3])
})

test('a turn that fails is over too', linux, async (t) => {
  const dir = folder(t)
  await assert.rejects(inTurn(dir, () => { throw new Error('no') }), /^Error: no$/)
  assert.equal(await inTurn(dir, () => 'next'), 'next')
})

test('elsewhere nothing waits', async () => {
  assert.equal(await inTurn('/any', () => 'now', 'win32'), 'now')
})
