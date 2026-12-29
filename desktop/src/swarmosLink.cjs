'use strict'

// SWARM's page says who signed in, and SwarmOS offers to open the computer with that account too (os/files/usr/lib/swarmos/
// swarm-account). This only passes it on, to that one program on this computer. The password goes through a pipe, as what
// a program is started with can be read by every other. SwarmOS asks the person before it links anything.

const fs = require('node:fs')
const { spawn } = require('node:child_process')

const PROGRAM = '/usr/lib/swarmos/swarm-account'
/** The saved space is open. Without one there is nothing to link to. */
const SAVED = '/run/swarmos-part'

const NAME = /^[A-Za-z0-9_]{3,20}$/
const isPassword = (said) => typeof said === 'string' && said.length <= 512 && !/[\r\n\0]/.test(said)

/** What the page said, as { name, password, before }, or null if it is anything else. */
function read(body) {
  try {
    if (typeof body !== 'string' || body.length > 4096) return null
    const { name, password = '', before = '' } = JSON.parse(body)
    return typeof name === 'string' && NAME.test(name) && isPassword(password) && isPassword(before) ? { name, password, before } : null
  } catch {
    return null
  }
}

/** Whether this is a SwarmOS that knows how, and has its saved space open. */
const available = ({ program = PROGRAM, saved = SAVED } = {}) =>
  process.platform === 'linux' && fs.existsSync(program) && fs.existsSync(saved)

/** Passes it on. Gives back whether it was something to pass on. */
function tell(body, { program = PROGRAM } = {}) {
  const said = read(body)
  if (!said) return false
  const child = spawn(program, ['from-browser', said.name], { stdio: ['pipe', 'ignore', 'ignore'], detached: true })
  child.on('error', (error) => console.warn('SwarmOS was not told who signed in:', error.message))
  child.stdin.on('error', () => {})
  child.stdin.end(`${said.password}\n${said.before}\n`)
  child.unref()
  return true
}

module.exports = { available, tell, read }
