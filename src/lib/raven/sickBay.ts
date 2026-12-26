/**
 * The Raven · the Sick Bay: the player's own health notes (Voyage 2).
 *
 * Built after the review in docs/sick-bay-privacy.md. A place to write things
 * down and find them again, and nothing more:
 *
 * - It never judges. No ranges, colours, trends, advice or diagnosis, and it
 *   doesn't record whether a medicine was taken.
 * - Nothing in the game reads it. No star, treasure, adventure, sigil or line
 *   from the crew depends on an entry, and adding or deleting one changes
 *   nothing else in the voyage.
 * - It is closed until the player opens it, and one button empties it.
 * - Nothing leaves it except a summary the player builds, reads and saves.
 *
 * Dates here are plain calendar dates, not the voyage's 4 am day: a reading
 * taken at 2 am belongs to the date on the clock.
 */
import type { LocalDay, Voyage } from "./voyage"

export type ReadingId = "temperature" | "pressure" | "pulse" | "sugar" | "oxygen" | "sleep" | "other"

export interface ReadingKind {
  id: ReadingId
  label: string
  /** Offered units, usual one first. Empty when the player names their own. */
  units: readonly string[]
  /** Two numbers, as in 120/80. */
  pair?: boolean
}

/** Weight has no entry of its own on purpose. “Something else” takes any name and unit. */
export const READINGS: readonly ReadingKind[] = [
  { id: "temperature", label: "Temperature", units: ["°C", "°F"] },
  { id: "pressure", label: "Blood pressure", units: ["mmHg"], pair: true },
  { id: "pulse", label: "Pulse", units: ["beats a minute"] },
  { id: "sugar", label: "Blood sugar", units: ["mmol/L", "mg/dL"] },
  { id: "oxygen", label: "Oxygen level", units: ["%"] },
  { id: "sleep", label: "Sleep", units: ["hours"] },
  { id: "other", label: "Something else", units: [] },
]

export const BOTHER = ["A little", "Quite a bit", "A lot"] as const

interface EntryBase {
  id: string
  /** "YYYY-MM-DD" and "HH:MM" on the player's clock. */
  date: string
  time: string
}

export interface Reading extends EntryBase {
  kind: "reading"
  /** What was measured, in words, so changing the list later never changes an old entry. */
  what: string
  /** Kept exactly as written. */
  value: string
  unit: string
}

export interface HealthNote extends EntryBase {
  kind: "note"
  text: string
  /** Index into BOTHER, if the player said. */
  bother?: number
}

export type HealthEntry = Reading | HealthNote

export type Repeat = "once" | "day" | "week"

export interface Reminder {
  id: string
  text: string
  /** The date for a one-off; the first date for the others, which also sets the day of the week. */
  date: string
  time: string
  repeat: Repeat
  /** The last date the player put it away. Not a record of anything being done. */
  seen?: string
}

export interface SickBayBook {
  entries: HealthEntry[]
  reminders: Reminder[]
}

export type SickBayChange =
  | { do: "open" }
  | { do: "add"; entry: HealthEntry }
  | { do: "remove"; id: string }
  | { do: "remind"; reminder: Reminder }
  | { do: "forget"; id: string }
  | { do: "seen"; id: string; date: string }
  | { do: "empty" }

