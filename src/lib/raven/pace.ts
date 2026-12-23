/**
 * The Raven · the crew's pace: a sliding scale for stars.
 *
 * bobdub (21 Dec 2026): "at first it's really easy and encouraging and slowly,
 * as performance increases and you see a genuine trend in the abilities of
 * the user, increase the suggested tasks, make the feedback more demanding and
 * expect more emotionally, as well as make it more difficult to earn stars."
 *
 * How it works:
 * - Each completed job adds effort to its day: the smaller version 0.5, the
 *   usual or another route 1, a stretch 1.5. A star rank changes nothing.
 * - A day's pace depends only on the jobs logged *before* that day, so it
 *   never shifts in the middle of a day and a reload can't change it.
 * - Up one tier needs a genuine trend: at least 14 days since the last change,
 *   5 of the last 7 days active, the last week's effort over the tier's bar,
 *   the week before nearly as strong (three quarters of the bar), and the
 *   last week holding or rising (at least 90% of the week before).
 * - The pace eases one tier, quietly, when the last week's effort falls below
 *   the tier's floor (at most once every 3 days). Nobody is told off, no star
 *   is ever taken away, and an absence simply brings the easy seas back.
 * - "Keep it gentle" holds the starting pace for as long as the player likes.
 *   Afterwards the trend starts counting afresh from there.
 *
 * Pure and framework-free, with type-only imports, so voyage.ts and
 * rewards.ts can call it without an import cycle.
 */
import type { Completion, Goal, GoalId, LocalDay, Route, Voyage } from "./voyage"

export type PaceTier = 1 | 2 | 3 | 4 | 5

export interface PaceRules {
  tier: PaceTier
  /** The crew's name for this pace. */
  name: string
  /** Distinct goals for the next Silver Star. */
  silverEvery: number
  /** Each step of a split goal earns its own Green Star. Otherwise only the finished goal does. */
  stepStars: boolean
  /** The "Make it smaller" version earns a Green Star. Otherwise it is logged and counts towards Silver, without a star. */
  smallerStars: boolean
  /** Jobs the crew suggests for a day, or null for no suggestion. */
  dailyTarget: number | null
  /** How many goals the crew suggests stretching. */
  stretches: number
  /** Last week's effort needed (with the trend rules) to move up from this tier. */
  up: number | null
  /** Below this effort in the last week, the pace eases from this tier. */
  floor: number | null
  /** What earns a star now, in plain words for the ship log. */
  summary: string
}

export const PACE: Readonly<Record<PaceTier, PaceRules>> = {
  1: {
    tier: 1,
    name: "Finding your sea legs",
    silverEvery: 5,
    stepStars: true,
    smallerStars: true,
    dailyTarget: null,
    stretches: 0,
    up: 20,
    floor: null,
    summary: "Every job and every small step earns a Green Star. The smaller version counts in full.",
  },
  2: {
    tier: 2,
    name: "Steady hand",
    silverEvery: 6,
    stepStars: true,
    smallerStars: true,
    dailyTarget: 4,
    stretches: 1,
    up: 21,
    floor: 7,
    summary: "Every job and every step still earns a Green Star. Silver now comes every 6 goals.",
  },
  3: {
    tier: 3,
    name: "Able crew",
    silverEvery: 7,
    stepStars: false,
    smallerStars: true,
    dailyTarget: 5,
    stretches: 1,
    up: 28,
    floor: 11,
    summary: "A split goal earns its Green Star when every step is done, not for each step. Silver comes every 7 goals.",
  },
  4: {
    tier: 4,
    name: "Bosun",
    silverEvery: 8,
    stepStars: false,
    smallerStars: false,
    dailyTarget: 6,
    stretches: 2,
    up: 36,
    floor: 16,
    summary: "The smaller version is logged and counts towards Silver, but only the usual version, another route or a stretch earns a Green Star. Split goals earn one star when finished. Silver comes every 8 goals.",
  },
  5: {
    tier: 5,
    name: "First mate",
    silverEvery: 10,
    stepStars: false,
    smallerStars: false,
    dailyTarget: 7,
    stretches: 3,
    up: null,
    floor: 22,
    summary: "Only the usual version, another route or a stretch earns a Green Star, and a split goal earns one when finished. Silver comes every 10 goals.",
  },
}

