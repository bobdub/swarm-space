'use strict'

const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { Updates } = require('./updates.cjs')
const { isNode, again } = require('./nodeMode.cjs')

/** Where the app itself is published (.github/workflows/desktop.yml). */
const DOWNLOADS = 'https://github.com/bobdub/swarm-space/releases/download/swarm-browser'
const SIGNED_LIST = 'swarm-browser-desktop.json'
/** There when the .deb is installed: the .rpm puts the app in the same place. */
const DEB_FILES = '/var/lib/dpkg/info/swarm-browser.list'
/** An installer that failed this often is left alone until there is a newer version. */
const MAX_TRIES = 2

/**
 * How this copy of the app was installed, which decides what replaces it:
 * `file` is its download, and `target` the one file it runs from, if it is one. `closed`
 * means that only a program outside can put the new version in place, once the app has ended,
 * `asks` is the command that installs it once the system asked for the password, and `byHand`
 * means that the person is only told. Null for a copy that is not updated, such as one run from the source.
 */
function installedAs({ platform = process.platform, arch = process.arch, env = process.env, execPath = process.execPath, packaged, isDeb = () => fs.existsSync(DEB_FILES) }) {
  if (!packaged) return null
  // The names without a processor are those of Intel and AMD.
  const arm = arch === 'arm64' ? '-arm64' : ''
  if (platform === 'win32') {
    const target = env.PORTABLE_EXECUTABLE_FILE
    return target ? { file: `Swarm-Browser-Portable${arm}.exe`, target, closed: true } : { file: `Swarm-Browser-Setup${arm}.exe`, closed: true }
  }
  // A Mac lets an app replace itself only when it is signed with a certificate from Apple.
  if (platform === 'darwin') return { file: `Swarm-Browser-${arch}.dmg`, byHand: true }
  if (platform !== 'linux') return null
  if (env.APPIMAGE) return { file: `Swarm-Browser${arm}.AppImage`, target: env.APPIMAGE }
  if (!execPath.startsWith('/opt/')) return null
  return isDeb() ? { file: `Swarm-Browser${arm}.deb`, asks: 'apt-get' } : { file: `Swarm-Browser${arm}.rpm`, asks: 'dnf' }
}

/** Versions are three numbers. */
function isNewer(version, than) {
  const [a, b] = [version, than].map((each) => each.split('.').map(Number))
  const at = a.findIndex((part, i) => part !== b[i])
  return at !== -1 && a[at] > b[at]
}

/**
 * The version and one file's hash from the text of a signed list. Null when the list is ours and has no such file:
 * a version is published without a file whose build did not pass (desktop.yml), and is then not for this computer.
 * Throws when it is a list of something else.
 */
function readList(text, file) {
  const { app, version, files } = JSON.parse(text)
  if (app !== 'desktop' || !/^\d+\.\d+\.\d+$/.test(version) || !files || typeof files !== 'object') throw new Error('Not a list of this app')
  if (!Object.hasOwn(files, file)) return null
  if (!/^[0-9a-f]{64}$/.test(files[file])) throw new Error('Not a list of this app')
  return { version, hash: files[file] }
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

/**
 * The portable Windows app can't be moved or replaced while it is open, so this is done from
 * outside once it has ended: the new file goes beside it first, and then takes its place.
 */
const TAKE_ITS_PLACE = `
  $own = $env:SWARM_OWN
  try {
    Copy-Item -LiteralPath $env:SWARM_NEW -Destination "$own.new" -Force -ErrorAction Stop
    for ($i = 0; $i -lt 120; $i++) {
      try {
        Remove-Item -LiteralPath $own -Force -ErrorAction Stop
        Move-Item -LiteralPath "$own.new" -Destination $own -ErrorAction Stop
        break
      } catch { Start-Sleep 1 }
    }
  } catch {}
  if (Test-Path -LiteralPath $own) { Remove-Item -LiteralPath "$own.new" -Force -ErrorAction SilentlyContinue }
  if ($env:SWARM_OPEN) { Start-Process -FilePath $own }`

function replaceLater(file, { open, target }) {
  const system = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  // PowerShell ends at once, without an error, when it is itself started detached. Through cmd it runs.
  return spawn(path.join(system, 'cmd.exe'), [
    '/d', '/c', path.join(system, 'WindowsPowerShell\\v1.0\\powershell.exe'),
    '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(TAKE_ITS_PLACE, 'utf16le').toString('base64')
  ], {
    cwd: os.tmpdir(),
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, SWARM_NEW: file, SWARM_OWN: target, SWARM_OPEN: open ? '1' : '' }
  })
}

