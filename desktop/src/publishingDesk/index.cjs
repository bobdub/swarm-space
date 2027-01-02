'use strict'

// The Publishing Desk: a window of Swarm Browser's own, where a person says which video goes to which app and when.
//
// It is not a page of SWARM, so nothing in SWARM, in a member's site or on a website can read it. The window itself
// never gets a key back, has no network, and is left out of screen recordings and shared screens. Everything that
// leaves the computer leaves from apps.cjs.

const path = require('node:path')
const { BrowserWindow, Notification, app, clipboard, dialog, powerMonitor, safeStorage, session, shell } = require('electron')
const { APP_ORIGIN } = require('../address.cjs')
const { keepsSharing, setKeepsSharing } = require('../keepSharing.cjs')
const { Vault, SHORTEST_PASSPHRASE } = require('./vault.cjs')
const { Sender } = require('./sender.cjs')
const { mintMe, swarmSpace, youTube, BY_HAND } = require('./apps.cjs')
const plan = require('./plan.cjs')

const LOOK_EVERY_MS = 20_000
/** SWARM's page opens the Desk by asking for this address (src/components/apps/PublishingDeskDialog.tsx). */
const DESK_ADDRESS = `${APP_ORIGIN}/?open=publishing-desk`

const TOLD = {
  yours: (name) => `It is time to post on ${name}. The words are ready in the Publishing Desk.`,
  missed: (name) => `A post for ${name} was missed. Choose a new time in the Publishing Desk.`,
  failed: (name) => `A post for ${name} did not go out. The Publishing Desk says why.`,
  unclear: (name) => `Please check whether a post for ${name} went out.`
}

/** Windows locks to the person's account there. Elsewhere this can ask for passwords or fail after an update, so the passphrase stands alone. */
const windowsLock = () => (process.platform === 'win32' && safeStorage.isEncryptionAvailable()
  ? { lock: (bytes) => safeStorage.encryptString(bytes.toString('base64')), unlock: (bytes) => Buffer.from(safeStorage.decryptString(bytes), 'base64') }
  : null)

/** The one that was started, for the menus. */
let running = null
const showDesk = () => running?.show()

class PublishingDesk {
  /** `page` gives SWARM's running page, or null. `fetch` and `file` are the app's own unless a test gives others. */
  constructor({ page, file = path.join(app.getPath('userData'), 'publishing-desk.vault'), system = windowsLock(), fetch = null }) {
    // In memory and apart from every tab: no cookies go along, and none stay.
    const ask = fetch ?? ((url, options) => session.fromPartition('publishing-desk-out').fetch(url, options))
    this.window = null
    this.vault = new Vault(file, { system })
    this.mintme = mintMe({ fetch: ask, key: () => this.vault.keys?.mintme ?? null })
    this.swarm = swarmSpace({ page })
    this.video = youTube({ fetch: ask })
    this.sender = new Sender({
      vault: this.vault,
      apps: { mintme: this.mintme, swarm: this.swarm },
      video: this.video,
      tell: (what, name) => this.tell(what, name),
      changed: () => this.changed()
    })
  }

  start() {
    running = this
    this.timer = setInterval(() => void this.sender.tick(), LOOK_EVERY_MS)
    powerMonitor.on('resume', () => void this.sender.tick())
    // Posts wait until the passphrase is given, so ask for it as soon as the app is there.
    if (this.vault.waiting) this.show()
  }

  /** For localServices.cjs: tells SWARM's page that this app has the Desk, and nothing about what is in it. */
  offer({ isPrivate }) {
    return isPrivate ? null : { open: DESK_ADDRESS }
  }

  /** Never names the video: the person may be live, with their screen in view. */
  tell(what, name) {
    if (!Notification.isSupported()) return
    const note = new Notification({ title: 'Publishing Desk', body: TOLD[what](plan.APPS[name].name) })
    note.on('click', () => this.show())
    note.show()
  }

  changed() {
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send('desk:changed')
  }

  /** Somebody works in it, or posts wait that it could not send after a restart, until the passphrase is given again. */
  get inUse() {
    return this.window !== null || (this.vault.isOpen && this.vault.waiting)
  }

  close() {
    if (this.window && !this.window.isDestroyed()) this.window.close()
  }

