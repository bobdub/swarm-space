// SwarmOS's own window for private messages (os/files/usr/lib/swarmos/swarm-window) asks these through the door. They are the same
// messages, kept and sealed by the same code, as in SWARM's page. While a page is on the mesh the messages are the page's, because
// two at once would answer everybody twice, and these say so.
import { CHAT_MESSAGE_MAX_LENGTH } from '@/lib/chat/chatLimits'
import { conversationIdFor, getDirectMessenger, type DirectMessageRecord, type DirectMessenger } from '@/lib/chat/directMessages'
import { splitLine } from '@/lib/chat/pictures/pictureLine'
import { readReaction } from '@/lib/chat/reactions'
import type { StandaloneSwarmMesh } from '@/lib/p2p/swarmMesh.standalone'

/** The newest lines of a talk that the window shows. */
const SHOWN = 300
/** The window says every second that it still shows a talk. */
const LOOKING_MS = 5_000

interface Person { id: string; name: string; /** Where they are now, if they are on SWARM. */ peer?: string }

export class Chats {
  /** Goes up whenever something is new, so that the window reads it all only then. */
  turn = 1
  private looked = { at: 0, who: '' }
  /** Which lines are messages, and not reactions to one. It takes opening a line to know, so it is done once for each. */
  private isMessage = new Map<string, boolean>()

  constructor(private mesh: Pick<StandaloneSwarmMesh, 'getLibrary' | 'getConnectedPeerIds' | 'provenUserId'>, private me: () => string | undefined) {}

  /** Everybody who was met, by their id. What somebody calls themselves is only that, so the window shows the id too. */
  private people(): Map<string, Person> {
    const people = new Map<string, Person>()
    const messenger = getDirectMessenger()
    const here = new Set(this.mesh.getConnectedPeerIds())
    for (const { peerId, userId, displayName, username, alias } of this.mesh.getLibrary()) {
      const session = messenger?.getSession(peerId)
      const id = session?.userId ?? this.mesh.provenUserId(peerId) ?? userId
      if (!id || (people.get(id)?.peer && !here.has(peerId))) continue
      people.set(id, { id, name: displayName || session?.displayName || username || alias || id.slice(0, 8), ...(here.has(peerId) && { peer: peerId }) })
    }
    for (const peerId of here) {
      const session = messenger?.getSession(peerId)
      const id = session?.userId ?? this.mesh.provenUserId(peerId)
      if (id && !people.get(id)?.peer) people.set(id, { id, name: session?.displayName || people.get(id)?.name || id.slice(0, 8), peer: peerId })
    }
    people.delete(this.me() ?? '')
    return people
  }

  private async messenger() {
    const messenger = getDirectMessenger()
    if (!messenger) return { error: 'elsewhere' } as const
    return await messenger.locked() ? { error: 'locked' } as const : messenger
  }

  /** Whether the window shows this talk right now, so that no notice has to say that they wrote. */
  sees(who: string) { return this.looked.who === who && Date.now() - this.looked.at < LOOKING_MS }
  looking(who: string) { this.looked = { at: Date.now(), who } }

  private async isOne(messenger: DirectMessenger, id: string) {
    if (!this.isMessage.has(id)) {
      const line = (await messenger.handOver([id]))?.[0]
      if (!line) return true // it can't be opened yet
      this.isMessage.set(id, !readReaction(line.text))
    }
    return this.isMessage.get(id)!
  }

  /** Everybody there is a talk with, the newest first, and everybody who is here and could be written to. */
  async all() {
    const messenger = await this.messenger()
    if ('error' in messenger) return messenger
    const talks = new Map<string, { unread: number; at: number }>()
    const me = this.me()
    // From the newest on, so that only the last line of each talk and the unread ones are opened.
    for (const { id, peerUserId, senderId, read, timestamp } of (await messenger.held() ?? []).sort((a, b) => b.timestamp - a.timestamp)) {
      const talk = talks.get(peerUserId) ?? { unread: 0, at: 0 }
      talks.set(peerUserId, talk)
      const isUnread = senderId !== me && !read
      if ((talk.at && !isUnread) || !await this.isOne(messenger, id)) continue
      if (isUnread) talk.unread++
      talk.at ||= timestamp
    }
    const people = this.people()
    const row = (id: string) => ({ id, name: people.get(id)?.name ?? id.slice(0, 8), here: Boolean(people.get(id)?.peer), ...(talks.get(id) ?? { unread: 0, at: 0 }) })
    return {
      people: [...new Set([...talks.keys(), ...[...people.values()].filter(({ peer }) => peer).map(({ id }) => id)])]
        .map(row).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name)),
    }
  }

  async talk(who: string) {
    const messenger = await this.messenger()
    if ('error' in messenger) return messenger
    const lines = (await messenger.history(conversationIdFor(this.me()!, who))).filter(({ text, locked }) => locked || !readReaction(text))
    return { lines: lines.slice(-SHOWN).map((line) => this.line(line)) }
  }
  private line({ id, senderId, text, timestamp, status, locked }: DirectMessageRecord) {
    const { words, pictures } = splitLine(text)
    return { id, mine: senderId === this.me(), text: locked ? null : words, pictures: pictures.length, at: timestamp, status }
  }

  /** The person has seen them. Whoever wrote hears that, as from SWARM's page. */
  async seen(who: string) {
    const messenger = await this.messenger()
    if ('error' in messenger) return messenger
    await messenger.markRead(conversationIdFor(this.me()!, who))
    return {}
  }

  async write(who: string, text: string) {
    const messenger = await this.messenger()
    if ('error' in messenger) return messenger
    // Longer ones would lose their end without a word.
    if (text.trim().length > CHAT_MESSAGE_MAX_LENGTH) return { error: 'long' }
    const peer = this.people().get(who)?.peer
    if (!peer) return { error: 'away' }
    // Somebody else may say they are them. Only who proved it gets the words (directMessages.ts).
    if ((await messenger.connect(peer))?.userId !== who) return { error: 'unanswered' }
    // It is kept before it is sent, and goes again by itself when the link comes back.
    return await messenger.send(peer, text) ? {} : { error: 'unanswered' }
  }
}
