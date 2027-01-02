'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { replacedSince, whenReplaced } = require('../src/replaced.cjs')

test('a new version counts once it has settled in the place of the one that runs', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-replaced-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const place = path.join(dir, 'swarm-browser')
  const put = (text) => { fs.writeFileSync(`${place}.new`, text); fs.renameSync(`${place}.new`, place) }
  put('one')
  fs.linkSync(place, `${place}.runs`) // a program that runs keeps its file, so the new one can't get its number
  const replaced = replacedSince(place)
  assert.deepEqual([replaced(), replaced()], [false, false])
  put('two')
  assert.deepEqual([replaced(), replaced(), replaced()], [false, true, true])
  fs.rmSync(place)
  assert.deepEqual([replaced(), replaced()], [false, false])
})

test('it starts anew once, and only while nobody uses it', async () => {
  const asked = []
  let times = 0
  await new Promise((done) => whenReplaced({
    everyMs: 1,
    replaced: () => true,
    isFree: () => asked.push('free?') > 2,
    startAnew: () => { times += 1; setTimeout(done, 20) }
  }).ref())
  assert.deepEqual([asked.length, times], [3, 1])
})
