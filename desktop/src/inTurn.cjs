'use strict'

// A browser that was ended hard leaves its lock behind. The next start finds it dead, deletes it and makes its own. Two
// starts in the same moment, as the node and the browser of a SwarmOS are, can both find the dead one, and the slower one
// then deletes the fresh lock of the other. Each believes to be the only one, and two browsers write to one account.
//
// So on Linux one asks for the lock at a time. Who has the turn listens on a name the system keeps in memory (an abstract
// socket): only one can have it, and it goes with the process, however that ends. The others hang on to it until it closes.

const { createHash } = require('node:crypto')
const net = require('node:net')

/** Resolves to what ends the turn, or to null while another has it. */
function take(name) {
  return new Promise((resolve, reject) => {
    const waiting = new Set()
    const server = net.createServer((other) => {
      waiting.add(other)
      other.on('error', () => {}).on('close', () => waiting.delete(other))
    })
    server.on('error', (error) => (error.code === 'EADDRINUSE' ? resolve(null) : reject(error)))
    server.listen(name, () => resolve(() => {
      server.close()
      for (const other of waiting) other.destroy()
    }))
  })
}

/** Resolves once the one that has the turn is through, or gone. */
const through = (name) => new Promise((resolve) => {
  net.connect(name).on('error', () => {}).on('close', resolve).resume()
})

/** Does `ask` while nobody else does it for the same `folder`, and resolves to its answer. */
async function inTurn(folder, ask, platform = process.platform) {
  if (platform !== 'linux') return ask()
  const name = `\0swarm-browser-${createHash('sha256').update(`${process.getuid()} ${folder}`).digest('hex')}`
  let done
  try {
    while (!(done = await take(name))) await through(name)
  } catch (error) {
    // Without turns it is as it was before there were any, which is better than no browser.
    console.error('Could not wait for a turn:', error)
    return ask()
  }
  try {
    return ask()
  } finally {
    done()
  }
}

module.exports = { inTurn }