/** Puts a new file in the place of the AppImage the app runs from, which goes on with the old one until it ends. */
async function replace(file, target) {
  const fresh = `${target}.new`
  try {
    await fs.promises.copyFile(file, fresh)
    await fs.promises.chmod(fresh, 0o755)
    await fs.promises.rename(fresh, target)
  } catch (error) {
    await fs.promises.rm(fresh, { force: true }).catch(() => {})
    throw error
  }
}

/** What pkexec ends with when the person closed the question for the password. */
const CANCELLED = 126

/** Installs a .deb or .rpm. The system asks for the password. Resolves to 0 once it is installed, or to what went wrong. */
function installPackage(command, file) {
  return new Promise((resolve) => {
    spawn('pkexec', [command, 'install', '-y', file], { stdio: 'ignore' })
      .on('error', () => resolve(-1))
      .on('close', (code) => resolve(code ?? -1))
  })
}

/**
 * Keeps the app itself up to date; the site inside it has its own way (connection.cjs).
 * A new version is fetched while the app is in use, and used from the next start on:
 * an AppImage is replaced at once, and on Windows it is installed when the app is closed,
 * or first thing at the next start if the computer was simply switched off.
 */
class AppUpdate {
  constructor({ dir, version, how, fetch, updates = new Updates(fetch, { address: DOWNLOADS }), run = how?.target ? replaceLater : runInstaller }) {
    this.dir = dir
    this.version = version
    this.how = how
    this.updates = updates
    this.run = run
    /** The version that waits to be used, once there is one. */
    this.ready = null
    /** The installer failed before, or this system has none, so the person has to do it by hand. */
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
    return list && isNewer(list.version, this.version) ? list : null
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
    try {
      const list = this.newer(await fs.promises.readFile(this.path(SIGNED_LIST)))
      if (list && await hashOf(this.path(this.how.file)) === list.hash) return list
    } catch { /* nothing, or nothing whole */ }
    await fs.promises.rm(this.path(SIGNED_LIST), { force: true }).catch(() => {})
    await fs.promises.rm(this.path(this.how.file), { force: true }).catch(() => {})
    return null
  }

  /**
   * Looks for a newer version and fetches it, in the background. Once one is ready it looks no further.
   * Resolves to 'ready', 'newest' when this is the newest already, or 'failed'.
   */
  look() {
    if (this.ready) return Promise.resolve('ready')
    if (!this.how) return Promise.resolve('failed')
    this.looking ??= this.fetchNewest()
      .then(() => (this.ready ? 'ready' : 'newest'))
      .catch((error) => {
        console.warn('No new version was fetched:', error.message)
        return 'failed'
      })
      .finally(() => { this.looking = null })
    return this.looking
  }

  async fetchNewest() {
    const raw = await this.updates.get(SIGNED_LIST)
    const list = this.newer(raw)
    if (!list) return
    if (this.how.byHand) {
      this.failed = true
      this.ready = list.version
      return this.onChange()
    }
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
    if (!this.how.closed && !this.how.asks && !this.failed) {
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

  /** Whether there is a version to install once the app has ended. */
  get canInstall() {
    return !!this.ready && !this.failed && !this.started && !!this.how.closed
  }

  install({ open }) {
    this.started = true
    // Counted first: an installer that never comes back must not be run for ever.
    fs.writeFileSync(this.path('tries.json'), JSON.stringify({ version: this.ready, count: this.tries(this.ready) + 1 }))
    const installer = this.run(this.path(this.how.file), { open, target: this.how.target })
    installer.on('error', (error) => console.error('The installer did not start:', error.message))
    installer.unref()
  }

  /** At the start: installs what an earlier run left. True when the app should make way for it. */
  async finishWaiting() {
    const list = await this.waiting()
    if (!list || !this.how.closed || this.tries(list.version) >= MAX_TRIES) return false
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
    if (!update.how.target) return app.relaunch(isNode() ? { args: again() } : {})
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
 * `byHand` opens the page with the downloads, and `refused` tells how to install the file that is here
 * already, when the system would not ask for the password.
 */
async function useNewVersion(app, { ask, byHand, refused }) {
  const { ready, failed, how } = update ?? {}
  if (!ready || failed) return byHand()
  if (!await ask(ready)) return
  if (how.asks) {
    const file = update.path(how.file)
    const code = await installPackage(how.asks, file)
    if (code === CANCELLED) return
    if (code !== 0) return refused(`sudo ${how.asks === 'dnf' ? 'dnf' : 'apt'} install '${file.replaceAll("'", "'\\''")}'`)
  }
  update.reopen = true
  app.quit()
}

/** Closing was called off, so a later close is an ordinary one again. */
function stayWithVersion() {
  if (update) update.reopen = false
}

module.exports = { AppUpdate, installedAs, isNewer, replaceLater, runInstaller, startAppUpdate, getAppUpdate, useNewVersion, stayWithVersion }
