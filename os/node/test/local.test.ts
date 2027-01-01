// The page's localStorage with the node's at the other end.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import type { Line } from '@/lib/osNode/wire'

const home = process.env.SWARM_NODE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-node-'))
const { storage } = await import('../src/globals.mjs')
after(() => { storage.close(); fs.rmSync(home, { recursive: true, force: true }) })
const { remoteLocalStorage } = await import('@/lib/osNode/remoteLocal')
const { serveLocal } = await import('../src/localDoor')

/** A page's line. What is said waits until `pass`, so a test decides who is first. */
async function open() {
  const toNode: string[] = [], toPage: string[] = []
  let node = (_: string) => {}, page = (_: string) => {}
  const ends: (() => void)[] = []
  serveLocal({ send: (text) => toPage.push(text), onText: (hear) => { node = hear }, onEnd: (end) => ends.push(end) } satisfies Line)
  const local = remoteLocalStorage({ send: (text) => toNode.push(text), onText: (hear) => { page = hear }, onEnd: (end) => ends.push(end) } satisfies Line)
  // Each side writes what it says in the turn after.
  const settled = () => new Promise((resolve) => setImmediate(resolve))
  const pass = async (to: 'node' | 'page') => {
    await settled()
    for (const text of (to === 'node' ? toNode : toPage).splice(0)) (to === 'node' ? node : page)(text)
    await settled()
  }
  const both = async () => { do { await pass('node'); await pass('page') } while (toNode.length || toPage.length) }
  await pass('page')
  return { local: await local, pass, both, end: () => ends.forEach((each) => each()) }
}
const heard = () => {
  const list: unknown[] = []
  const hear = (event: Event) => { const { key, oldValue, newValue } = event as StorageEvent; list.push([key, oldValue, newValue]) }
  window.addEventListener('storage', hear)
  return { list, stop: () => window.removeEventListener('storage', hear) }
}

test('a page has all of it at once, and each hears what the others change', async () => {
  localStorage.setItem('me', 'ada')
  const one = await open(), two = await open()
  assert.deepEqual({ ...one.local }, { me: 'ada' })
  const { list, stop } = heard()
  one.local.setItem('theme', 'dark')
  assert.equal(one.local.getItem('theme'), 'dark')
  assert.equal(localStorage.getItem('theme'), null)
  await one.both()
  assert.equal(localStorage.getItem('theme'), 'dark')
  await two.both()
  assert.equal(two.local.theme, 'dark')
  // The engine heard it, and so did the second page, but not the one that did it.
  assert.deepEqual(list, [['theme', null, 'dark'], ['theme', null, 'dark']])
  localStorage.removeItem('me')
  await one.both()
  assert.deepEqual([...Object.keys(one.local)], ['theme'])
  two.local.clear()
  await two.both(); await one.both()
  assert.deepEqual([localStorage.length, one.local.length, two.local.length], [0, 0, 0])
  stop()
})

test('after two changes at once, all of them have the same', async () => {
  const { local, pass, both } = await open()
  // The node's change is on its way when the page makes its own: the page's is the later one.
  localStorage.setItem('a', 'node')
  local.setItem('a', 'page')
  await pass('page')
  assert.equal(local.getItem('a'), 'page')
  await both()
  assert.deepEqual([local.getItem('a'), localStorage.getItem('a')], ['page', 'page'])
  // And when the node changes it after it had the page's, the node's is.
  local.setItem('a', 'page again')
  await pass('node')
  localStorage.setItem('a', 'node again')
  await both()
  assert.deepEqual([local.getItem('a'), localStorage.getItem('a')], ['node again', 'node again'])
  // The same for clearing.
  localStorage.setItem('b', 'from before')
  local.clear()
  local.setItem('c', 'after')
  await both()
  assert.deepEqual([{ ...local }, { ...localStorage }], [{ c: 'after' }, { c: 'after' }])
  localStorage.clear()
  local.setItem('d', 'kept')
  await both()
  assert.deepEqual([{ ...local }, { ...localStorage }], [{ d: 'kept' }, { d: 'kept' }])
})

test('what could not be kept is not shown as kept, and a page whose node is gone is told', async () => {
  const { local, both, end } = await open()
  local.setItem('d', 'new')
  const stop = storage.onLocal(() => { throw new Error('the drive is full') })
  await both()
  stop()
  assert.equal(local.getItem('d'), localStorage.getItem('d'))
  end()
  assert.throws(() => local.setItem('e', '1'), { name: 'InvalidStateError' })
  assert.equal(local.getItem('e'), null)
})
