'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')
const { isNode } = require('./nodeMode.cjs')

const file = () => path.join(app.getPath('userData'), 'sharing.json')

/** Megabytes a second and gigabytes a month while no window is open, until the person picks others. 0 is no limit. */
const AT_FIRST = { speed: 1, data: 50 }
const MOST = 100_000

let choice = null
let quitting = false
let onChange = () => {}
let onChosen = () => {}
let hasEngine = () => false

const isAmount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MOST

function sharing() {
  if (!choice) {
    let kept = null
    try { kept = JSON.parse(fs.readFileSync(file(), 'utf8')) } catch { /* nothing was chosen yet */ }
    choice = {
      keep: kept?.keep === true,
      speed: isAmount(kept?.speed) ? kept.speed : AT_FIRST.speed,
      data: isAmount(kept?.data) ? kept.data : AT_FIRST.data
    }
  }
  return choice
}

/**
 * Whether files and sites are shared while no window is open. Off until chosen. Closing the last window then leaves
 * SWARM running. SwarmOS's node runs in any case, and without this it gives no files away (src/lib/p2p/backgroundSharing.ts).
 */
const keepsSharing = () => sharing().keep

function change(next) {
  choice = { ...sharing(), ...next }
  try { fs.writeFileSync(file(), JSON.stringify(choice)) } catch { /* it still counts until the app ends */ }
  onChange()
}

/** Chosen in the menu or at the Publishing Desk. */
function setKeepsSharing(keep) {
  change({ keep: keep === true })
  onChosen({ on: keep === true })
}

/**
 * Where SwarmOS is on SWARM by itself (osNode.cjs) the choice is its own, and this app's is a copy of it. `has` says whether it is so, and
 * `chosen` passes on what was chosen here. This app then has no reason to go on without a window.
 */
function followEngine({ has, chosen }) {
  hasEngine = has
  onChosen = chosen
}

/** `listener` passes the choice on to the page and the menu. */
function whenSharingChanges(listener) { onChange = listener }

/** What the page is told. `out` is whether no window is open. */
const sharingNow = (out) => ({ on: sharing().keep, speed: sharing().speed, data: sharing().data, out, node: isNode() })

/** `swarm://local/sharing`: the choice for SWARM's Settings. `isOut` says whether no window is open. A private tab gets nothing. */
class SharingService {
  constructor(isOut) { this.isOut = isOut }

  offer({ isPrivate = false } = {}) {
    return isPrivate ? null : sharingNow(this.isOut())
  }

  /** SwarmOS says what is chosen. The menu and the pages show that. */
  follow({ on, speed, data }) {
    if (typeof on !== 'boolean' || !isAmount(speed) || !isAmount(data)) return
    const now = sharing()
    if (now.keep !== on || now.speed !== speed || now.data !== data) change({ keep: on, speed, data })
  }

  take(body, { isPrivate = false } = {}) {
    if (isPrivate || typeof body !== 'string' || body.length > 256) return null
    let said
    try { said = JSON.parse(body) } catch { return null }
    const { on, speed, data } = said ?? {}
    if ((on !== undefined && typeof on !== 'boolean') || [speed, data].some((each) => each !== undefined && !isAmount(each))) return null
    change({ ...(on !== undefined && { keep: on }), ...(speed !== undefined && { speed }), ...(data !== undefined && { data }) })
    return this.offer()
  }
}

/** True when a window being closed should be hidden instead. */
const staysOpen = () => (keepsSharing() || isNode()) && !quitting && !hasEngine()

/** Quitting was called off: a page asked to stay. */
function stayedOpen() {
  quitting = false
}

app.on('before-quit', () => { quitting = true })

module.exports = { keepsSharing, setKeepsSharing, followEngine, whenSharingChanges, sharingNow, SharingService, staysOpen, stayedOpen }
