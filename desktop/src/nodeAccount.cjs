'use strict'

// The set-up of SwarmOS makes one account for the computer and for SWARM. The password was typed there, and no page is told
// it: SWARM's page asks here which account waits, makes the key of the identity by itself, and gets the keys to close it
// with, made from the password and the page's own salts. What it stores is what a sign-up in the browser stores, so the
// password signs in everywhere as usual.
//
// SwarmOS leaves the name and the password in memory, in a file only this person reads (os/files/usr/lib/swarmos/node).
// It goes as soon as the account is there, and with the computer's power at the latest.

const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')

const NAME = /^[A-Za-z0-9_]{3,20}$/
const SALT = /^[A-Za-z0-9+/]{22}==$/
/** As in src/lib/crypto.ts and src/lib/backup/recoveryVault.ts. */
const ITERATIONS = [200_000, 250_000]
const derive = promisify(crypto.pbkdf2)

class NodeAccount {
  constructor({ run = process.env.XDG_RUNTIME_DIR, home = os.homedir() } = {}) {
    this.waiting = process.platform === 'linux' && run ? path.join(run, 'swarmos-node-account') : null
    /** Which SWARM account has the password of this SwarmOS. swarm-account goes by it. */
    this.made = path.join(home, '.config/swarmos-node-account')
  }

  /** { name, password }, or null when no account waits. */
  read() {
    try {
      const found = fs.lstatSync(this.waiting)
      if (!found.isFile() || found.uid !== process.getuid() || found.mode & 0o077 || found.size > 1024) return null
      const [name, password] = fs.readFileSync(this.waiting, 'utf8').split('\n')
      return NAME.test(name) && password?.trim().length >= 8 ? { name, password: password.trim() } : null
    } catch {
      return null
    }
  }

  offer({ isPrivate = false } = {}) {
    const account = isPrivate ? null : this.read()
    return account && { name: account.name }
  }

  /** What the page asks for or says. Gives back the answer, or null for anything that is not understood. */
  async take(body, { isPrivate = false } = {}) {
    const account = isPrivate ? null : this.read()
    if (!account || typeof body !== 'string' || body.length > 512) return null
    let said
    try { said = JSON.parse(body) } catch { return null }
    if (typeof said?.made === 'boolean') return this.end(account, said.made)
    if (typeof said?.salt !== 'string' || !SALT.test(said.salt) || !ITERATIONS.includes(said.iterations)) return null
    const key = await derive(account.password, Buffer.from(said.salt, 'base64'), said.iterations, 32, 'sha256')
    return { key: key.toString('base64') }
  }

  /** `made` is false where SWARM had an account already: that one stays, and keeps its own password. */
  end(account, made) {
    if (made) {
      fs.mkdirSync(path.dirname(this.made), { recursive: true })
      fs.writeFileSync(this.made, `${account.name}\n`)
    }
    fs.rmSync(this.waiting, { force: true })
    return {}
  }
}

module.exports = { NodeAccount }
