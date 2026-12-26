/**
 * The Raven · presentation preferences (crew dialogue and motion).
 *
 * Not private game data: just a few switches, kept in this browser's local
 * storage and shared by the ship log and the cabin. Reduced-motion systems
 * start with motion off.
 */
import { useSyncExternalStore } from "react"
import { DEFAULT_PREFS, type CrewPrefs } from "./crew"

const KEY = "raven.prefs"
const listeners = new Set<() => void>()

const systemReducedMotion = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches

function read(): CrewPrefs {
  const base = { ...DEFAULT_PREFS, motion: !systemReducedMotion() }
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return base
    const p = JSON.parse(raw) as Partial<CrewPrefs>
    return { dialogue: typeof p.dialogue === "boolean" ? p.dialogue : base.dialogue, motion: typeof p.motion === "boolean" ? p.motion : base.motion, ship: p.ship !== false, quiet: p.quiet === true }
  } catch {
    return base
  }
}

let current: CrewPrefs | null = null

export function getPrefs(): CrewPrefs {
  return (current ??= read())
}

export function setPrefs(patch: Partial<CrewPrefs>): void {
  current = { ...getPrefs(), ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    // Storage refused: the switch still works for this visit.
  }
  listeners.forEach((fn) => fn())
}

/** Test helper. */
export function resetPrefs(): void {
  current = null
}

export function usePrefs(): [CrewPrefs, (patch: Partial<CrewPrefs>) => void] {
  const prefs = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    getPrefs,
    getPrefs,
  )
  return [prefs, setPrefs]
}