  show() {
    if (this.window) {
      if (this.window.isMinimized()) this.window.restore()
      return this.window.focus()
    }
    const apart = session.fromPartition('publishing-desk')
    // The window only ever needs its own three files.
    apart.webRequest.onBeforeRequest(({ url }, answer) => answer({ cancel: !url.startsWith('file:') }))
    apart.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
    const window = this.window = new BrowserWindow({
      show: false,
      width: 860,
      height: 780,
      minWidth: 400,
      minHeight: 480,
      autoHideMenuBar: true,
      title: 'Publishing Desk',
      icon: path.join(__dirname, '../icon.png'),
      backgroundColor: '#14161c',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        partition: 'publishing-desk',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
        spellcheck: false
      }
    })
    // Black in OBS, in a shared screen and in screenshots, on Windows and Mac. Linux has no such thing.
    window.setContentProtection(true)
    window.removeMenu()
    const contents = window.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())
    // contents.ipc only hears this window, unlike the shared ipcMain.
    const does = this.actions()
    contents.ipc.handle('desk', async (_event, name, value) => {
      try {
        if (!Object.hasOwn(does, name)) throw new Error('Unknown')
        return { given: (await does[name](value)) ?? null, view: this.view() }
      } catch (error) {
        return { wrong: error.message, view: this.view() }
      }
    })
    window.once('ready-to-show', () => window.show())
    window.once('closed', () => { this.window = null })
    window.loadFile(path.join(__dirname, 'desk.html')).catch(() => { if (!window.isDestroyed()) window.destroy() })
  }

  /** Everything the window is told. A key is only ever "there" or not. */
  view() {
    const { vault } = this
    const apps = Object.entries(plan.APPS).map(([id, { name, sends, longest }]) => ({ id, name, sends, longest }))
    const still = { apps, words: plan.DEFAULT_WORDS, shortest: SHORTEST_PASSPHRASE, keepsOpen: keepsSharing(), hides: process.platform !== 'linux' }
    if (!vault.isOpen) return { ...still, state: vault.exists ? 'locked' : 'new' }
    return {
      ...still,
      state: 'open',
      paused: vault.posts.paused,
      keysLost: vault.keysLost,
      mintme: vault.keys.mintme ? { token: vault.keys.mintme.token } : null,
      cards: vault.posts.cards
    }
  }

  async ask(message, detail, yes) {
    const { response } = await dialog.showMessageBox(this.window, { type: 'warning', message, detail, buttons: [yes, 'Cancel'], defaultId: 1, cancelId: 1 })
    return response === 0
  }

  /** The share with this id, which must be in one of `states`. */
  shareIn(id, ...states) {
    const found = this.sender.current(String(id))
    if (!found) throw new Error('That is no longer on the list.')
    if (!states.includes(found.share.status)) throw new Error('That has just changed. Look at it again.')
    return found
  }

  /** All that the window can ask for. Each reads what it is given as if a stranger had sent it. */
  actions() {
    const { vault, sender } = this
    const now = () => Date.now()
    return {
      view: () => null,
      create: async (passphrase) => { await vault.create(String(passphrase ?? '')); void sender.tick() },
      open: async (passphrase) => {
        if (!await vault.open(String(passphrase ?? ''))) throw new Error('That is not the passphrase.')
        void sender.tick()
      },
      lock: async () => { await sender.stop(); vault.lock() },
      startOver: async () => {
        if (!await this.ask('Throw away everything in the Publishing Desk?', 'Every planned post and every key kept here is deleted. What has gone out already stays where it is.', 'Throw away')) return
        await sender.stop()
        vault.forget()
      },
      who: () => this.swarm.who(),
      titles: async (links) => {
        const [first] = plan.readLines(links)
        const video = await this.video(first.videoId).catch(() => null)
        return { title: first.title || video?.title || '', channel: video?.channel ?? null, out: !!video }
      },
      schedule: async (asked) => {
        const wantsSwarm = Array.isArray(asked?.shares) && asked.shares.some((share) => share?.app === 'swarm')
        const account = wantsSwarm ? await this.swarm.who() : null
        const cards = plan.makeCards(asked, { now: now(), account, token: vault.keys?.mintme?.token ?? null })
        if (cards[0].shares.some((share) => share.app === 'mintme') && !vault.keys?.mintme) throw new Error('Add your MintMe key first.')
        if (asked.again !== true) {
          const twice = plan.already(vault.posts.cards, cards)
          if (twice.length) return { twice }
        }
        vault.change((posts) => {
          if (posts.cards.length + cards.length > plan.MOST_CARDS) throw new Error('The list is full. Remove some old posts first.')
          posts.cards.push(...cards)
        })
        return { added: cards.length }
      },
      /** A new time or new words, for what has not gone out. Pressing this is also the yes to send something that failed. */
      move: ({ id, day, time, words } = {}) => {
        const { card, share } = this.shareIn(id, 'waiting', 'failed', 'missed', 'unclear', 'yours')
        const when = plan.readWhen({ day, time }, now())
        sender.mark(share.id, { ...when, words: plan.readWords(words, share.app, card), status: 'waiting', tries: 0, next: null, note: null })
      },
      sendNow: (id) => {
        const { share } = this.shareIn(id, 'waiting', 'failed', 'missed', 'unclear')
        const at = new Date(now())
        sender.mark(share.id, { day: plan.dayOf(now()), time: `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`, status: 'waiting', tries: 0, next: null, note: null })
        void sender.tick()
      },
      wentOut: (id) => {
        const { share } = this.shareIn(id, 'unclear', 'yours', 'missed')
        sender.mark(share.id, { status: 'sent', sentAt: now(), note: null, next: null })
      },
      rename: ({ id, title } = {}) => {
        const said = String(title ?? '').trim().slice(0, plan.LONGEST_TITLE)
        vault.change((posts) => {
          const card = posts.cards.find((each) => each.id === id)
          if (!card) throw new Error('That is no longer on the list.')
          if (card.shares.some(({ status }) => status === 'sending')) throw new Error('It is being sent just now.')
          card.title = said
        })
      },
      remove: (id) => {
        vault.change((posts) => {
          for (const card of posts.cards) {
            if (card.shares.some((share) => share.id === id && share.status === 'sending')) throw new Error('It is being sent just now.')
            card.shares = card.shares.filter((share) => share.id !== id)
          }
          posts.cards = posts.cards.filter(({ shares }) => shares.length)
        })
      },
      pause: (on) => { vault.change((posts) => { posts.paused = on === true }) },
      copy: (id) => {
        clipboard.writeText(this.shareIn(id, 'yours').share.text)
      },
      openApp: async (id) => {
        const { card, share } = this.shareIn(id, 'yours')
        clipboard.writeText(share.text)
        await shell.openExternal(BY_HAND[share.app]({ text: share.text, videoId: card.videoId }))
      },
      openPost: async (id) => {
        const { share } = this.shareIn(id, 'sent')
        if (share.app === 'mintme' && share.url?.startsWith('https://www.mintme.com/')) await shell.openExternal(share.url)
        else if (share.app === 'swarm' && share.url) this.openInSwarm?.(share.url)
      },
      setMintMe: async ({ id, secret, token } = {}) => {
        const keys = { id: String(id ?? '').trim(), secret: String(secret ?? '').trim(), token: String(token ?? '').trim() }
        if (![keys.id, keys.secret].every((each) => /^[!-~]{8,512}$/.test(each))) throw new Error('Copy both parts of the key from MintMe.')
        if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,99}$/u.test(keys.token)) throw new Error('Give the name of your token as MintMe shows it.')
        const wrong = await this.mintme.check(keys)
        if (wrong) throw new Error(wrong)
        vault.setKey('mintme', keys)
      },
      forgetMintMe: () => { vault.setKey('mintme', null) },
      keepOpen: (on) => { setKeepsSharing(on === true) },
      backUp: async () => {
        const { filePath } = await dialog.showSaveDialog(this.window, { title: 'Save a backup', defaultPath: `publishing-desk-${plan.dayOf(now())}.swarmdesk` })
        if (!filePath) return null
        vault.backUp(filePath)
        return { saved: true }
      },
      restore: async (passphrase) => {
        const { filePaths: [file] } = await dialog.showOpenDialog(this.window, { title: 'Open a backup', properties: ['openFile'], filters: [{ name: 'Backup of the Desk', extensions: ['swarmdesk'] }] })
        if (!file) return null
        const saved = await vault.readBackup(file, String(passphrase ?? ''))
        if (!saved) throw new Error('That is not the passphrase this backup was made with.')
        return { added: vault.change((posts) => {
          const back = plan.restored(posts.cards, saved)
          posts.cards.push(...back)
          return back.length
        }) }
      }
    }
  }
}

module.exports = { PublishingDesk, DESK_ADDRESS, showDesk }
