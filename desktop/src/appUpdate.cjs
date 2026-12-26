'use strict'

const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { Updates } = require('./updates.cjs')

/** Where the app itself is published (.github/workflows/desktop.yml). */
const DOWNLOADS = 'https://github.com/bobdub/swarm-space/releases/download/swarm-browser'
const SIGNED_LIST = 'swarm-browser-desktop.json'
/** An installer that failed this often is left alone until there is a newer version. */
const MAX_TRIES = 2

/**
 * How this copy of the app was installed, which decides what replaces it:
 * `file` is its download, and `target` the one file it runs from, if it is one.
 * Null for a copy that is not updated, such as one run from the source.
 */
function installedAs({ platform = process.platform, env = process.env, execPath = process.execPath, packaged }) {
  if (!packaged) return null
  if (platform === 'win32') {
    const target = env.PORTABLE_EXECUTABLE_FILE
    return target ? { file: 'Swarm-Browser-Portable.exe', target } : { file: 'Swarm-Browser-Setup.exe' }
  }
  if (platform !== 'linux') return null
  if (env.APPIMAGE) return { file: 'Swarm-Browser.AppImage', target: env.APPIMAGE }
  return execPath.startsWith('/opt/') ? { file: 'Swarm-Browser.deb', asks: true } : null
}

/** Versions are three numbers. */
function isNewer(version, than) {
  const [a, b] = [version, than].map((each) => each.split('.').map(Number))
  const at = a.findIndex((part, i) => part !== b[i])
  return at !== -1 && a[at] > b[at]
}

/** The version and one file's hash from the text of a signed list. Throws when it is a list of something else. */
function readList(text, file) {
  const { app, version, files } = JSON.parse(text)
  const hash = files?.[file]
  if (app !== 'desktop' || !/^\d+\.\d+\.\d+$/.test(version) || !/^[0-9a-f]{64}$/.test(hash)) throw new Error('Not a list of this app')
  return { version, hash }
}

async function hashOf(file) {
  const hash = createHash('sha256')
  await pipeline(fs.createReadStream(file), hash)
  return hash.digest('hex')
}

/**
 * Runs the Windows installer without its windows. It waits for the app to end, keeps
 * the folder and shortcuts, and opens the app again if asked. Not from the app's own
 * folder, which it could not replace then.
 */
function runInstaller(file, { open }) {
  return spawn(file, ['/S', '--updated', ...(open ? ['--force-run'] : [])], { cwd: os.tmpdir(), detached: true, stdio: 'ignore' })
}

/** Puts a new file in the place of the one the app runs from. Windows lets a running program be renamed, not replaced. */
async function replace(file, target) {
  const fresh = `${target}.new`
  const old = `${target}.old`
  try {
    await fs.promises.copyFile(file, fresh)
    await fs.promises.chmod(fresh, 0o755)
    if (process.platform === 'win32') {
      await fs.promises.rm(old, { force: true })
      await fs.promises.rename(target, old)
    }
    await fs.promises.rename(fresh, target)
  } catch (error) {
    if (!fs.existsSync(target) && fs.existsSync(old)) await fs.promises.rename(old, target)
    await fs.promises.rm(fresh, { force: true })
    throw error
  }
}

/** Installs a .deb. The system asks for the password. Resolves to whether it was installed. */
function installDeb(file) {
  return new Promise((resolve) => {
    spawn('pkexec', ['apt-get', 'install', '-y', file], { stdio: 'ignore' })
      .on('error', () => resolve(false))
      .on('close', (code) => resolve(code === 0))
  })
}

/**
 * Keeps the app itself up to date; the site inside it has its own way (connection.cjs).
 * A new version is fetched while the app is in use, and used from the next start on:
 * a single file is replaced at once, the Windows installer runs when the app is closed,
 * or first thing at the next start if the computer was simply switched off.
 */
class AppUpdate {
  constructor({ dir, version, how, fetch, updates = new Updates(fetch, { address: DOWNLOADS }), run = runInstaller }) {
    this.dir = dir
    this.version = version
    this.how = how
    this.updates = updates
    this.run = run
    /** The version that waits to be used, once there is one. */
    this.ready = null
    /** The installer failed before, so the person has to do it by hand. */
    this.failed = false
    this.onChange = () => {}
    this.looking = null
    this.reopen = false
    this.started = false
  }

  path(name) {
    return path.join(this.dir, name)
  }

  /** The text of a signed list if it names something newer than this app. */
  newer(raw) {
    const list = readList(this.updates.open(raw), this.how.file)
    return isNewer(list.version, this.version) ? list : null
  }

  tries(version) {
    try {
      const saved = JSON.parse(fs.readFileSync(this.path('tries.json'), 'utf8'))
      return saved.version === version ? saved.count : 0
    } catch {
      return 0
    }
  }

