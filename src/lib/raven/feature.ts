/// <reference types="vite/client" />
/**
 * The Raven · reversible feature switch.
 *
 * The game is on unless one of these turns it off:
 * - build time: `VITE_RAVEN=off` (or the older `VITE_RAVEN_LOG=off`) removes the
 *   ship log route and the dock from the build's behaviour;
 * - this browser: open any page with `?raven=off` (remembered) and `?raven=on`
 *   to undo. Saves are never touched by the switch, so turning it back on
 *   restores every star.
 *
 * Swarm Space can replace `ravenEnabled` with its own flag service.
 */
const KEY = "raven.feature"

const buildOff = () => import.meta.env.VITE_RAVEN === "off" || import.meta.env.VITE_RAVEN_LOG === "off"

export function ravenEnabled(search: string = typeof location === "undefined" ? "" : location.search): boolean {
  if (buildOff()) return false
  try {
    const q = new URLSearchParams(search).get("raven")
    if (q === "off") localStorage.setItem(KEY, "off")
    if (q === "on") localStorage.removeItem(KEY)
    return localStorage.getItem(KEY) !== "off"
  } catch {
    return true
  }
}
