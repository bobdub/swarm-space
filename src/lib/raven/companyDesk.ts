/**
 * The Raven · who is around and what is on its way (Voyage 3).
 *
 * One desk per player. It sends and receives small messages through a link
 * and keeps the live side of company: other people's signals, an invitation
 * waiting for an answer, and the ten minutes themselves. None of this is
 * saved. What is worth keeping goes to the save as a `CompanyChange`.
 *
 * The link stands for the player's own connections. In this repository it is
 * companyLink.ts, which never leaves the browser. In Swarm Space it would be
 * the mesh, which must vouch for `from`: the desk trusts that and nothing else.
 */
import {
  COMPANY_MINUTES,
  INVITE_MINUTES,
  MAX_STAR_LINE,
  isBlocked,
  mayInvite,
  mayReceiveStar,
  maySendStar,
  mySignal,
  readShown,
  nightOutOpen,
  welcomes,
  type CompanyChange,
  type InviteKind,
  type Shown,
} from "./company"
import type { Voyage } from "./voyage"

/** Everything one player's game can ever send another's. No goals, stars earned, reasons or times. */
export type CompanyMessage =
  | { t: "signal"; shown: Shown | null }
  | { t: "invite"; id: string; kind: InviteKind }
  | { t: "answer"; id: string; yes: boolean }
  | { t: "withdraw"; id: string }
  | { t: "leave"; id: string }
  | { t: "star"; id: string; line: string }

/** What a link tells the desk: a message, or somebody arriving or going. */
export type LinkEvent = { from: string; msg: CompanyMessage | { t: "met" } | { t: "gone" } }

export interface CompanyLink {
  send(to: string, msg: CompanyMessage): void
  /** Start listening. Returns a function that stops, and tells the others this player has gone. */
  open(onEvent: (e: LinkEvent) => void): () => void
}

export interface Invitation {
  id: string
  who: string
  kind: InviteKind
  /** When it goes away by itself. */
  until: number
}

export interface Together {
  id: string
  who: string
  kind: InviteKind
  since: number
  /** The ten minutes have passed. The channel stays open until somebody closes it. */
  timeUp: boolean
}

/** What to say about something that has just finished. */
export type Aftermath = { who: string; how: "me" | "them" | "lost" | "no" | "unanswered" }

export interface CompanyLive {
  /** People around now. `null` means they are here with no signal set. */
  people: Readonly<Record<string, Shown | null>>
  sent: Invitation | null
  got: readonly Invitation[]
  together: Together | null
  after: Aftermath | null
}

export const NOBODY: CompanyLive = { people: {}, sent: null, got: [], together: null, after: null }

export interface DeskOptions {
  link: CompanyLink
  /** The current voyage, or null while it can't be read or changed. */
  voyage: () => Voyage | null
  save: (change: CompanyChange) => void
  /** Is this somebody the player already knows? Everyone else is ignored. */
  knows?: (who: string) => boolean
  nameOf: (who: string) => string
  now?: () => number
  newId?: () => string
}

const MINUTE = 60_000
const KINDS: readonly InviteKind[] = ["offer", "ask", "stars"]
const same = (a: Shown | null, b: Shown | null) => a === b || (!!a && !!b && a.signal === b.signal && a.noAdvice === b.noAdvice)

export class CompanyDesk {
  private live: CompanyLive = NOBODY
  private listeners = new Set<() => void>()
  /** What each person was last told, so a signal is only sent when it changes. */
  private told = new Map<string, Shown | null>()
  private readonly now: () => number
  private readonly newId: () => string
  private readonly knows: (who: string) => boolean