export const MAX_NOTE = 1000

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`))
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
const NUMBER = String.raw`-?\d+(?:[.,]\d+)?`

/** Tidies a reading as typed, or null when it isn't a number (or a pair like 120/80). Never checks whether it is a likely one. */
export function readingValue(text: string, pair = false): string | null {
  const t = text.replace(/\s+/g, "")
  return new RegExp(pair ? `^${NUMBER}/${NUMBER}$` : `^${NUMBER}$`).test(t) ? t : null
}

function cleanEntry(e: HealthEntry): HealthEntry | null {
  if (!e.id || !isDate(e.date) || !isTime(e.time)) return null
  if (e.kind === "note") {
    const text = e.text.trim().slice(0, MAX_NOTE)
    return text ? { ...e, text } : null
  }
  const what = e.what.trim().slice(0, 60)
  const value = readingValue(e.value) ?? readingValue(e.value, true)
  return what && value ? { ...e, what, value, unit: e.unit.trim().slice(0, 30) } : null
}

export function changeSickBay(v: Voyage, change: SickBayChange): Voyage {
  if (change.do === "open") return v.sickBay ? v : { ...v, sickBay: { entries: [], reminders: [] } }
  const b = v.sickBay
  if (!b) return v
  const set = (patch: Partial<SickBayBook>): Voyage => ({ ...v, sickBay: { ...b, ...patch } })
  switch (change.do) {
    case "add": {
      const entry = cleanEntry(change.entry)
      return entry && !b.entries.some((e) => e.id === entry.id) ? set({ entries: [...b.entries, entry] }) : v
    }
    case "remove":
      return b.entries.some((e) => e.id === change.id) ? set({ entries: b.entries.filter((e) => e.id !== change.id) }) : v
    case "remind": {
      const r = change.reminder
      const text = r.text.trim().slice(0, 120)
      if (!r.id || !text || !isDate(r.date) || !isTime(r.time) || b.reminders.some((x) => x.id === r.id)) return v
      return set({ reminders: [...b.reminders, { ...r, text }] })
    }
    case "forget":
      return b.reminders.some((r) => r.id === change.id) ? set({ reminders: b.reminders.filter((r) => r.id !== change.id) }) : v
    case "seen":
      return b.reminders.some((r) => r.id === change.id && r.seen !== change.date)
        ? set({ reminders: b.reminders.map((r) => (r.id === change.id ? { ...r, seen: change.date } : r)) })
        : v
    case "empty": {
      const { sickBay: _gone, ...rest } = v
      return rest
    }
  }
}

const two = (n: number) => String(n).padStart(2, "0")
/** The calendar date and time on the player's clock. */
export const clockDate = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
export const clockTime = (d: Date): string => `${two(d.getHours())}:${two(d.getMinutes())}`

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

const fallsOn = (r: Reminder, date: string) =>
  r.repeat === "once" ? r.date === date : date >= r.date && (r.repeat === "day" || weekday(r.date) === weekday(date))

export interface DueReminder {
  reminder: Reminder
  when: "now" | "today" | "tomorrow"
}

/**
 * What to show today: anything whose time has come and hasn't been put away,
 * plus one-off things later today or tomorrow. When a day ends its reminders go
 * with it, so nothing is ever listed as missed.
 */
export function dueReminders(v: Voyage, now: Date): DueReminder[] {
  const today = clockDate(now)
  const time = clockTime(now)
  const tomorrow = clockDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  const due: DueReminder[] = []
  for (const reminder of v.sickBay?.reminders ?? []) {
    if (reminder.seen === today) continue
    if (fallsOn(reminder, today) && (reminder.time <= time || reminder.repeat === "once")) due.push({ reminder, when: reminder.time <= time ? "now" : "today" })
    else if (reminder.repeat === "once" && reminder.date === tomorrow) due.push({ reminder, when: "tomorrow" })
  }
  const order = { now: 0, today: 1, tomorrow: 2 }
  return due.sort((a, b) => order[a.when] - order[b.when] || a.reminder.time.localeCompare(b.reminder.time))
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

export function reminderWhen(r: Reminder): string {
  if (r.repeat === "day") return `Every day at ${r.time}`
  if (r.repeat === "week") return `Every ${DAYS[weekday(r.date)]} at ${r.time}`
  return `${r.date} at ${r.time}`
}

/** Newest first, by the date and time the player gave. */
export const history = (book: SickBayBook): HealthEntry[] => [...book.entries].sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))

export const NOTES = "Symptoms and notes"
/** The heading an entry goes under, in the history and the summary. */
export const headingOf = (e: HealthEntry): string => (e.kind === "note" ? NOTES : e.what)

/** The headings there is something under, in a steady order, notes last. */
export function headings(book: SickBayBook): string[] {
  const found = new Set(book.entries.map(headingOf))
  return [...found].sort((a, b) => Number(a === NOTES) - Number(b === NOTES) || a.localeCompare(b))
}

/** One entry in words, without its date. */
export function entryText(e: HealthEntry): string {
  if (e.kind === "reading") return `${e.value}${e.unit === "%" || !e.unit ? "" : " "}${e.unit}`
  return `${e.text}${e.bother === undefined ? "" : ` (bothers me: ${BOTHER[e.bother].toLowerCase()})`}`
}

export interface SummaryChoice {
  headings: readonly string[]
  reminders: boolean
  from: LocalDay
  to: LocalDay
}

/** The summary as plain text: only what was chosen, oldest first. Null when that is nothing. */
export function summary(book: SickBayBook, pick: SummaryChoice): string | null {
  const parts: string[] = []
  const inRange = history(book).reverse().filter((e) => e.date >= pick.from && e.date <= pick.to)
  for (const h of headings(book)) {
    if (!pick.headings.includes(h)) continue
    const rows = inRange.filter((e) => headingOf(e) === h)
    if (rows.length) parts.push([h, ...rows.map((e) => `${e.date} ${e.time}  ${entryText(e)}`)].join("\n"))
  }
  if (pick.reminders && book.reminders.length) parts.push(["Reminders", ...book.reminders.map((r) => `${reminderWhen(r)}  ${r.text}`)].join("\n"))
  if (!parts.length) return null
  return [`My health notes, ${pick.from} to ${pick.to}`, "Written down by me. Nobody has checked them.", ...parts].join("\n\n") + "\n"
}
