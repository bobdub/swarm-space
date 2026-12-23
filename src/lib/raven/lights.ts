/**
 * The Raven · passing a light to one crewmate, simulated.
 *
 * In Swarm Space a light would go straight to a person the player is already
 * connected with, over the mesh. There is no mesh here, so this file stands
 * in for it: four fictional crewmates, and a letterbox for each in this
 * browser's own storage. Open the game with `?member=fern` to be Fern and
 * find the lantern in their cabin. Nothing leaves the browser.
 *
 * A light carries a line, the sender's name and nothing else.
 */
import { MAX_LIGHT_LINE, type Lantern } from "./sky"
import type { LocalDay } from "./voyage"

export interface Crewmate {
  /** Also their `?member=` name. */
  id: string
  name: string
}

/** Fictional people for testing. When porting, use the player's own connections instead. */
export const CREWMATES: readonly Crewmate[] = [
  { id: "fern", name: "Fern" },
  { id: "moss", name: "Moss" },
  { id: "juniper", name: "Juniper" },
  { id: "wren", name: "Wren" },
]

export const crewmateName = (id: string) => CREWMATES.find((c) => c.id === id)?.name ?? id

/** The id a player goes by with crewmates when they opened the game without `?member=`. */
export const NAMELESS = "crewmate"

/** A crewmate's name, for company. */
export const companyMateName = (id: string) => (id === NAMELESS ? "Crewmate" : crewmateName(id))

/** Lines to pick from. The player can write their own instead. */
export const LIGHT_LINES: readonly string[] = [
  "You stayed while I got started.",
  "Saw this out of the window and thought of you.",
  "No need to answer. The lamp stays on by itself.",
]

/** The short name in a stand-in member id, or null for the browser's own random one. */
export const memberName = (owner: string | null): string | null => (owner?.startsWith("test:") ? owner.slice(5) : null)

const box = (id: string) => `raven.sim.lights.${id.toLowerCase()}`

const isLantern = (x: unknown): x is Lantern => {
  const l = x as Lantern
  return !!l && typeof l === "object" && [l.id, l.from, l.line, l.day].every((s) => typeof s === "string" && s) && l.line.length <= MAX_LIGHT_LINE
}

/** The lights waiting for someone. */
export function waitingLights(id: string): Lantern[] {
  try {
    const raw = JSON.parse(localStorage.getItem(box(id)) ?? "[]") as unknown
    return Array.isArray(raw) ? raw.filter(isLantern) : []
  } catch {
    return []
  }
}

export function postLight(to: string, from: string | null, line: string, day: LocalDay): void {
  const sender = from ? crewmateName(from.toLowerCase()) : "a crewmate"
  const light: Lantern = { id: crypto.randomUUID(), from: sender, line: line.trim().slice(0, MAX_LIGHT_LINE), day }
  try {
    localStorage.setItem(box(to), JSON.stringify([...waitingLights(to), light]))
  } catch {
    // Storage refused: the light is lost, as one can be on a real network. The sender still has their record of it.
  }
}

export function emptyLetterbox(id: string): void {
  try {
    localStorage.removeItem(box(id))
  } catch {
    // Nothing to clear.
  }
}
