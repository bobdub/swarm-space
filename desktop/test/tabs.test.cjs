'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { Tabs, PageHistory, PAGE_ENTRIES } = require('../src/tabs.cjs')
const { runElectron } = require('./runElectron.cjs')

/** A page with a history as Chromium keeps it, and tabs that share it. The same cases are in mobile's TabsTest.java. */
function browser(...paths) {
  const tabs = new Tabs()
  const history = new PageHistory()
  let list = []
  let at = -1
  const page = {
    tabs,
    history,
    get path() { return list[at] },
    moved(loaded = false) {
      if (Tabs.pageMoved(tabs.active, history, { path: list[at], index: at, length: list.length, loaded })) page.bring()
    },
    push(path, loaded) {
      list = [...list.slice(0, at + 1), path].slice(-PAGE_ENTRIES)
      at = list.length - 1
      page.moved(loaded)
    },
    replace(path) { list[at] = path; page.moved() },
    go(index) { at = index; page.moved() },
    get at() { return at },
    bring() {
      const { entry } = tabs.active
      if (history.entry === entry) return
      const step = history.stepTo(entry)
      history.expected = entry
      page.steps = step !== null
      if (step === null) page.push(entry.path)
      else page.go(step)
    },
    show(tab) { tabs.active = tab; page.bring() },
    step(by) { if (tabs.active.step(by)) page.bring() },
    get places() { return tabs.active.entries.map((entry) => entry.path) }
  }
  for (const each of paths) tabs.add(each)
  history.expected = tabs.active.entry
  page.push(tabs.active.path, true)
  return page
}

test('each tab has a Back and Forward of its own on the page they share', () => {
  const page = browser('/')
  const first = page.tabs.active
  page.push('/wallet')
  const second = page.tabs.add('/new-tab')
  page.show(second)
  page.push('/sites/garden')
  assert.equal(second.canGoBack, true)
  page.show(first)
  assert.equal(page.path, '/wallet')
  assert.equal(page.steps, true, 'the page steps back itself, so it is as it was left')
  page.step(-1)
  assert.equal(page.path, '/')
  assert.equal(first.canGoBack, false)
  page.step(1)
  assert.equal(page.path, '/wallet')
  page.push('/explore')
  page.show(second)
  assert.equal(page.path, '/sites/garden')
  assert.equal(page.steps, false, 'that step is gone, so the router opens it')
  page.step(-1)
  assert.equal(page.path, '/new-tab')
  assert.deepEqual(page.places, ['/new-tab', '/sites/garden'])
})

test("a page's own Back button never leaves its tab", () => {
  const page = browser('/')
  const second = page.tabs.add('/download')
  page.show(second)
  page.push('/terms')
  page.show(page.tabs.all[0])
  page.show(second)
  assert.equal(page.path, '/terms')
  page.go(0)
  assert.equal(page.tabs.active, second)
  assert.equal(page.path, '/download')
  page.go(0)
  assert.deepEqual(page.places, ['/', '/terms'], 'with nothing behind it, the tab itself is there')
})

test("an address another tab was at is still a new place in this one", () => {
  const page = browser('/')
  const [first] = page.tabs.all
  page.show(page.tabs.add('/explore'))
  page.show(first)
  page.push('/explore')
  assert.deepEqual(page.places, ['/', '/explore'])
  page.step(-1)
  assert.equal(page.path, '/')
})

test('a redirect, a second press and a full history keep a tab true', () => {
  const page = browser('/')
  page.push('/downloads')
  page.replace('/download')
  assert.deepEqual(page.places, ['/', '/download'])
  // The member goes back to the first tab before the router reached the second.
  const [first] = page.tabs.all
  const second = page.tabs.add('/wallet')
  page.tabs.active = second
  page.history.expected = second.entry
  page.tabs.active = first
  page.push('/wallet')
  assert.equal(page.path, '/download')
  assert.deepEqual(page.places, ['/', '/download'])
  assert.equal(second.path, '/wallet')
  for (let i = 0; i < 2 * PAGE_ENTRIES; i++) page.push(`/posts/${i}`)
  page.step(-1)
  assert.equal(page.path, `/posts/${2 * PAGE_ENTRIES - 2}`)
  assert.equal(page.steps, true)
})

test('a step into a page loaded separately goes through the router', () => {
  const page = browser('/')
  page.push('/wallet', true)
  page.step(-1)
  assert.equal(page.path, '/')
  assert.equal(page.steps, false)
})

test('a private tab is kept nowhere', () => {
  const tabs = new Tabs()
  const home = tabs.add('/')
  const site = tabs.add('https://a.example/')
  const hidden = tabs.add('/wallet', { private: 'private-1' })
  const beside = tabs.add('https://b.example/', { private: 'private-1' })
  assert.deepEqual([home, site, hidden, beside].map((tab) => [tab.private, tab.hasOwnPage, tab.isWeb]),
    [[null, false, false], [null, true, true], ['private-1', true, false], ['private-1', true, true]])
  tabs.active = hidden
  assert.deepEqual(tabs.save((at) => at), { paths: ['/', 'https://a.example/'], active: 0 }, 'not for the next start')
  tabs.remove(beside)
  assert.equal(tabs.reopen(), null, 'and not to reopen')
  tabs.withoutPrivate()
  assert.deepEqual(tabs.all, [home, site])
  assert.equal(tabs.active, home)
  tabs.add('/new-tab', { private: 'private-2' })
  tabs.withoutWeb()
  assert.deepEqual(tabs.all, [home], 'where websites are not shown, private tabs are not either')
  const only = new Tabs()
  only.add('/new-tab', { private: 'private-3' })
  only.withoutPrivate()
  assert.deepEqual(only.all.map((tab) => [tab.path, tab.private]), [['/', null]], 'a window is never left without a tab')
})

test('a closed tab leaves for the one it came from', () => {
  const tabs = new Tabs()
  const first = tabs.add('/')
  const last = tabs.add('/wallet')
  const site = tabs.add('https://example.com/')
  site.from = first
  assert.equal(tabs.neighbour(site), first)
  tabs.remove(first)
  assert.equal(tabs.neighbour(site), last)
  assert.deepEqual([site.isWeb, last.isWeb], [true, false])
})

test('closing goes to the neighbour, and a closed tab comes back where it was', () => {
  const page = browser('/a', '/b', '/c')
  const { tabs } = page
  const byPath = (at) => tabs.all.find((tab) => tab.path === at)
  assert.deepEqual(tabs.all.map((tab) => tab.path), ['/a', '/c', '/b'], 'a new tab opens beside the one in use')
  assert.equal(tabs.neighbour(byPath('/c')), byPath('/b'))
  assert.equal(tabs.neighbour(byPath('/b')), byPath('/c'))
  assert.equal(tabs.along(-1), byPath('/b'))
  const c = byPath('/c')
  c.add({ path: '/c/2' })
  tabs.remove(c)
  const back = tabs.reopen()
  assert.deepEqual([back.path, back.canGoBack], ['/c/2', true])
  assert.equal(tabs.reopen(), null)
  tabs.active = back
  assert.deepEqual(tabs.save((at) => (at === '/a' ? null : at)), { paths: ['/c/2', '/b'], active: 0 })
  while (tabs.add('/x'));
  assert.equal(tabs.all.length, 60)
  tabs.remove(byPath('/b'))
  tabs.active = tabs.all[0]
  assert.equal(tabs.neighbour(tabs.all.at(-1)), tabs.all.at(-2))
})

test('tabs, bookmarks, history and downloads in the real window', async () => {
  assert.equal(await runElectron(path.join(__dirname, 'tabs/main.cjs')), true)
})
