'use strict'

const { spawn } = require('node:child_process')
const electron = require('electron')

/** Runs a main script in the real Electron and returns what it reported on its RESULT line. */
function runElectron(main, ...extra) {
  // Test machines often block Chromium's sandbox and have no screen.
  const args = [main, ...extra,
    ...(process.platform === 'linux' ? ['--no-sandbox', '--ozone-platform=headless', '--disable-gpu'] : [])]
  return new Promise((resolve, reject) => {
    const child = spawn(electron, args, { timeout: 60_000 })
    let out = ''
    child.stdout.on('data', (data) => { out += data })
    child.stderr.on('data', (data) => { out += data })
    child.on('error', reject)
    child.on('close', (code) => {
      const line = /^RESULT (.*)$/m.exec(out)
      if (code === 0 && line) resolve(JSON.parse(line[1]))
      else reject(new Error(`Electron exited with ${code}:\n${out}`))
    })
  })
}

module.exports = { runElectron }
