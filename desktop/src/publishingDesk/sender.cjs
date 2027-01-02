'use strict'

// Sends what is due, and never sends anything twice.
//
// "sending" is on the disk before a post leaves this computer. Only "waiting" is ever sent. So whatever happens after
// that (no answer, a crash, the computer going off) the post is at worst "unclear": it is looked for where it should
// be, and if it isn't found the person is asked. It is never sent again on a guess.

const { APPS, LONGEST_TITLE, dayOf, dueAt, fill } = require('./plan.cjs')

const MINUTE = 60_000
/** Each app gets one post a minute at most, so a morning's worth doesn't land at once. */
const APART = MINUTE
/** How long to wait after each try that certainly posted nothing. */
const AGAIN = [5, 15, 30, 60].map((minutes) => minutes * MINUTE)
/** When to look for a post whose fate is unclear. After that the person is asked. */
const LOOK = [1, 5, 15].map((minutes) => minutes * MINUTE)

/**
 * `apps[name]` has
 *   send({ title, text, share }) -> { sent: true, url, remoteId } | { refused: why } | { later: why } | { unclear: why }
 *   find({ title, text, share }) -> { url, remoteId } | null, or it throws when it can't look.
 * "refused" and "later" mean that nothing was posted. Anything an app throws counts as unclear.
 * `video(id)` -> { title } once anyone can watch it, null when they can't, or it throws when there is no answer.
 */
class Sender {
  constructor({ vault, apps, video, tell = () => {}, changed = () => {}, now = Date.now }) {
    Object.assign(this, { vault, apps, video, tell, changed, now })
    this.running = null
    this.stopping = false
    this.lastSent = {}
  }

  /** Looks at everything once. While one look is going on, another waits for that one. */
  tick() {
    this.running ??= this.look().catch((error) => console.error('The Publishing Desk stopped a look:', error.message)).finally(() => { this.running = null })
    return this.running
  }

  /** Lets a post that is on its way finish, and starts no other. */
  async stop() {
    this.stopping = true
    await this.running
    this.stopping = false
  }

  get halted() { return this.stopping || !this.vault.isOpen || this.vault.posts.paused }

  /** With no look going on nothing is on its way, so what still says so was cut off, and is unclear. */
  recover() {
    const cut = this.all().filter(({ share }) => share.status === 'sending')
    if (!cut.length) return
    this.vault.change((posts) => {
      for (const card of posts.cards) {
        for (const share of card.shares) {
          if (share.status === 'sending') Object.assign(share, { status: 'unclear', note: 'Swarm Browser was cut off while sending this.', looks: 0, next: this.now() })
        }
      }
    })
  }

  all() {
    return this.vault.posts.cards.flatMap((card) => card.shares.map((share) => ({ card, share })))
  }

  current(shareId) {
    return this.vault.isOpen ? this.all().find(({ share }) => share.id === shareId) ?? null : null
  }

  /** False when it is gone meanwhile. */
  mark(shareId, change) {
    const found = this.vault.change((posts) => {
      for (const card of posts.cards) {
        const share = card.shares.find(({ id }) => id === shareId)
        if (share) return Object.assign(share, change)
      }
      return null
    })
    this.changed()
    return !!found
  }

  async look() {
    if (this.halted) return
    this.recover()
    const due = this.all().filter(({ share }) => (share.status === 'waiting' && dueAt(share) <= this.now()) || share.status === 'unclear')
      .sort((a, b) => dueAt(a.share) - dueAt(b.share))
    for (const { share: { id } } of due) {
      if (this.halted) return
      // Read again each time: the person may have changed it while the last one was going out.
      const found = this.current(id)
      if (!found) continue
      const { card, share } = found
      const now = this.now()
      if (share.status === 'unclear') {
        if (share.next && share.next <= now) await this.lookFor(card, share)
      } else if (share.status !== 'waiting' || dueAt(share) > now) {
        continue
      } else if (dayOf(now) !== share.day) {
        this.miss(share)
      } else if (!(share.next > now) && !(APPS[share.app].sends && now - (this.lastSent[share.app] ?? -Infinity) < APART)) {
        await this.send(card, share)
      }
    }
  }

  miss(share) {
    const note = share.note ? `${share.note} The day passed.` : 'Swarm Browser was closed, locked or paused on that day.'
    if (this.mark(share.id, { status: 'missed', note })) this.tell('missed', share.app)
  }

  later(share, why) {
    const tries = share.tries ?? 0
    this.mark(share.id, { status: 'waiting', tries: tries + 1, next: this.now() + AGAIN[Math.min(tries, AGAIN.length - 1)], note: why })
  }

  refuse(share, why) {
    this.mark(share.id, { status: 'failed', note: why, next: null })
    this.tell('failed', share.app)
  }

  async send(card, share) {
    let video
    try {
      video = await this.video(card.videoId)
    } catch {
      return this.current(share.id) && this.later(share, 'YouTube could not be reached.')
    }
    // It may have been changed, moved, paused or locked while YouTube was asked.
    const same = this.current(share.id)
    if (this.halted || !same || JSON.stringify(same) !== JSON.stringify({ card, share })) return
    // Midnight may have come while waiting.
    if (dayOf(this.now()) !== share.day) return this.miss(share)
    if (!video) return this.later(share, "The video can't be watched yet.")

    const title = (card.title || video.title || '').slice(0, LONGEST_TITLE).trim()
    if (title.length < 2) return this.refuse(share, 'The video has no title. Give it one.')
    const text = fill(share.words, { title, videoId: card.videoId })
    if (text.length > APPS[share.app].longest) return this.refuse(share, `${APPS[share.app].name} takes ${APPS[share.app].longest} characters. This is ${text.length}.`)

    if (!APPS[share.app].sends) {
      if (this.mark(share.id, { status: 'yours', title, text, next: null, note: null })) this.tell('yours', share.app)
      return
    }

    const started = this.now()
    // From here on it is never sent again by itself. If this can't be kept, nothing is sent.
    this.mark(share.id, { status: 'sending', started, title, text, next: null, note: null })
    this.lastSent[share.app] = started
    let said
    try {
      said = await this.apps[share.app].send({ title, text, share: { ...share, started } })
    } catch (error) {
      said = { unclear: error.message }
    }
    if (said.sent) this.mark(share.id, { status: 'sent', sentAt: this.now(), url: said.url ?? null, remoteId: said.remoteId ?? null, note: null })
    else if (said.refused) this.refuse(share, said.refused)
    else if (said.later) this.later(share, said.later)
    else this.mark(share.id, { status: 'unclear', note: `${APPS[share.app].name} gave no clear answer.`, looks: 0, next: this.now() + LOOK[0] })
  }

  /** Finds out what became of a post, and never sends. */
  async lookFor(card, share) {
    let found = null
    try {
      const taken = new Set(this.all().map((each) => each.share.remoteId).filter(Boolean))
      found = await this.apps[share.app].find({ title: share.title, text: share.text, share, taken })
    } catch { /* it is looked for again */ }
    if (this.current(share.id)?.share.status !== 'unclear') return
    if (found) return this.mark(share.id, { status: 'sent', sentAt: this.now(), url: found.url ?? null, remoteId: found.remoteId ?? null, note: null, next: null })
    const looks = (share.looks ?? 0) + 1
    this.mark(share.id, { looks, next: looks < LOOK.length ? this.now() + LOOK[looks] : null })
    if (looks === LOOK.length) this.tell('unclear', share.app)
  }
}

module.exports = { Sender }
