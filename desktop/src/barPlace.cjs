'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')

const file = () => path.join(app.getPath('userData'), 'bar.json')

let bottom = null
let onChange = () => {}

/** Whether the bar is under the page instead of above it, in every window. */
function barAtBottom() {
  if (bottom === null) {
    try { bottom = JSON.parse(fs.readFileSync(file(), 'utf8')).bottom === true } catch { bottom = false }
  }
  return bottom
}

function setBarAtBottom(atBottom) {
  bottom = atBottom === true
  try { fs.writeFileSync(file(), JSON.stringify({ bottom })) } catch { /* it still counts until the app ends */ }
  onChange()
}

/** `listener` moves the bar of the windows that are open. */
function whenBarMoves(listener) {
  onChange = listener
}

module.exports = { barAtBottom, setBarAtBottom, whenBarMoves }
