/**
 * The Raven · stars, milestones and simulated rewards (Voyage 1, task 2).
 *
 * Counting rules only. Pure, serialisable and framework-free. Simulated
 * rewards are derived from the stars on the chart: nothing here holds, sends
 * or converts a balance, and nothing is ever paid out retrospectively.
 *
 * Only type imports from voyage.ts, so voyage.ts can call into this file
 * without an import cycle.
 */
import type { LocalDay, Star, Voyage } from "./voyage"
import { PACE, paceOn } from "./pace"

/**
 * Distinct completed goal occurrences for one Silver Star at the starting
 * pace. The crew's pace (pace.ts) raises it as a genuine trend builds.
 */
export const MILESTONE_SIZE = PACE[1].silverEvery

export interface Progress {
  /** Distinct completed parent occurrences. Steps, ranks and repeats never add to this. */
  goals: number
  /** Silver milestones reached. */
  milestones: number
  /** Goals logged towards the next milestone. */
  remainder: number
}

interface Walk extends Progress {
  /** Goals the Silver Star in progress needs, or null when none is under way. */
  size: number | null
  /** The occurrence that brought each Silver Star, in order. */
  reachedBy: string[]
}

/**
 * Count goals into Silver Stars in the order they were logged. Each Silver
 * Star needs the pace's `silverEvery` on the day its first goal was logged;
 * if the pace eases before it is reached, the easier count applies at once,
 * and a harder pace waits for the next Silver Star. Past Silver Stars never
 * change, because a day's pace depends only on the days before it.
 */
function walk(v: Pick<Voyage, "completed" | "day" | "gentle">): Walk {
  const seen = new Set<string>()
  let goals = 0
  let milestones = 0
  let remainder = 0
  let size: number | null = null
  const reachedBy: string[] = []
  for (const c of v.completed) {
    if (seen.has(c.occurrence)) continue
    seen.add(c.occurrence)
    goals++
    remainder++
    const now = PACE[paceOn(v, c.day).tier].silverEvery
    size = size === null ? now : Math.min(size, now)
    if (remainder >= size) {
      milestones++
      reachedBy.push(c.occurrence)
      remainder = 0
      size = null
    }
  }
  return { goals, milestones, remainder, size, reachedBy }
}

export function progress(v: Pick<Voyage, "completed" | "day" | "gentle">): Progress {
  const { goals, milestones, remainder } = walk(v)
  return { goals, milestones, remainder }
}

/** The day each Silver Star was reached, in order. */
export const silverDays = (v: Pick<Voyage, "completed" | "day" | "gentle">): LocalDay[] => walk(v).reachedBy.map((o) => o.slice(0, 10))

/** Goals the next Silver Star needs in all, at today's pace. Always more than the goals already logged towards it. */
export function silverTarget(v: Pick<Voyage, "completed" | "day" | "gentle">): number {
  const { remainder, size } = walk(v)
  const today = PACE[paceOn(v).tier].silverEvery
  return Math.max(remainder + 1, size === null ? today : Math.min(size, today))
}

export const milestoneSource = (n: number) => `milestone:${n}`

/**
 * Add one Silver Star for each milestone reached that is not on the chart yet.
 * Each milestone has a unique source, so it is offered exactly once, however
 * often this runs. Returns the same object when nothing changes.
 */
export function awardMilestones(v: Voyage): Voyage {
  const { milestones } = progress(v)
  const have = new Set(v.stars.map((s) => s.source))
  const add: Star[] = []
  for (let n = 1; n <= milestones; n++) {
    const source = milestoneSource(n)
    if (!have.has(source)) add.push({ source, colour: "silver", occurrence: null })
  }
  return add.length ? { ...v, stars: [...v.stars, ...add] } : v
}

export const PRACTICE_REWARD_LABEL = "Practice reward · 1 demo token · no value"

/** A simulated award. It has no value, never touches a real balance and is never converted. */
export interface PracticeReward {
  /** The Silver Star source that unlocked it, e.g. "milestone:1". */
  source: string
  label: typeof PRACTICE_REWARD_LABEL
  amount: 1
  unit: "demo token"
  simulated: true
}

/** One practice reward per Silver Star, derived on read so it cannot be duplicated. */
export function practiceRewards(v: Voyage): PracticeReward[] {
  return v.stars
    .filter((s) => s.colour === "silver" && s.source.startsWith("milestone:"))
    .map((s) => ({ source: s.source, label: PRACTICE_REWARD_LABEL, amount: 1, unit: "demo token", simulated: true }))
}

/** What one logged goal brought: its own stars (one per step if it was split) and any Silver Star it completed. */
export interface GoalReward {
  stars: Star[]
  /** True when this goal was the one that brought a Silver Star, and so a practice reward. */
  silver: boolean
}

export function rewardFor(v: Voyage, occurrence: string): GoalReward {
  const n = walk(v).reachedBy.indexOf(occurrence) + 1
  return {
    stars: v.stars.filter((s) => s.occurrence === occurrence),
    silver: n > 0 && v.stars.some((s) => s.source === milestoneSource(n)),
  }
}
