/**
 * The Raven · company between two players (Voyage 3): rules and records.
 *
 * A player sets a signal for the day. Only then can somebody they already
 * know ask them for company, or offer it. Both have to say yes, either can
 * stop, and nobody is told why. What each of them does with the ten minutes
 * is never asked and never sent.
 *
 * This file holds what the save keeps and how it changes. Who is around right
 * now, and an invitation on its way, live only in companyDesk.ts and are gone
 * when the page closes.
 */
import type { Line } from "./crew"
import type { LocalDay, Voyage } from "./voyage"

/** ── The numbers. bobdub's to change. ── */
/** How long Mike's quiet company lasts before Roger asks. */
export const COMPANY_MINUTES = 10
/** An invitation nobody answers goes away by itself. */
export const INVITE_MINUTES = 5
/** Free stars one person can be sent by the same player in a day. */
export const STARS_PER_PERSON_PER_DAY = 1

export const MAX_STAR_LINE = 120
/** Stars from friends kept in the log. The oldest goes first. */
export const MAX_FRIEND_STARS = 60
const MAX_LOG = 100

/** The id its completions and stars are logged under. It is never on the task list. */
export const COMPANY_GOAL = "company"
export const COMPANY_LABEL = "Company"

/** "Company welcome", "I can help" or "Quiet today". No signal at all means nobody can ask. */
export type Signal = "welcome" | "help" | "quiet"

export const SIGNALS: ReadonlyArray<{ signal: Signal; label: string; about: string }> = [
  { signal: "welcome", label: "Company welcome", about: "Someone you know can offer you ten quiet minutes." },
  { signal: "help", label: "I can help", about: "Someone you know can ask you for ten quiet minutes." },
  { signal: "quiet", label: "Quiet today", about: "Nobody can ask you anything today." },
]

export const signalLabel = (s: Signal) => SIGNALS.find((x) => x.signal === s)!.label

/** What other people are shown. Nothing else about a player ever goes with it. */
export interface Shown {
  signal: Signal
  noAdvice: boolean
}

/** A signal as it arrived from somebody else's game. Anything that isn't one reads as no signal. */
export function readShown(x: unknown): Shown | null {
  const s = x as Shown | null
  if (!s || typeof s !== "object" || !SIGNALS.some((k) => k.signal === s.signal)) return null
  return { signal: s.signal, noAdvice: s.noAdvice === true }
}

/** An offer of company, a request for it, or a night out under the stars. */
export type InviteKind = "offer" | "ask" | "stars"

export type Outcome = "waiting" | "joined" | "no" | "unanswered" | "withdrawn"

export interface CompanyEntry {
  /** The invitation's id. */
  id: string
  who: string
  kind: InviteKind
  day: LocalDay
  /** Who sent the invitation. */
  from: "me" | "them"
  outcome: Outcome
}

/** A free star from a friend. It is a kind word, not a reward: it counts towards nothing. */
export interface FriendStar {
  id: string
  /** The sender's id, and the name they had. */
  who: string
  name: string
  line: string
  day: LocalDay
  /** Put away by the player. Kept so the same day can't bring a second one. */
  away?: boolean
}

export interface CompanyBook {
  /** Today's signal. An older day's no longer shows. */
  signal?: Shown & { day: LocalDay }
  log: CompanyEntry[]
  stars: FriendStar[]
  sent: { to: string; day: LocalDay }[]
  /** People this player has closed the channel to. They are never told. */
  blocked: string[]
}

export type CompanyChange =
  | { do: "signal"; shown: Shown | null }
  | { do: "invited"; id: string; who: string; kind: InviteKind; from: "me" | "them" }
  | { do: "outcome"; id: string; outcome: Exclude<Outcome, "waiting"> }
  | { do: "sentStar"; to: string }
  | { do: "gotStar"; star: Omit<FriendStar, "day" | "away"> }
  | { do: "putAwayStar"; id: string }
  | { do: "block"; who: string }
  | { do: "unblock"; who: string }

const EMPTY: CompanyBook = { log: [], stars: [], sent: [], blocked: [] }

