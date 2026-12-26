'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')
const { APP_ORIGIN, keepable, pageTitle, showAddress } = require('./address.cjs')

const MAX_HISTORY = 500
const MAX_BOOKMARKS = 500
const MAX_DOWNLOADS = 100

const file = (name) => path.join(app.getPath('userData'), `${name}.json`)

function read(name) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')) } catch { return null }
}

/** Written whole and then renamed, so a crash never leaves half a file. */
function write(name, value) {
  try {
    fs.writeFileSync(`${file(name)}.part`, JSON.stringify(value))
    fs.renameSync(`${file(name)}.part`, file(name))
  } catch { /* it still counts until the app ends */ }
}

/**
 * The member's bookmarks, history and downloads, kept on this computer and
 * never given to a page. Every window shares them.
 */
class Library {
  constructor() {
    const pages = (list) => (Array.isArray(list) ? list : []).filter((row) => typeof row?.path === 'string' && keepable(row.path) === row.path)
    this.bookmarks = pages(read('bookmarks')).map(({ path }) => ({ path }))
    this.history = pages(read('history')).map(({ path, at }) => ({ path, at: Number(at) || 0 }))
    const downloads = read('downloads')
    this.downloads = (Array.isArray(downloads) ? downloads : []).filter((row) => typeof row?.file === 'string')
      .map(({ file: saved, at }, index) => ({ id: index + 1, file: saved, at: Number(at) || 0, state: 'done', part: 1 }))
    this.nextId = this.downloads.length + 1
    this.items = new Map()
    this.onChange = () => {}
  }

  changed(name) {
    if (name === 'downloads') write(name, this.downloads.filter(({ state }) => state === 'done').map(({ file: saved, at }) => ({ file: saved, at })))
    else if (name) write(name, this[name])
    this.onChange()
  }

  /** One row a page, the last visit first. */
  visited(appPath) {
    const page = keepable(appPath)
    if (!page || this.history[0]?.path === page) return
    this.history = [{ path: page, at: Date.now() }, ...this.history.filter((row) => row.path !== page)].slice(0, MAX_HISTORY)
    this.changed('history')
  }

  isBookmarked(appPath) {
    const page = keepable(appPath)
    return this.bookmarks.some((row) => row.path === page)
  }

  /** Adds the page, or removes it when it is there. False when it can't be kept. */
  toggleBookmark(appPath) {
    const page = keepable(appPath)
    if (!page) return false
    if (this.isBookmarked(page)) this.bookmarks = this.bookmarks.filter((row) => row.path !== page)
    else this.bookmarks = [{ path: page }, ...this.bookmarks].slice(0, MAX_BOOKMARKS)
    this.changed('bookmarks')
    return true
  }

  forget(name, key) {
    if (name === 'downloads') this.downloads = this.downloads.filter(({ id, state }) => String(id) !== key || state === 'going')
    else this[name] = this[name].filter((row) => row.path !== key)
    this.changed(name)
  }

  /** Takes every row off the list. Files that were saved stay where they are. */
  clear(name) {
    this[name] = name === 'downloads' ? this.downloads.filter(({ state }) => state === 'going') : []
    this.changed(name)
  }

  /** Follows a file being saved. Where it goes is still asked by Electron's own dialog. */
  download(item) {
    const row = { id: this.nextId++, file: '', at: Date.now(), state: 'going', part: 0 }
    const follow = () => {
      // Nothing to show until the member has chosen where it goes.
      if (!item.getSavePath()) return
      if (!row.file) {
        row.file = item.getSavePath()
        this.items.set(row.id, item)
        this.downloads = [row, ...this.downloads].slice(0, MAX_DOWNLOADS)
      }
      row.part = item.getTotalBytes() ? item.getReceivedBytes() / item.getTotalBytes() : 0
      this.changed()
    }
    item.on('updated', follow)
    item.once('done', (_event, state) => {
      follow()
      this.items.delete(row.id)
      if (!row.file) return
      row.state = state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed'
      if (row.state === 'done') row.part = 1
      this.changed('downloads')
    })
  }

  cancel(id) {
    this.items.get(id)?.cancel()
  }

  fileOf(id) {
    return this.downloads.find((row) => row.id === id && row.state === 'done')?.file ?? null
  }

  /** What a panel shows. The toolbar gets names, never where on the computer a file is. */
  rows(name) {
    if (name === 'downloads') {
      return this.downloads.map(({ id, file: saved, at, state, part }) => ({ key: String(id), title: path.basename(saved), at, state, part }))
    }
    return this[name].map((row) => ({ key: row.path, title: pageTitle(row.path), address: showAddress(APP_ORIGIN + row.path), at: row.at ?? 0 }))
  }

  savedTabs() {
    const saved = read('tabs')
    const paths = (Array.isArray(saved?.paths) ? saved.paths : []).filter((each) => typeof each === 'string' && keepable(each) === each)
    return paths.length ? { paths, active: Math.min(Math.max(0, Number(saved.active) || 0), paths.length - 1) } : null
  }

  saveTabs(tabs) {
    const text = JSON.stringify(tabs)
    if (text === this.lastTabs) return
    this.lastTabs = text
    write('tabs', tabs)
  }
}

let library = null
/** Made on first use, once the data folder is settled. */
const getLibrary = () => (library ??= new Library())

module.exports = { getLibrary }
