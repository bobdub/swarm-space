'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')
const { isNode } = require('./nodeMode.cjs')

const file = () => path.join(app.getPath('userData'), 'sharing.json')

let on = null
let quitting = false

/** Whether closing the last window leaves SWARM running, so pinned sites stay available. Off until chosen. */
function keepsSharing() {
  if (on === null) {
    try { on = JSON.parse(fs.readFileSync(file(), 'utf8')).keep === true } catch { on = false }
  }
  return on
}

function setKeepsSharing(keep) {
  on = keep === true
  try { fs.writeFileSync(file(), JSON.stringify({ keep: on })) } catch { /* it still counts until the app ends */ }
}

/** True when a window being closed should be hidden instead. */
const staysOpen = () => (keepsSharing() || isNode()) && !quitting

/** Quitting was called off: a page asked to stay. */
function stayedOpen() {
  quitting = false
}

app.on('before-quit', () => { quitting = true })

module.exports = { keepsSharing, setKeepsSharing, staysOpen, stayedOpen }
