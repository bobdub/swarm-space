'use strict'

const fs = require('node:fs')
const path = require('node:path')

/** The site everyone can reach. Its name was the app's own address before version 1.11. */
const HOSTED = 'https://swarm-space.lovable.app'

/**
 * The app's own address. It is no domain: names ending in "localhost" mean "this
 * device", so nobody can own one. Only the app itself answers it (connection.cjs).
 */
const OWN = 'https://swarm.localhost'

let settled = OWN

/** Where this run of the app keeps the account. address.cjs reads it once, so settle it before loading that. */
const current = () => settled
const settle = (origin) => { settled = origin }
const other = () => (settled === OWN ? HOSTED : OWN)

/**
 * What is known about the move, in `dir`:
 * own: true once the account is at OWN, false when the member went back to HOSTED.
 * copied: the other address holds a copy too.
 * failed: { at, version } of a move that didn't work.
 */
function readMove(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'address.json'), 'utf8')) ?? {}
  } catch {
    return {}
  }
}

/** Whole or not at all, also when the power fails. */
function writeMove(dir, move) {
  const file = path.join(dir, 'address.json')
  const fresh = fs.openSync(`${file}.new`, 'w')
  try {
    fs.writeSync(fresh, JSON.stringify(move))
    fs.fsyncSync(fresh)
  } finally {
    fs.closeSync(fresh)
  }
  fs.renameSync(`${file}.new`, file)
}

module.exports = { HOSTED, OWN, current, settle, other, readMove, writeMove }
