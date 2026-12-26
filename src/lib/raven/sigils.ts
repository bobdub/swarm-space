/**
 * The Raven · living sigils (Voyage 2).
 *
 * One small mark for each part of life, drawn a line at a time as the player
 * does things in it. Lines come from different days, so doing a lot at once
 * draws no faster, and a finished line never fades. Worked out from the log on
 * every read: nothing extra is saved, and there is no total or comparison.
 */
import { CHARTS, chartFor, type Chart, type ChartId } from "./starBook"
import type { LocalDay, Voyage } from "./voyage"

/** Different days that bring each line. */
export const SIGIL_DAYS = [1, 3, 7, 14, 30, 60] as const

type SigilId = Exclude<ChartId, "silver">

/** Six strokes each, in a 24 by 24 box, in the order they appear. */
export const SIGIL_LINES: Readonly<Record<SigilId, readonly string[]>> = {
  // A sun coming up
  "first-steps": ["M3 18h18", "M7 18a5 5 0 0 1 10 0", "M12 10V5", "M6.5 12.5 3.5 9.5", "M17.5 12.5l3-3", "M9 21h6"],
  // A drop of water, and a clean shine
  shipshape: ["M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11", "M9 14a3 3 0 0 0 3 3", "M4 4v4M2 6h4", "M20 4v4M18 6h4", "M4 22h16", "M12 8v2"],
  // A bowl, steaming
  galley: ["M4 12h16", "M5 12a7 7 0 0 0 14 0", "M12 9.5c-1.5-2 1.5-3.5 0-6", "M8 9.5c-1.5-2 1.5-3.5 0-6", "M16 9.5c-1.5-2 1.5-3.5 0-6", "M8 21.5h8"],
  // A winding road and somewhere to go
  miles: ["M4 21c8 0 2-8 8-8s2-7 8-7", "M17 3l3.5 3L17 9", "M3 14h5", "M15 18h6", "M5 4l2 4 2-4", "M12 21h3"],
  // A compass
  promises: ["M12 4a8 8 0 1 0 .01 0", "M12 7l2 5-2 5-2-5z", "M12 1v2", "M12 21v2", "M1 12h2", "M21 12h2"],
  // Two circles that overlap
  friends: ["M9 8a5 5 0 1 0 .01 0", "M15 8a5 5 0 1 0 .01 0", "M12 2v3", "M6 3l1 2.5", "M18 3l-1 2.5", "M5 21h14"],
  // A flower
  poems: ["M12 22V11", "M12 11c-3-2-3-6 0-8 3 2 3 6 0 8", "M12 11c-4 1-7-1-7-4 4-1 7 1 7 4", "M12 11c4 1 7-1 7-4-4-1-7 1-7 4", "M12 18c-2-2-4-2-6-1 1 2 4 3 6 1", "M12 20c2-2 4-2 6-1-1 2-4 3-6 1"],
  // A star with your own rays
  own: ["M12 4l2.2 5.8L20 12l-5.8 2.2L12 20l-2.2-5.8L4 12l5.8-2.2z", "M12 10.5v3M10.5 12h3", "M4 4l2.5 2.5", "M20 4l-2.5 2.5", "M4 20l2.5-2.5", "M20 20l-2.5-2.5"],
}

export interface Sigil {
  chart: Chart
  /** Different days with something done in this part of life. */
  days: number
  /** How many of the six lines are drawn. */
  lines: number
  /** Something was added today, so the newest line glows. */
  today: boolean
}

/** Every part of life the player has done something in, in the star book's order. */
export function sigils(v: Voyage): Sigil[] {
  const days = new Map<ChartId, Set<LocalDay>>()
  for (const c of v.completed) {
    const id = chartFor(c.goal)
    days.set(id, (days.get(id) ?? new Set()).add(c.day))
  }
  return CHARTS.filter((c) => days.has(c.id)).map((chart) => {
    const d = days.get(chart.id)!
    return { chart, days: d.size, lines: SIGIL_DAYS.filter((n) => d.size >= n).length, today: d.has(v.day) }
  })
}
