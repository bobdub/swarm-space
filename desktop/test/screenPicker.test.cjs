'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const logic = require('../src/screenPicker/logic.cjs')

const picture = { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AA' }
const noPicture = { isEmpty: () => true, toDataURL: () => 'data:,' }
const screen = { id: 'screen:0:0', name: 'Entire Screen', thumbnail: picture }
const win = { id: 'window:42:0', name: '<b>Notes</b>', thumbnail: noPicture }

test('the system chooser is only expected on Linux with Wayland', () => {
  const wayland = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' }
  assert.equal(logic.usesSystemChooser('linux', wayland), true)
  assert.equal(logic.usesSystemChooser('win32', wayland), false)
  assert.equal(logic.usesSystemChooser('linux', { XDG_SESSION_TYPE: 'x11' }), false)
  assert.equal(logic.usesSystemChooser('linux', { XDG_SESSION_TYPE: 'wayland' }), false)
  assert.equal(logic.usesSystemChooser('linux', {}), false)
})

test('screens and windows are asked for together, without thumbnails on Wayland', () => {
  assert.deepEqual(logic.sourceOptions(true), {
    types: ['screen', 'window'],
    thumbnailSize: { width: 0, height: 0 }
  })
  assert.deepEqual(logic.sourceOptions(false).types, ['screen', 'window'])
  assert.ok(logic.sourceOptions(false).thumbnailSize.width > 0)
})

test('sound is offered only on Windows, and only if the page asked', () => {
  assert.equal(logic.canShareSound('win32', true), true)
  assert.equal(logic.canShareSound('win32', false), false)
  assert.equal(logic.canShareSound('linux', true), false)
})

test('sources become plain items', () => {
  assert.deepEqual(logic.toItem(screen), {
    id: 'screen:0:0',
    kind: 'screen',
    name: 'Entire Screen',
    thumbnail: 'data:image/png;base64,AA'
  })
  assert.deepEqual(logic.toItem(win), {
    id: 'window:42:0',
    kind: 'window',
    name: '<b>Notes</b>',
    thumbnail: null
  })
  assert.equal(logic.toItem({ ...win, name: ' ' }).name, 'Untitled window')
  assert.equal(logic.toItem({ ...screen, name: '' }).name, 'Screen')
})

test('a source chosen in the system chooser is used without asking again', () => {
  assert.deepEqual(logic.planForSources([win], true), { pick: false, source: win })
  assert.deepEqual(logic.planForSources([], true), { pick: false, source: null })
  assert.deepEqual(logic.planForSources([screen, win], true), { pick: true })
})

test('without a system chooser we always ask, even for one source', () => {
  assert.deepEqual(logic.planForSources([screen], false), { pick: true })
  assert.deepEqual(logic.planForSources([], false), { pick: true })
})

test('the reply matches the choice', () => {
  const sources = [screen, win]
  const video = { id: win.id, name: win.name }
  assert.deepEqual(logic.chooseReply(sources, { id: win.id, sound: false }, true), { video })
  assert.deepEqual(logic.chooseReply(sources, { id: win.id, sound: true }, true), { video, audio: 'loopback' })
  assert.deepEqual(logic.chooseReply(sources, { id: win.id, sound: true }, false), { video })
  assert.deepEqual(logic.chooseReply(sources, { id: win.id, sound: 'yes' }, true), { video })
})

test('cancelling, unknown ids and junk refuse', () => {
  for (const choice of [null, undefined, 'screen:0:0', {}, { id: 'window:1:0' }]) {
    assert.equal(logic.chooseReply([screen], choice, true), null)
  }
  assert.equal(logic.replyFor(null, true), null)
})

test('once lets only the first answer through', () => {
  const seen = []
  const answer = logic.once((value) => seen.push(value))
  answer(null)
  answer('later')
  assert.deepEqual(seen, [null])
})
