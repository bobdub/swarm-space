/**
 * The Raven · glue the ship log and the cabin share: the stand-in member,
 * their saved voyage, and a new day when the player comes back to the tab.
 */
import { useCallback, useEffect, useMemo } from "react"
import { isBlocked } from "./company"
import { simulatedLink } from "./companyLink"
import { CREWMATES, NAMELESS, companyMateName, crewmateName, emptyLetterbox, memberName, postLight, waitingLights, type Crewmate } from "./lights"
import { useCompany, type CompanyControls } from "./useCompany"
import { playerStore, standInOwner, useVoyage, type UseVoyage } from "./useVoyage"
import { applyAction, localDay, rollDay, type VoyageAction } from "./voyage"

export interface ShipLog extends UseVoyage {
  /** The people this player could pass a light to. */
  crewmates: readonly Crewmate[]
  company: CompanyControls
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
  // On today's date, so a signal ends with its day even in a tab left open overnight.
  const voyageNow = useCallback(() => {
    const v = playerStore(owner).getSnapshot().voyage
    return v && rollDay(v, localDay(new Date()))
  }, [owner])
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
    // A light carries a name, not an id, so a blocked sender is matched by it. It is put aside without a word.
    const blocked = (voyageNow()?.company?.blocked ?? []).map((id) => crewmateName(id))
    waiting.filter((l) => !blocked.includes(l.from)).forEach((lantern) => change({ type: "hangLantern", lantern }))
    emptyLetterbox(me)
  }, [status, me, change, voyageNow])

  const link = useMemo(() => simulatedLink(me?.toLowerCase() ?? NAMELESS), [me])
  const company = useCompany({ link, nameOf: companyMateName, voyage, read: voyageNow, dispatch: change, simulated: true })
  const crewmates = useMemo(() => CREWMATES.filter((c) => c.id !== me?.toLowerCase() && !(voyage && isBlocked(voyage, c.id))), [me, voyage])
  return { ...state, dispatch, crewmates, company }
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