  /** What an earlier run fetched and nobody installed yet, checked again. Clears away what is of no more use. */
  async waiting() {
    if (!this.how) return null
    if (this.how.target) await fs.promises.rm(`${this.how.target}.old`, { force: true }).catch(() => {})
    try {
      const list = this.newer(await fs.promises.readFile(this.path(SIGNED_LIST)))
      if (list && await hashOf(this.path(this.how.file)) === list.hash) return list
    } catch { /* nothing, or nothing whole */ }
    await fs.promises.rm(this.path(SIGNED_LIST), { force: true }).catch(() => {})
    await fs.promises.rm(this.path(this.how.file), { force: true }).catch(() => {})
    return null
  }

  /** Looks for a newer version and fetches it, in the background. Once one is ready it looks no further. */
  look() {
    if (!this.how || this.ready) return Promise.resolve()
    this.looking ??= this.fetchNewest()
      .catch((error) => console.warn('No new version was fetched:', error.message))
      .finally(() => { this.looking = null })
    return this.looking
  }

  async fetchNewest() {
    const raw = await this.updates.get(SIGNED_LIST)
    const list = this.newer(raw)
    if (!list) return
    const waiting = await this.waiting()
    if (waiting?.hash !== list.hash) {
      await fs.promises.mkdir(this.dir, { recursive: true })
      const part = this.path(`${this.how.file}.part`)
      try {
        const res = await this.updates.ask(this.how.file)
        await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(part))
        if (await hashOf(part) !== list.hash) throw new Error(`${this.how.file} is not the file in the list`)
        await fs.promises.rename(part, this.path(this.how.file))
      } finally {
        await fs.promises.rm(part, { force: true })
      }
    }
    await fs.promises.writeFile(this.path(SIGNED_LIST), raw)
    await this.take(list)
  }

  async take({ version }) {
    this.failed = this.tries(version) >= MAX_TRIES
    if (this.how.target && !this.failed) {
      try {
        await replace(this.path(this.how.file), this.how.target)
        await fs.promises.rm(this.path(this.how.file), { force: true })
      } catch (error) {
        console.warn('The new version could not take the place of this one:', error.message)
        this.failed = true
      }
    }
    this.ready = version
    this.onChange()
  }

  /** Whether the Windows installer has a version to install by itself. */
  get canInstall() {
    return !!this.ready && !this.failed && !this.started && !this.how.target && !this.how.asks
  }

  install({ open }) {
    this.started = true
    // Counted first: an installer that never comes back must not be run for ever.
    fs.writeFileSync(this.path('tries.json'), JSON.stringify({ version: this.ready, count: this.tries(this.ready) + 1 }))
    const installer = this.run(this.path(this.how.file), { open })
    installer.on('error', (error) => console.error('The installer did not start:', error.message))
    installer.unref()
  }

  /** At the start: installs what an earlier run left. True when the app should make way for it. */
  async finishWaiting() {
    const list = await this.waiting()
    if (!list || this.how.target || this.how.asks || this.tries(list.version) >= MAX_TRIES) return false
    this.ready = list.version
    try {
      this.install({ open: true })
      return true
    } catch (error) {
      console.error('The new version was not installed:', error.message)
      this.ready = null
      this.started = false
      return false
    }
  }

  /** The app is closing for good. */
  closing() {
    if (!this.canInstall) return
    try {
      this.install({ open: this.reopen })
    } catch (error) {
      console.error('The new version was not installed:', error.message)
    }
  }
}

let update = null

/** The one for this app, once `startAppUpdate` was called. */
const getAppUpdate = () => update

function startAppUpdate(app, fetch) {
  update = new AppUpdate({
    dir: path.join(app.getPath('userData'), 'update'),
    version: app.getVersion(),
    how: installedAs({ packaged: app.isPackaged }),
    fetch
  })
  app.on('will-quit', () => {
    update.closing()
    if (!update.reopen || update.started) return
    if (!update.how.target) return app.relaunch()
    // The file unpacks itself first, so this app has ended before the new one needs the account.
    app.releaseSingleInstanceLock()
    spawn(update.how.target, { cwd: os.tmpdir(), detached: true, stdio: 'ignore' })
      .on('error', (error) => console.error('The new version did not start:', error.message))
      .unref()
  })
  return update
}

/**
 * The person asked for the new version now. `ask` puts a question and resolves to yes or no,
 * `byHand` opens the page with the downloads.
 */
async function useNewVersion(app, { ask, byHand }) {
  const { ready, failed, how } = update ?? {}
  if (!ready || failed) return byHand()
  if (!await ask(ready)) return
  if (how.asks && !await installDeb(update.path(how.file))) return byHand()
  update.reopen = true
  app.quit()
}

/** Closing was called off, so a later close is an ordinary one again. */
function stayWithVersion() {
  if (update) update.reopen = false
}

module.exports = { AppUpdate, installedAs, isNewer, replace, runInstaller, startAppUpdate, getAppUpdate, useNewVersion, stayWithVersion }