/** Days the player kept the pace gentle, both ends included. No `to` while the switch is on. */
export interface GentleSpan {
  from: LocalDay
  to?: LocalDay
}

/** What the pace is worked out from. */
type Log = Pick<Voyage, "completed" | "day" | "gentle">

export const TREND_DAYS = 7
export const ACTIVE_DAYS_TO_RISE = 5
export const DAYS_BETWEEN_RISES = 14
export const DAYS_BETWEEN_EASES = 3

const ROUTE_EFFORT: Record<Route | "none", number> = { smaller: 0.5, alt: 1, none: 1, stretch: 1.5 }

/** How much a completed job counts towards the trend. */
export const effortOf = (c: Pick<Completion, "route">): number => ROUTE_EFFORT[c.route ?? "none"]

const DAY_MS = 86_400_000
const toNum = (d: LocalDay) => Math.floor(Date.parse(`${d}T12:00:00Z`) / DAY_MS)
const toDay = (n: number): LocalDay => new Date(n * DAY_MS).toISOString().slice(0, 10)

export interface PaceState {
  tier: PaceTier
  /** The day the pace last changed, or null if it never has. */
  changedOn: LocalDay | null
  /** Which way it last changed. */
  direction: "up" | "down" | null
  /** Effort logged in the 7 days before this day. */
  lastWeek: number
  /** Active days in the 7 days before this day. */
  activeDays: number
}

const START: PaceState = { tier: 1, changedOn: null, direction: null, lastWeek: 0, activeDays: 0 }

interface History {
  gentle: GentleSpan[] | undefined
  first: number
  /** Pace for each day from the first logged day, by offset. */
  states: PaceState[]
}

const cache = new WeakMap<Completion[], History>()

/** Replay every day from the first logged job to `until`, inclusive. Cached per completions list. */
function history(completed: Completion[], gentle: GentleSpan[] | undefined, until: number): History {
  const known = cache.get(completed)
  if (known && known.gentle === gentle && known.first + known.states.length - 1 >= until) return known
  if (!completed.length) return { gentle, first: until, states: [START] }

  const effort = new Map<number, number>()
  let first = Infinity
  for (const c of completed) {
    const n = toNum(c.day)
    first = Math.min(first, n)
    until = Math.max(until, n + 1)
    effort.set(n, (effort.get(n) ?? 0) + effortOf(c))
  }
  const e = (n: number) => effort.get(n) ?? 0
  const kept = (gentle ?? []).map((g) => [toNum(g.from), g.to ? toNum(g.to) : Infinity])
  const states: PaceState[] = []
  let s: PaceState = START
  let changed = first
  for (let d = first; d <= until; d++) {
    let last = 0
    let prev = 0
    let active = 0
    for (let k = 1; k <= TREND_DAYS; k++) {
      last += e(d - k)
      prev += e(d - k - TREND_DAYS)
      if (e(d - k) > 0) active++
    }
    if (kept.some(([from, to]) => d >= from && d <= to)) {
      s = { ...START, lastWeek: last, activeDays: active }
      changed = d
      states.push(s)
      continue
    }
    const rules = PACE[s.tier]
    let tier = s.tier
    if (
      rules.up !== null &&
      d - changed >= DAYS_BETWEEN_RISES &&
      active >= ACTIVE_DAYS_TO_RISE &&
      last >= rules.up &&
      prev >= rules.up * 0.75 &&
      last >= prev * 0.9
    ) {
      tier = (s.tier + 1) as PaceTier
    } else if (rules.floor !== null && d - changed >= DAYS_BETWEEN_EASES && last < rules.floor) {
      tier = (s.tier - 1) as PaceTier
    }
    if (tier !== s.tier) {
      s = { tier, changedOn: toDay(d), direction: tier > s.tier ? "up" : "down", lastWeek: last, activeDays: active }
      changed = d
    } else {
      s = { ...s, lastWeek: last, activeDays: active }
    }
    states.push(s)
  }
  const h = { gentle, first, states }
  cache.set(completed, h)
  return h
}

/** The crew's pace on `day` (defaults to the voyage's current day). */
export function paceOn(v: Log, day: LocalDay = v.day): PaceState {
  const n = toNum(day)
  const h = history(v.completed, v.gentle, n)
  if (n < h.first) return START
  return h.states[n - h.first] ?? START
}

