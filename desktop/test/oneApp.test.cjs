'use strict'

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')
const { isOnlyApp, onLaterStart } = require('../src/oneApp.cjs')

/** The app that runs, and what it heard of later starts. */
function running() {
  const app = Object.assign(new EventEmitter(), { requestSingleInstanceLock: () => true })
  const heard = []
  assert.equal(isOnlyApp(app), true)
  onLaterStart((argv) => heard.push(argv))
  return { app, heard }
}

/** One that is started later. `answers` is how each of its asks ends: 'told', 'lost' (Chromium says no and tells nobody) or 'first'. */
function later(first, argv, answers, platform = 'linux') {
  const app = Object.assign(new EventEmitter(), {
    requestSingleInstanceLock(said) {
      const answer = answers.shift()
      if (answer === 'told') first.app.emit('second-instance', {}, argv, '/', structuredClone(said))
      return answer === 'first'
    }
  })
  return isOnlyApp(app, platform)
}

test('a start in the same moment, which Chromium tells nobody about, is heard all the same', () => {
  const first = running()
  assert.equal(later(first, ['swarm-browser'], ['lost', 'told']), false)
  assert.deepEqual(first.heard, [['swarm-browser']])
})

test('a start that was heard the first time counts once, and the next one again', () => {
  const first = running()
  later(first, ['swarm-browser', 'a'], ['told', 'told'])
  later(first, ['swarm-browser', 'a'], ['told', 'told'])
  assert.deepEqual(first.heard, [['swarm-browser', 'a'], ['swarm-browser', 'a']])
})

test('when the one that ran is gone by then, this one takes its place', () => {
  assert.equal(later(running(), [], ['lost', 'first']), true)
})

test('Windows has no such gap, and a version from before this says nothing of its start', () => {
  const first = running()
  assert.equal(later(first, ['x'], ['told'], 'win32'), false)
  first.app.emit('second-instance', {}, ['old'], '/', null)
  assert.deepEqual(first.heard, [['x'], ['old']])
})
