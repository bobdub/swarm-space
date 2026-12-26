/**
 * The Raven · the star book (Voyage 2).
 *
 * Kept in the chest in the control room until the brass key opens it. Every
 * star the player has ever earned, sorted onto the design book's charts
 * (First Steps, Shipshape, Galley, Miles Travelled, Promises Kept, Friends
 * Aboard, First Poems, your own heading, Silver Stars) and searchable by
 * job, date, crew member, chart, colour or star rank. Pages never run out and nothing
 * on them can be lost.
 *
 * Private: built only from the save on this device. Pure, so it ports as-is.
 */
import { COMPANY_GOAL, COMPANY_LABEL } from "./company"
import { giverFor } from "./crew"
import { catalogueQuest, type LifeArea } from "./questCatalogue"
import { DEFAULT_GOALS, labelFor, rankLabel, type GoalId, type Rank, type StarColour, type Voyage } from "./voyage"

export type ChartId = "first-steps" | "shipshape" | "galley" | "miles" | "promises" | "friends" | "poems" | "own" | "silver"

export interface Chart {
  id: ChartId
  title: string
  /** What goes on it, in a few words. */
  about: string
}

/** In the order the book shows them. */
export const CHARTS: readonly Chart[] = [
  { id: "first-steps", title: "First Steps", about: "getting up and resting" },
  { id: "shipshape", title: "Shipshape", about: "looking after yourself and your home" },
  { id: "galley", title: "Galley", about: "food, drink and the kitchen" },
  { id: "miles", title: "Miles Travelled", about: "moving about" },
  { id: "promises", title: "Promises Kept", about: "work, plans and reminders" },
  { id: "friends", title: "Friends Aboard", about: "greetings, company and kind lines" },
  { id: "poems", title: "First Poems", about: "noticing, songs and good things" },
  { id: "own", title: "Your own heading", about: "goals you added yourself" },
  { id: "silver", title: "Silver Stars", about: "every practice milestone" },
]

const AREA_CHART: Record<LifeArea, ChartId> = {
  rest: "first-steps",
  care: "shipshape",
  home: "shipshape",
  food: "galley",
  movement: "miles",
  work: "promises",
  connection: "friends",
  creative: "poems",
}

const DEFAULT_CHART: Record<string, ChartId> = { bed: "first-steps", wash: "shipshape", galley: "galley", work: "promises", greeting: "friends", [COMPANY_GOAL]: "friends" }

/** Which chart a goal's stars go on. */
export function chartFor(id: GoalId): ChartId {
  const q = catalogueQuest(id)
  if (q) return AREA_CHART[q.area]
  return DEFAULT_CHART[id] ?? "own"
}

export interface StarEntry {
  /** The star's unique source, for keys. */
  source: string
  colour: StarColour
  /** What it was for, in the player's current wording where the goal is still on the list. */
  label: string
  /** The small job, for a step of a split goal. */
  step: string | null
  /** "YYYY-MM-DD", or null for a Silver Star. */
  day: string | null
  /** Who gave the job. */
  giver: string | null
  /** How hard the player said it was that day, if they did. */
  rank: Rank | null
}

export interface StarPage {
  chart: Chart
  entries: StarEntry[]
}

const COLOUR_NAME: Record<StarColour, string> = { green: "Green", silver: "Silver", gold: "Gold" }

function goalLabel(v: Voyage, id: GoalId): string {
  if (id === COMPANY_GOAL) return COMPANY_LABEL
  const g = v.goals.find((x) => x.id === id)
  if (g) return labelFor(g)
  if (DEFAULT_GOALS.some((d) => d.id === id) || catalogueQuest(id)) return labelFor({ id })
  return "A goal of your own, since taken off the list"
}

/** Every star, newest first, on its chart. Charts with no stars are left out. */
export function starBook(v: Voyage): StarPage[] {
  const byChart = new Map<ChartId, StarEntry[]>()
  for (const s of [...v.stars].reverse()) {
    let chart: ChartId
    let entry: StarEntry
    if (!s.occurrence) {
      chart = "silver"
      entry = { source: s.source, colour: s.colour, label: `Silver Star ${s.source.split(":")[1] ?? ""}`.trim(), step: null, day: null, giver: "Botty", rank: null }
    } else {
      const day = s.occurrence.slice(0, 10)
      const goal = s.occurrence.slice(11)
      const step = s.source.length > s.occurrence.length ? s.source.slice(s.occurrence.length + 1) : null
      chart = chartFor(goal)
      entry = { source: s.source, colour: s.colour, label: goalLabel(v, goal), step, day, giver: goal === COMPANY_GOAL ? "Mike" : giverFor(goal), rank: s.rank ?? null }
    }
    byChart.set(chart, [...(byChart.get(chart) ?? []), entry])
  }
  return CHARTS.filter((c) => byChart.has(c.id)).map((chart) => ({ chart, entries: byChart.get(chart.id)! }))
}

/** The text a search looks through for one entry. */
const haystack = (page: StarPage, e: StarEntry) => [page.chart.title, e.label, e.step ?? "", e.day ?? "", e.giver ?? "", COLOUR_NAME[e.colour], e.rank ? rankLabel(e.rank) : ""].join(" ").toLowerCase()

/**
 * Search by job, date ("2026-12" finds a month), crew member, chart, colour
 * or star rank ("hard"). Every word must match. An empty search returns the whole book.
 */
export function searchStarBook(pages: StarPage[], query: string): StarPage[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return pages
  return pages
    .map((p) => ({ ...p, entries: p.entries.filter((e) => words.every((w) => haystack(p, e).includes(w))) }))
    .filter((p) => p.entries.length)
}

/** "One star", "12 stars". */
export const starCount = (n: number) => `${n === 1 ? "One" : n} ${n === 1 ? "star" : "stars"}`

export const colourName = (c: StarColour) => COLOUR_NAME[c]