export const paceRules = (v: Log, day: LocalDay = v.day): PaceRules => PACE[paceOn(v, day).tier]

/** Does finishing this goal (or one step of it) earn a Green Star at today's pace? */
export function earnsStar(v: Voyage, goal: Goal, step: boolean): boolean {
  const rules = paceRules(v)
  if (step) return rules.stepStars && (rules.smallerStars || goal.route !== "smaller")
  if ((goal.steps ?? []).length && rules.stepStars) return false // its steps already earned theirs
  return rules.smallerStars || goal.route !== "smaller"
}

// ── Suggestions ─────────────────────────────────────────────────────────

export interface PaceSuggestion {
  rules: PaceRules
  /** Jobs the crew suggests for today, or null. */
  target: number | null
  /** Jobs already logged today. */
  doneToday: number
  /** Goals the crew suggests trying as a stretch today. */
  stretch: GoalId[]
  /** The list is shorter than the crew's suggestion: suggest adding a job. */
  addOne: boolean
  /** The pace eased since the player last logged a job. */
  eased: boolean
}

/** Default goals and crew quests have a stretch version. The player's own goals and renamed goals do not. */
const hasStretch = (g: Goal) => !g.label && !String(g.id).startsWith("own-")

/**
 * What the crew suggests today: how many jobs, which goals to stretch (ones
 * logged on 3 or more of the last 7 days at the usual size), and whether to
 * add a job. Suggestions only; nothing is lost by ignoring them.
 */
export function paceSuggestion(v: Voyage): PaceSuggestion {
  const state = paceOn(v)
  const rules = PACE[state.tier]
  const today = v.completed.filter((c) => c.day === v.day)
  const done = new Set(today.map((c) => c.goal))
  const since = toDay(toNum(v.day) - TREND_DAYS)
  const recent = v.completed.filter((c) => c.day >= since && c.day < v.day)
  const count = (id: GoalId) => recent.filter((c) => c.goal === id && c.route !== "smaller").length
  const stretch = v.goals
    .filter((g) => hasStretch(g) && g.route !== "stretch" && !done.has(g.id) && !(g.steps ?? []).length && count(g.id) >= 3)
    .sort((a, b) => count(b.id) - count(a.id))
    .slice(0, rules.stretches)
    .map((g) => g.id)
  const last = v.completed.reduce<LocalDay | null>((d, c) => (d === null || c.day > d ? c.day : d), null)
  return {
    rules,
    target: rules.dailyTarget,
    doneToday: today.length,
    stretch,
    addOne: rules.dailyTarget !== null && v.goals.length < rules.dailyTarget,
    eased: state.direction === "down" && state.changedOn !== null && (last === null || state.changedOn > last),
  }
}

/** The pace rose since the player last logged a job: time for the crew to say so. */
export function paceRoseSinceLastJob(v: Voyage, today: LocalDay): PaceTier | null {
  const state = paceOn(v, today)
  if (state.direction !== "up" || !state.changedOn) return null
  const last = v.completed.reduce((d, c) => (c.day > d ? c.day : d), "")
  return state.changedOn > last ? state.tier : null
}

// ── What the crew says ──────────────────────────────────────────────────

type Said = { speaker: string; text: string }
const say = (speaker: string, text: string): Said => ({ speaker, text })

/**
 * One extra line after each logged job, chosen in turn. The starting pace
 * adds nothing: the crew's usual scenes are the gentle welcome. From there
 * the crew ask a little more each tier: a stretch, then a feeling, then the
 * reason, then the version of you who'll be glad tomorrow. Never generic
 * praise, never a scolding.
 */
