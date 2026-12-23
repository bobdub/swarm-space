/**
 * The Raven · glue the ship log and the cabin share: the stand-in member,
 * their saved voyage, and a new day when the player comes back to the tab.
 */
import { useCallback, useEffect, useMemo } from "react"
import { CREWMATES, emptyLetterbox, memberName, postLight, waitingLights, type Crewmate } from "./lights"
import { standInOwner, useVoyage, type UseVoyage } from "./useVoyage"
import { applyAction, localDay, rollDay, type VoyageAction } from "./voyage"

export interface ShipLog extends UseVoyage {
  /** The people this player could pass a light to. */
  crewmates: readonly Crewmate[]
}

export function useShipLog(): ShipLog {
  const owner = useMemo(() => standInOwner(), [])
  const state = useVoyage(owner)
  const { refreshDay } = state
  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && refreshDay()
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", refreshDay)
    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", refreshDay)
    }
  }, [refreshDay])

  // Lights, simulated: post one when it is sent, and hang up any that are waiting (lights.ts).
  const me = memberName(owner)
  const { voyage, status, dispatch: change } = state
  const dispatch = useCallback(
    (action: VoyageAction) => {
      if (action.type === "sendLight" && voyage) {
        const now = rollDay(voyage, localDay(new Date()))
        if (applyAction(now, action) !== now) postLight(action.to, me, action.line, now.day)
      }
      change(action)
    },
    [voyage, change, me],
  )
  useEffect(() => {
    if (status !== "ready" || !me) return
    const waiting = waitingLights(me)
    if (!waiting.length) return
    waiting.forEach((lantern) => change({ type: "hangLantern", lantern }))
    emptyLetterbox(me)
  }, [status, me, change])

  const crewmates = useMemo(() => CREWMATES.filter((c) => c.id !== me?.toLowerCase()), [me])
  return { ...state, dispatch, crewmates }
}

/** Plain words for every storage state, for both views. */
export function statusMessage(s: Pick<UseVoyage, "status" | "error">): string | null {
  switch (s.status) {
    case "loading":
      return "Opening your ship log…"
    case "locked":
      return "Your saved voyage is locked on this device, so nothing is shown or changed. Your stars are safe."
    case "save-error":
      return "Your last change could not be saved on this device yet. Your stars are still here. Try again."
    default:
      return null
  }
}
