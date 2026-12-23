/** The Raven · one player's company desk, for the ship log and the cabin. */
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react"
import { CompanyDesk, type CompanyLink, type CompanyLive } from "./companyDesk"
import type { Voyage, VoyageAction } from "./voyage"

/** What the ship log needs to show and offer company. Leave it out and company is hidden. */
export interface CompanyControls {
  live: CompanyLive
  desk: CompanyDesk
  nameOf: (who: string) => string
  /** The other people are pretend, and the panel says so. */
  simulated?: boolean
}

const TICK = 2_000

export interface CompanySetup {
  /** The player's connections. Keep the same object between renders: a new one starts a new desk. */
  link: CompanyLink
  nameOf: (who: string) => string
  /** The voyage on screen, and a way to read the newest one, so two changes in one moment never work from an old one. */
  voyage: Voyage | null
  read: () => Voyage | null
  dispatch: (a: VoyageAction) => void
  simulated?: boolean
}

export function useCompany({ link, nameOf, voyage, read, dispatch, simulated }: CompanySetup): CompanyControls {
  const latest = useRef({ read, dispatch })
  latest.current = { read, dispatch }
  const desk = useMemo(
    () =>
      new CompanyDesk({
        link,
        voyage: () => latest.current.read(),
        save: (change) => latest.current.dispatch({ type: "company", change }),
        nameOf,
      }),
    [link, nameOf],
  )
  const live = useSyncExternalStore(desk.subscribe, desk.getSnapshot)
  useEffect(() => {
    const close = desk.open()
    const timer = setInterval(desk.tick, TICK)
    return () => {
      clearInterval(timer)
      close()
    }
  }, [desk])
  useEffect(() => desk.share(), [desk, voyage])
  return useMemo(() => ({ live, desk, nameOf, simulated }), [live, desk, nameOf, simulated])
}