export const PACE_LINES: Readonly<Record<PaceTier, ReadonlyArray<Said>>> = {
  1: [],
  2: [
    say("Captain Otto", "Logged. Tomorrow, try that one a notch bigger. I think you’ve got the legs for it."),
    say("Roger", "Recorded. I have also recorded that you made it look easy. Noted for future planning."),
    say("Mike", "Dude, that used to be a whole thing for you. Now it’s just a thing."),
    say("Lord Edworthy", "Most satisfactory. I wonder whether you might permit yourself one more item today."),
    say("Bob", "That was easy for you, wasn’t it? So why don’t you do a harder one?"),
    say("Dan", "You and a small job made a habit. A habit and a stretch make a sail."),
  ],
  3: [
    say("Roger", "Logged. Before you move on: how did that feel? I don’t need the answer. You do."),
    say("Captain Otto", "Good. Now tell yourself why you did it. Out loud, if the cat’s not listening."),
    say("Mike", "Okay, real talk. What was the hard part? Name it, then it’s smaller tomorrow."),
    say("Death", "That one mattered to you. I could tell. Let yourself notice it for a moment before the next."),
    say("Dan", "One job done, one feeling found. Which feeling? Pick one. Even ‘meh’ counts."),
    say("Lord Edworthy", "I shall need more than a tick for the minutes, I’m afraid. A word on how it went, at least to yourself."),
    say("Bob", "Did you do it because you wanted to, or because the list said so? Both are fine. Which was it?"),
  ],
  4: [
    say("Captain Otto", "Logged. That’s the floor now, not the ceiling. What’s the stretch you’ve been walking past?"),
    say("Roger", "Recorded. The smaller version no longer earns a star at this pace. You are capable of the full one. I have the data."),
    say("Mike", "Dude. You’re not the person who needed the tiny version any more. Act like it. Gently. But act like it."),
    say("Lord Edworthy", "Splendidly dispatched. Now: the item you’ve been avoiding. You know the one. I can see it on your face."),
    say("Death", "You can carry more than you think now. Choose the thing you’d be glad to have done, not the easy one."),
    say("Robert", "No shortcut spells at this level. I took them away. You don’t need them."),
    say("Bob", "If you can do the big one, why are you doing the small one?"),
  ],
  5: [
    say("Captain Otto", "Logged, first mate. I expect you to steer today, not just keep up. Where are we going?"),
    say("Roger", "Recorded. At this pace I log what you did and what it cost you. Be honest with yourself about both."),
    say("Death", "You’ve built something steady. Tell someone what it’s meant to you. That’s the next stretch."),
    say("Mike", "Okay, so you’re basically crew who checks on the crew now. Who did you help today? Including you."),
    say("Lord Edworthy", "A first mate finishes the dull thing properly and then asks what the ship needs. What does it need?"),
    say("Dan", "You and the habit are one thing now. The habit and someone else would make a third. Who could join you?"),
    say("Bob", "You know what you should do next. Why are you waiting for me to ask?"),
  ],
}

/** The crew's line for the n-th logged job at this pace (n from 0), or null at the starting pace. */
export function paceLine(tier: PaceTier, n: number): Said | null {
  const lines = PACE_LINES[tier]
  return lines.length ? lines[((Math.floor(n) % lines.length) + lines.length) % lines.length] : null
}

/** When the crew raise the pace. Each tells the player plainly what changes. */
export const PACE_RISE_LINES: Readonly<Record<Exclude<PaceTier, 1>, ReadonlyArray<Said>>> = {
  2: [
    say("Captain Otto", "I’ve watched the log for two weeks. You’re not finding your sea legs any more. You’ve found them."),
    say("Roger", "Adjusting the pace. Silver Stars now need 6 goals. Every job and step still earns its Green Star."),
    say("Mike", "And we’re gonna start suggesting stuff. Bigger stuff. Sorry. Not sorry."),
  ],
  3: [
    say("Captain Otto", "Able crew. That’s what the log says, and the log doesn’t flatter."),
    say("Roger", "New pace: split goals earn one Green Star when every step is done. Silver needs 7 goals."),
    say("Death", "We’ll be asking how things feel, too. Not to pry. Because you’re ready to notice."),
  ],
  4: [
    say("Captain Otto", "Bosun. You run the deck now. I’m going to expect more of you, because you’ve shown me more."),
    say("Roger", "New pace: the smaller version is logged and counts towards Silver, but earns no Green Star. Silver needs 8 goals."),
    say("Bob", "You don’t need the tiny version. Did you know that?"),
    say("Mike", "If a day goes sideways, the pace eases by itself. Nobody’s keeping score of the bad days. Just the stars."),
  ],
  5: [
    say("Captain Otto", "First mate. I’ve not said that to anyone since the duck."),
    say("Roger", "Highest pace: Silver needs 10 goals, and only the full versions earn Green Stars. The crew will expect you to steer."),
    say("Lord Edworthy", "I have had a new chair made for you on the bridge. It is slightly less comfortable than mine. Tradition."),
  ],
}
