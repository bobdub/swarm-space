'use strict'

/**
 * Which tabs a window has and where each one is. No Electron here: the window
 * tells what its pages did and is told what to show. The same rules as
 * mobile's Tabs.java; change them together, with the same cases in both tests.
 *
 * SWARM can hold its peers and a call in one running page only, so tabs share
 * that page: a tab is a place in SWARM with its own Back and Forward, and going
 * to another tab moves the page there through the app's router. Websites are the
 * exception: each has a page of its own (webTabs.cjs), kept apart from SWARM's.
 * So is a private tab, which has its own page for SWARM as well, with an account
 * of its own, and is kept nowhere: not for the next start and not to reopen.
 */

/** Chromium keeps this many entries in a page's own history. */
const PAGE_ENTRIES = 50
const MAX_TABS = 60
const MAX_ENTRIES = 50
const MAX_CLOSED = 10

/** An entry is one place in a tab, and is compared by identity: two tabs can be at the same path. */
const entryAt = (path) => ({ path })

class Tab {
  constructor(id, entries, at, privately = null) {
    this.id = id
    this.entries = entries
    this.at = at
    /** For a private tab, the name of what it keeps apart, which the tabs it opens share. Null for any other tab. */
    this.private = privately
    /** The tab that opened this one, to go back to when it closes. */
    this.from = null
  }

  get entry() { return this.entries[this.at] }
  get path() { return this.entry.path }
  /** A website, which has a page and a history of its own. Only its present address is kept here. */
  get isWeb() { return !this.path.startsWith('/') }
  /** A website or a private tab: it has a page of its own, and SWARM's shared page is never moved for it. */
  get hasOwnPage() { return this.private !== null || this.isWeb }
  get canGoBack() { return this.at > 0 }
  get canGoForward() { return this.at < this.entries.length - 1 }

  /** A new place after this one. What was ahead is gone, as in any browser. */
  add(entry) {
    this.entries.length = this.at + 1
    this.entries.push(entry)
    if (this.entries.length > MAX_ENTRIES) this.entries.shift()
    this.at = this.entries.length - 1
  }

  /** False when there is nothing that way. */
  step(by) {
    if (!this.entries[this.at + by]) return false
    this.at += by
    return true
  }
}

/** The history a running page keeps by itself, and which entry of which tab each step of it was. */
class PageHistory {
  constructor() {
    this.steps = []
    this.at = -1
    this.document = 0
    /** The entry this page was asked to go to and has not reached yet. */
    this.expected = null
  }

  /**
   * How to get to an entry: a step in the page's own history, which brings back
   * its scroll position and state, or null when it has to be opened again. A
   * step into a page that was loaded separately would load it afresh.
   */
  stepTo(entry) {
    const index = this.steps.findIndex((step) => step?.entry === entry && step.document === this.document)
    return index < 0 ? null : index
  }

  /**
   * The page showing `tab` went somewhere. Returns how: 'add', 'replace' or
   * 'step'. `loaded` is a fresh load, not the router. Opening the address that
   * was also the next step looks like stepping there, unless it was another tab's.
   */
  moved({ path, index, length, loaded }, tab) {
    const { expected } = this
    const there = this.steps[index]
    const full = index === this.at && index === PAGE_ENTRIES - 1 && !loaded && there?.entry !== expected && there?.entry.path !== path
    if (index === this.at && !full) return 'replace'
    if (!full && there && (index < length - 1 || there.entry === expected || (!expected && there.entry.path === path && tab.entries.includes(there.entry)))) {
      this.at = index
      this.document = there.document
      return 'step'
    }
    if (full) this.steps.shift()
    if (loaded) this.document += 1
    this.steps.length = index
    this.at = index
    return 'add'
  }

  /** The page's present step is this entry. */
  hold(entry) {
    this.steps[this.at] = { entry, document: this.document }
  }

  get entry() { return this.steps[this.at]?.entry }
}

class Tabs {
  constructor() {
    this.all = []
    this.active = null
    this.closed = []
    this.nextId = 1
  }

  /** A tab in no list, for a page that no open tab is at. */
  static lone(path) { return new Tab(0, [entryAt(path)], 0) }

  /** Leaves out websites and private tabs, where they can't be shown. */
  withoutWeb() {
    this.keepOnly((tab) => !tab.hasOwnPage)
  }

  /** Leaves out private tabs, when what they held is gone. */
  withoutPrivate() {
    this.keepOnly((tab) => tab.private === null)
  }

  keepOnly(kept) {
    this.all = this.all.filter(kept)
    if (!this.all.includes(this.active)) this.active = this.all[0] ?? null
    if (!this.active) this.add('/')
  }

  find(id) { return this.all.find((tab) => tab.id === id) ?? null }

  get full() { return this.all.length >= MAX_TABS }

  /** Adds a tab after the active one, without going to it. Null when there are too many. `private` makes it a private tab. */
  add(path, { entries = [entryAt(path)], at = 0, private: privately = null } = {}) {
    if (this.full) return null
    const tab = new Tab(this.nextId++, entries, at, privately)
    this.all.splice(this.active ? this.all.indexOf(this.active) + 1 : this.all.length, 0, tab)
    this.active ??= tab
    return tab
  }

  /** The tab to go to once this one is closed: the one it came from or its neighbour, or null for the last tab. */
  neighbour(tab) {
    if (this.all.includes(tab.from)) return tab.from
    const index = this.all.indexOf(tab)
    return this.all[index + 1] ?? this.all[index - 1] ?? null
  }

  remove(tab) {
    this.all = this.all.filter((each) => each !== tab)
    // A private tab can't come back: what it held is gone.
    if (tab.private !== null) return
    this.closed.push({ entries: tab.entries, at: tab.at })
    if (this.closed.length > MAX_CLOSED) this.closed.shift()
  }

  /** Brings back the tab closed last, without going to it. */
  reopen() {
    if (this.full || !this.closed.length) return null
    const { entries, at } = this.closed.pop()
    return this.add(null, { entries, at })
  }

  /** The tab so many places along, round the ends. */
  along(steps) {
    const { length } = this.all
    return this.all[(((this.all.indexOf(this.active) + steps) % length) + length) % length]
  }

  /**
   * The page showing `tab` went somewhere. Returns true when the tab is now at
   * another place, which has to be brought on screen: the member changed tabs
   * again meanwhile, or a page's own Back button reached another tab's place,
   * and the tab has stepped back in its own history instead.
   */
  static pageMoved(tab, history, move) {
    const { expected } = history
    const what = history.moved(move, tab)
    history.expected = null
    if (expected) {
      expected.path = move.path
      history.hold(expected)
      return expected !== tab.entry
    }
    if (what === 'step') {
      const index = tab.entries.indexOf(history.entry)
      if (index >= 0) tab.at = index
      else if (tab.step(-1)) return true
    }
    if (what === 'add') tab.add(entryAt(move.path))
    tab.entry.path = move.path
    history.hold(tab.entry)
    return false
  }

  /** What to keep for the next start: only where each tab is, and no private tab. */
  save(keep) {
    const kept = this.all.filter((tab) => tab.private === null).map((tab) => ({ path: keep(tab.path), active: tab === this.active })).filter(({ path }) => path)
    return { paths: kept.map(({ path }) => path), active: Math.max(0, kept.findIndex(({ active }) => active)) }
  }
}

module.exports = { Tabs, PageHistory, PAGE_ENTRIES, MAX_TABS }
