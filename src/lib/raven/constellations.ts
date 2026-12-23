/**
 * The Raven · a player's own sky, read back from the save.
 *
 * Works out each constellation's stars, the part of life most of them came
 * from, the names Captain Otto offers, its legend and its hint for Swarm
 * Space's star hunt. Private: only a light ever leaves the device, and it
 * carries a line and a name, never anything from here.
 */
import type { Line } from "./crew"
import { ALL_LEGENDS, LEGENDS, type Legend, type SkyArea } from "./legends"
import { CHARTS, chartFor } from "./starBook"
import type { SkyEntry } from "./sky"
import type { Star, Voyage } from "./voyage"

export interface Constellation extends SkyEntry {
  /** 1 for the first. */
  number: number
  stars: Star[]
  area: SkyArea
  /** The name to show: the player's, or Captain Otto's first idea until they choose. */
  title: string
  /** The story and shape that go with it. */
  told: Legend
  /** The names Captain Otto offers, his first idea first. */
  ideas: { name: string; legend: Legend }[]
}

const goalOf = (s: Star) => s.occurrence!.slice(11)

/**
 * The part of life most of the stars came from. When several tie, as they do
 * for someone who does the same few things each morning, the one that has
 * named the fewest constellations so far goes first.
 */
function areaOf(stars: Star[], before: SkyArea[]): SkyArea {
  const count = new Map<SkyArea, number>()
  for (const s of stars) {
    if (!s.occurrence) continue
    const area = chartFor(goalOf(s)) as SkyArea
    count.set(area, (count.get(area) ?? 0) + 1)
  }
  const used = (a: SkyArea) => before.filter((b) => b === a).length
  const areas = [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)! || used(a) - used(b))
  return areas[0] ?? "own"
}

const ORDINALS = ["", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"]

/** "The Kettle", then "The Second Kettle" when the first is already up there. */
function freshName(name: string, taken: string[]): string {
  if (!taken.includes(name)) return name
  const rest = name.replace(/^The /, "")
  for (let n = 1; ; n++) {
    const next = ORDINALS[n] ? `The ${ORDINALS[n]} ${rest}` : `${name} ${n + 1}`
    if (!taken.includes(next)) return next
  }
}

const cache = new WeakMap<object, Constellation[]>()

/** The player's constellations, oldest first. */
export function constellations(v: Voyage): Constellation[] {
  if (!v.sky?.length) return []
  const known = cache.get(v)
  if (known) return known
  const out: Constellation[] = []
  let from = 0
  for (const entry of v.sky) {
    const to = v.stars.findIndex((s) => s.source === entry.until) + 1
    const stars = v.stars.slice(from, to)
    from = to
    const area = areaOf(stars, out.map((c) => c.area))
    // Start from the day it formed, so two players rarely hear the same legend first.
    const options = LEGENDS[area]
    const start = Math.floor(Date.parse(`${entry.day}T12:00:00Z`) / 86_400_000) + out.filter((c) => c.area === area).length
    const taken = out.map((c) => c.title)
    const ideas = options.map((_, i) => options[(start + i) % options.length]).map((legend) => ({ name: freshName(legend.name, taken), legend }))
    // Offer a legend nobody aboard has told this player yet, if there is one.
    const told = new Set(out.map((c) => c.told.id))
    ideas.sort((a, b) => Number(told.has(a.legend.id)) - Number(told.has(b.legend.id)))
    out.push({
      ...entry,
      number: out.length + 1,
      stars,
      area,
      title: entry.name ?? ideas[0].name,
      told: ALL_LEGENDS.find((l) => l.id === entry.legend) ?? ideas[0].legend,
      ideas,
    })
  }
  cache.set(v, out)
  return out
}

/** The oldest constellation still waiting for a name. It can wait as long as it likes. */
export const unnamed = (v: Voyage): Constellation | null => constellations(v).find((c) => !c.name) ?? null

/** Where most of a constellation's stars came from, in words. */
export const areaAbout = (area: SkyArea): string => CHARTS.find((c) => c.id === area)!.about

/** What Captain Otto and the crew say when one forms, used in turn. */
export const FORMING_LINES: readonly (readonly Line[])[] = [
  [
    { speaker: "Roger", text: "The chart is empty. The stars have left through the window." },
    { speaker: "Captain Otto", text: "They haven’t left. They’ve joined up. Come and see the shape of it." },
    { speaker: "Captain Otto", text: "It wants a name. I’ve a few ideas, but it’s your sky." },
  ],
  [
    { speaker: "Bob", text: "Why is the window bigger?" },
    { speaker: "Roger", text: "The window is the same. There is more in it." },
    { speaker: "Captain Otto", text: "A new one, then. I’ve sharpened the naming pencil." },
  ],
  [
    { speaker: "Captain Otto", text: "Hold the wheel, Mike. There’s a shape out there that wasn’t there yesterday." },
    { speaker: "Mike", text: "Dude. It’s been turning up one star at a time. Nobody said." },
    { speaker: "Captain Otto", text: "What shall we call it?" },
  ],
]

/** What Captain Otto writes down once it has a name. */
export const namedLine = (name: string): Line => ({ speaker: "Captain Otto", text: `“${name}.” In ink.` })

/** Swarm Space's own sky figures. A constellation points to one of them in turn. */
const HUNT: readonly { figure: string; line: Line }[] = [
  { figure: "the Cat", line: { speaker: "Bob", text: "There’s a cat in the village’s sky too. Look for the eye. She’ll already be looking at you." } },
  { figure: "the Dragon", line: { speaker: "Mike", text: "There’s a dragon up over the village, dude. Find the crown first. The rest of her’s behind it." } },
  { figure: "the Pirate Ship", line: { speaker: "Captain Otto", text: "There’s a ship in the village’s sky. Start with the lookout, right at the top of the mast." } },
  { figure: "the Flask", line: { speaker: "Lord Edworthy", text: "Someone has left a flask in the sky above the village. Look for the spark getting out of it." } },
]

/** The star-hunt hint that comes with a constellation. */
export const huntHint = (c: Pick<Constellation, "number">) => HUNT[(c.number - 1) % HUNT.length]