export const companyBook = (v: Voyage): CompanyBook => v.company ?? EMPTY

/** Today's signal, or null when none is set. A signal lasts one day, so nobody is left open by mistake. */
export function mySignal(v: Voyage): Shown | null {
  const s = v.company?.signal
  return s && s.day === v.day ? { signal: s.signal, noAdvice: s.noAdvice } : null
}

export const isBlocked = (v: Voyage, who: string) => companyBook(v).blocked.includes(who)

/** Does this signal leave room for this kind of invitation? */
export function welcomes(shown: Shown | null | undefined, kind: InviteKind): boolean {
  if (!shown) return false
  if (kind === "offer") return shown.signal === "welcome"
  if (kind === "ask") return shown.signal === "help"
  return shown.signal !== "quiet"
}

/**
 * One invitation each way that didn't lead to company is enough for a day:
 * nobody has to say no twice. Checked by both sides, since a sender's device
 * can't be trusted to.
 */
export function mayInvite(v: Voyage, who: string, from: "me" | "them"): boolean {
  if (isBlocked(v, who)) return false
  return !companyBook(v).log.some((e) => e.who === who && e.from === from && e.day === v.day && e.outcome !== "joined")
}

const keptToday = (v: Voyage, who: string) => companyBook(v).log.some((e) => e.who === who && e.day === v.day && e.outcome === "joined")

/** A star can go to someone whose signal is open, or who you kept company with today. */
export function maySendStar(v: Voyage, to: string, shown: Shown | null | undefined): boolean {
  if (isBlocked(v, to) || !(welcomes(shown, "stars") || keptToday(v, to))) return false
  return companyBook(v).sent.filter((s) => s.to === to && s.day === v.day).length < STARS_PER_PERSON_PER_DAY
}

/** The same rule, checked again where the star arrives. */
export function mayReceiveStar(v: Voyage, from: string): boolean {
  if (isBlocked(v, from) || !(welcomes(mySignal(v), "stars") || keptToday(v, from))) return false
  return companyBook(v).stars.filter((s) => s.who === from && s.day === v.day).length < STARS_PER_PERSON_PER_DAY
}

/** A night out is offered once a chart has been filled and joined into a constellation. */
export const nightOutOpen = (v: Voyage): boolean => !!v.sky?.length

/** The company this player has kept, newest first. Invitations that came to nothing are never listed. */
export const companyKept = (v: Voyage): CompanyEntry[] => companyBook(v).log.filter((e) => e.outcome === "joined").reverse()

/** Stars from friends on show, newest first. */
export const friendStars = (v: Voyage): FriendStar[] => companyBook(v).stars.filter((s) => !s.away).reverse()

/**
 * Does this change count towards the day's one Company star? Asking, offering,
 * saying yes and saying "not today" all do, and all the same, so a no costs
 * nothing. Whatever the other person answers makes no difference.
 */
export function countsForStar(before: Voyage, after: Voyage, change: CompanyChange): boolean {
  if (before === after) return false
  if (change.do === "invited") return change.from === "me"
  if (change.do !== "outcome" || (change.outcome !== "joined" && change.outcome !== "no")) return false
  return companyBook(after).log.some((e) => e.id === change.id && e.from === "them")
}