  constructor(private readonly o: DeskOptions) {
    this.now = o.now ?? Date.now
    this.newId = o.newId ?? (() => crypto.randomUUID())
    this.knows = o.knows ?? (() => true)
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getSnapshot = () => this.live

  private set(patch: Partial<CompanyLive>) {
    this.live = { ...this.live, ...patch }
    this.listeners.forEach((fn) => fn())
  }

  open(): () => void {
    const close = this.o.link.open(this.receive)
    return () => {
      const { sent, got, together } = this.live
      if (sent) this.withdraw()
      got.forEach((i) => this.o.save({ do: "outcome", id: i.id, outcome: "unanswered" }))
      if (together) this.o.link.send(together.who, { t: "leave", id: together.id })
      close()
      this.told.clear()
      this.set(NOBODY)
    }
  }

  /** Tell everyone around about a change of signal. Safe to call after every change to the voyage. */
  share = () => {
    Object.keys(this.live.people).forEach((who) => this.tell(who))
  }

  private tell(who: string) {
    const v = this.o.voyage()
    // Someone blocked sees the same as everyone sees when no signal is set.
    const shown = !v || this.live.together || isBlocked(v, who) ? null : mySignal(v)
    if (this.told.has(who) && same(this.told.get(who)!, shown)) return
    this.told.set(who, shown)
    this.o.link.send(who, { t: "signal", shown })
  }

  /** Let old invitations go and notice when the ten minutes are up. */
  tick = () => {
    const now = this.now()
    const { sent, got, together } = this.live
    if (sent && now >= sent.until) {
      this.o.save({ do: "outcome", id: sent.id, outcome: "unanswered" })
      this.set({ sent: null, after: { who: sent.who, how: "unanswered" } })
    }
    const old = got.filter((i) => now >= i.until)
    if (old.length) {
      old.forEach((i) => this.o.save({ do: "outcome", id: i.id, outcome: "unanswered" }))
      this.set({ got: got.filter((i) => now < i.until) })
    }
    if (together && !together.timeUp && together.kind !== "stars" && now >= together.since + COMPANY_MINUTES * MINUTE) {
      this.set({ together: { ...together, timeUp: true } })
    }
    this.share()
  }

  canInvite(who: string, kind: InviteKind): boolean {
    const v = this.o.voyage()
    const { people, sent, together } = this.live
    if (!v || sent || together || !this.knows(who) || (kind === "stars" && !nightOutOpen(v))) return false
    return welcomes(people[who], kind) && mayInvite(v, who, "me")
  }

  invite = (who: string, kind: InviteKind) => {
    if (!this.canInvite(who, kind)) return
    const id = this.newId()
    this.set({ sent: { id, who, kind, until: this.now() + INVITE_MINUTES * MINUTE }, after: null })
    this.o.save({ do: "invited", id, who, kind, from: "me" })
    this.o.link.send(who, { t: "invite", id, kind })
  }

  withdraw = () => {
    const { sent } = this.live
    if (!sent) return
    this.set({ sent: null })
    this.o.save({ do: "outcome", id: sent.id, outcome: "withdrawn" })
    this.o.link.send(sent.who, { t: "withdraw", id: sent.id })
  }

  answer = (id: string, yes: boolean) => {
    this.tick()
    const i = this.live.got.find((x) => x.id === id)
    if (!i) return
    this.set({ got: this.live.got.filter((x) => x.id !== id) })
    this.o.save({ do: "outcome", id, outcome: yes ? "joined" : "no" })
    if (yes) this.begin(i) // first, so a goodbye that comes straight back finds it
    this.o.link.send(i.who, { t: "answer", id, yes })
  }

  private begin(i: Invitation) {
    this.withdraw()
    // Anyone else who asked simply gets no answer: they aren't told why.
    this.live.got.forEach((x) => this.o.save({ do: "outcome", id: x.id, outcome: "unanswered" }))
    this.set({ got: [], after: null, together: { id: i.id, who: i.who, kind: i.kind, since: this.now(), timeUp: false } })
    this.share()
  }

  leave = () => {
    const { together } = this.live
    if (!together) return
    this.o.link.send(together.who, { t: "leave", id: together.id })
    this.finish("me")
  }

  private finish(how: Aftermath["how"]) {
    const { together } = this.live
    if (!together) return
    this.set({ together: null, after: { who: together.who, how } })
    this.share()
  }

  dismiss = () => this.set({ after: null })

  canSendStar(to: string): boolean {
    const v = this.o.voyage()
    return !!v && to in this.live.people && maySendStar(v, to, this.live.people[to])
  }

  sendStar = (to: string, line: string) => {
    if (!this.canSendStar(to)) return
    this.o.save({ do: "sentStar", to })
    this.o.link.send(to, { t: "star", id: this.newId(), line: line.trim().slice(0, MAX_STAR_LINE) })
  }

  /** Close the channel to someone, at once and without telling them. */
  block = (who: string) => {
    const { sent, together } = this.live
    if (sent?.who === who) this.withdraw()
    if (together?.who === who) this.leave()
    this.live.got.filter((i) => i.who === who).forEach((i) => this.o.save({ do: "outcome", id: i.id, outcome: "unanswered" }))
    this.set({ got: this.live.got.filter((i) => i.who !== who), after: this.live.after?.who === who ? null : this.live.after })
    this.o.save({ do: "block", who })
    this.share()
  }

  unblock = (who: string) => {
    this.o.save({ do: "unblock", who })
    this.share()
  }

  private receive = ({ from, msg }: LinkEvent) => {
    if (!this.knows(from)) return
    const { people, sent, got, together } = this.live
    if (msg.t === "met") {
      if (!(from in people)) this.set({ people: { ...people, [from]: null } })
      this.told.delete(from)
      return this.tell(from)
    }
    if (msg.t === "gone") {
      const { [from]: _gone, ...rest } = people
      this.told.delete(from)
      this.set({ people: rest })
      if (sent?.who === from) {
        this.set({ sent: null, after: { who: from, how: "unanswered" } })
        this.o.save({ do: "outcome", id: sent.id, outcome: "unanswered" })
      }
      got.filter((i) => i.who === from).forEach((i) => this.o.save({ do: "outcome", id: i.id, outcome: "unanswered" }))
      this.set({ got: this.live.got.filter((i) => i.who !== from) })
      if (together?.who === from) this.finish("lost")
      return
    }
    if (msg.t === "signal") return this.set({ people: { ...people, [from]: readShown(msg.shown) } })

    const v = this.o.voyage()
    if (!v || isBlocked(v, from)) return
    switch (msg.t) {
      case "invite": {
        // Not open to it, busy, or asked already today: they get no answer, and this player is never bothered.
        if (!KINDS.includes(msg.kind) || together || !welcomes(mySignal(v), msg.kind) || !mayInvite(v, from, "them")) return
        if (v.company?.log.some((e) => e.id === msg.id)) return
        this.o.save({ do: "invited", id: msg.id, who: from, kind: msg.kind, from: "them" })
        return this.set({ got: [...got, { id: msg.id, who: from, kind: msg.kind, until: this.now() + INVITE_MINUTES * MINUTE }] })
      }
      case "answer": {
        if (sent?.id !== msg.id || sent.who !== from) {
          // A yes that arrived after this player had stopped waiting: let them go, so they aren't left alone on the channel.
          if (msg.yes && v.company?.log.some((e) => e.id === msg.id && e.who === from && e.from === "me" && e.outcome !== "waiting" && e.outcome !== "joined")) {
            this.o.link.send(from, { t: "leave", id: msg.id })
          }
          return
        }
        this.o.save({ do: "outcome", id: msg.id, outcome: msg.yes ? "joined" : "no" })
        this.set({ sent: null, after: msg.yes ? null : { who: from, how: "no" } })
        if (msg.yes) this.begin(sent)
        return
      }
      case "withdraw":
        if (!got.some((i) => i.id === msg.id && i.who === from)) return
        this.o.save({ do: "outcome", id: msg.id, outcome: "withdrawn" })
        return this.set({ got: got.filter((i) => i.id !== msg.id) })
      case "leave":
        if (together?.id === msg.id && together.who === from) this.finish("them")
        return
      case "star":
        if (typeof msg.line !== "string" || !mayReceiveStar(v, from)) return
        return this.o.save({ do: "gotStar", star: { id: msg.id, who: from, name: this.o.nameOf(from), line: msg.line } })
    }
  }
}
