'use strict'

// The Update Manager of SwarmOS puts a new version in the place of the one that runs. An app that is closed in the evening
// is the new one in the morning, but the node goes on when its window is closed, and would stay the old one for good. So
// it starts anew by itself, as soon as no window is open.

const fs = require('node:fs')

const LOOK_MS = 30_000

/** Which file is at this place: a new version is another one. Null while there is none. */
function fileAt(place) {
  try { return fs.statSync(place, { bigint: true }).ino } catch { return null }
}

/**
 * Gives a function that says whether the program was replaced, and the new one has been there since the last time it was
 * asked: its other files are put in place in the same moments.
 */
function replacedSince(place = process.execPath) {
  const own = fileAt(place)
  let before = own
  return () => {
    const now = fileAt(place)
    const settled = now !== null && now !== own && now === before
    before = now
    return settled
  }
}

/** Calls `startAnew` once, when the program was replaced and `isFree` says that nobody is using it. */
function whenReplaced({ isFree, startAnew, replaced = replacedSince(), everyMs = LOOK_MS }) {
  const timer = setInterval(() => {
    if (!replaced() || !isFree()) return
    clearInterval(timer)
    startAnew()
  }, everyMs)
  return timer.unref()
}

module.exports = { replacedSince, whenReplaced }