/** Apply one change to the records. Returns the same voyage when nothing changes, so a replay is harmless. */
export function changeCompany(v: Voyage, c: CompanyChange): Voyage {
  const book = companyBook(v)
  const set = (patch: Partial<CompanyBook>): Voyage => ({ ...v, company: { ...book, ...patch } })
  switch (c.do) {
    case "signal": {
      const now = mySignal(v)
      if (!c.shown) return now ? set({ signal: undefined }) : v
      if (now && now.signal === c.shown.signal && now.noAdvice === c.shown.noAdvice) return v
      return set({ signal: { signal: c.shown.signal, noAdvice: c.shown.noAdvice, day: v.day } })
    }
    case "invited":
      if (!c.id || !c.who || book.log.some((e) => e.id === c.id) || !mayInvite(v, c.who, c.from)) return v
      return set({ log: [...book.log, { id: c.id, who: c.who, kind: c.kind, day: v.day, from: c.from, outcome: "waiting" as const }].slice(-MAX_LOG) })
    case "outcome":
      if (!book.log.some((e) => e.id === c.id && e.outcome === "waiting")) return v
      return set({ log: book.log.map((e) => (e.id === c.id ? { ...e, outcome: c.outcome } : e)) })
    case "sentStar":
      if (book.sent.filter((s) => s.to === c.to && s.day === v.day).length >= STARS_PER_PERSON_PER_DAY) return v
      return set({ sent: [...book.sent, { to: c.to, day: v.day }].slice(-MAX_LOG) })
    case "gotStar": {
      const line = c.star.line.trim().slice(0, MAX_STAR_LINE)
      if (book.stars.some((s) => s.id === c.star.id) || !mayReceiveStar(v, c.star.who)) return v
      return set({ stars: [...book.stars, { ...c.star, line, day: v.day }].slice(-MAX_FRIEND_STARS) })
    }
    case "putAwayStar":
      if (!book.stars.some((s) => s.id === c.id && !s.away)) return v
      return set({ stars: book.stars.map((s) => (s.id === c.id ? { ...s, away: true } : s)) })
    case "block":
      return !c.who || book.blocked.includes(c.who) ? v : set({ blocked: [...book.blocked, c.who] })
    case "unblock":
      return book.blocked.includes(c.who) ? set({ blocked: book.blocked.filter((b) => b !== c.who) }) : v
  }
}

/** ── Words ── */

/** Lines to send with a star. The player can write their own, or send none. */
export const STAR_LINES: readonly string[] = ["You stayed while I got started.", "That helped. That’s all.", "Good to know you’re out there."]

/** Mike, when company begins. Used in turn. */
export const TOGETHER_LINES: readonly (readonly Line[])[] = [
  [
    { speaker: "Mike", text: "Okay. Ten minutes. You do your thing, they do theirs. I’m doing nothing, in solidarity." },
    { speaker: "Bob", text: "What are they doing?" },
    { speaker: "Mike", text: "Didn’t ask, dude. That’s the point." },
  ],
  [
    { speaker: "Mike", text: "Channel’s open. Nobody has to say anything on it." },
    { speaker: "Roger", text: "I have checked the channel. It contains silence. The silence is in good order." },
  ],
  [
    { speaker: "Mike", text: "Start with something small. Or sit there. Sitting there’s allowed." },
    { speaker: "Lord Edworthy", text: "I shall be at my desk, also not saying anything. You may picture it." },
  ],
]

/** Roger, when the ten minutes are up. */
export const TIME_LINE: Line = { speaker: "Roger", text: "Ten minutes. The channel can stay open, or you can close it, or you can send a star. I have no preference. I checked." }

/** A night out: a different part of the crew comes along each time. */
export const NIGHT_LINES: readonly (readonly Line[])[] = [
  [
    { speaker: "Captain Otto", text: "Lamps down. Coats on. The sky’s better from the beach." },
    { speaker: "Bob", text: "Do we have to find anything?" },
    { speaker: "Captain Otto", text: "No. But look up, or it’s just a walk." },
  ],
  [
    { speaker: "Dan", text: "The stars don’t mind who’s looking. That’s what I like about them." },
    { speaker: "Lord Edworthy", text: "I have brought the flask. For the constellation. It is a visual aid." },
  ],
]

/** What counting Company sounds like in the log. */
export const COMPANY_DONE: readonly (readonly Line[])[] = [
  [
    { speaker: "Roger", text: "Logged as “Company”. I have left the column for details blank. There isn’t one, really." },
    { speaker: "Mike", text: "Asking, offering, yes, not today. All the same star." },
  ],
  [{ speaker: "Bob", text: "Is it still company if they said no?" }, { speaker: "Mike", text: "Somebody knocked and somebody answered. Yeah." }],
  [{ speaker: "Roger", text: "One Company star per day. Further kindness is permitted but will not be counted." }],
]
