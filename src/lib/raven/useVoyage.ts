/**
 * The Raven · shared player store and React entry point (task 3).
 *
 * The store lives outside React, one per member, so the cabin and the ship
 * log share the same voyage and a component unmounting never loses a tick.
 * `useVoyage(owner)` is the only thing UI code needs.
 */

import { useEffect, useRef, useSyncExternalStore } from "react"
import { applyAction, localDay, rollDay, startVoyage, type Voyage, type VoyageAction } from "./voyage"
import { deleteVoyage, readVoyage, SaveError, savesSupported, writeVoyage, type SaveErrorCode } from "./save"

/**
 * - loading: reading the member's save.
 * - ready: playing; every change is saved privately on this device.
 * - temporary: guest or no private storage. A disposable demo that is never saved.
 * - locked: a save exists but its key is unavailable. Nothing is shown or overwritten.
 * - save-error: storage failed. `voyage` is null if the save could not be read
 *   (it is left untouched), or holds unsaved changes if a write failed. Offer `retry`.
 */
export type VoyageStatus = "loading" | "ready" | "temporary" | "locked" | "save-error"

export interface VoyageState {
  owner: string | null
  status: VoyageStatus
  voyage: Voyage | null
  error: SaveErrorCode | null
}

export interface UseVoyage extends VoyageState {
  dispatch: (action: VoyageAction) => void
  retry: () => void
  /** Private "reset my voyage": erase this member's save on this device and start a fresh voyage. */
  reset: () => Promise<void>
  /** Move to a new local day if the calendar has turned (on focus or return). Never saves on its own. */
  refreshDay: () => void
}

const today = () => localDay(new Date())
const MAX_CONFLICT_RETRIES = 5

const codeOf = (e: unknown): SaveErrorCode => (e instanceof SaveError ? e.code : "denied")

export class PlayerStore {
  private state: VoyageState
  private listeners = new Set<() => void>()
  private revision = 0
  private pending: VoyageAction[] = []
  private writing = false
  private inflight: Promise<void> = Promise.resolve()
  private loadSeq = 0
  private disposed = false

  constructor(readonly owner: string | null) {
    const temporary = owner === null || !savesSupported()
    this.state = temporary
      ? { owner, status: "temporary", voyage: startVoyage(today()), error: null }
      : { owner, status: "loading", voyage: null, error: null }
    if (!temporary) void this.load()
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getSnapshot = () => this.state

  /** Stop publishing. Writes already queued still finish so no tick is lost. */
  dispose() {
    this.disposed = true
    this.loadSeq++
    this.listeners.clear()
  }

  private set(patch: Partial<VoyageState>) {
    if (this.disposed) return
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((fn) => fn())
  }

  private async load() {
    const seq = ++this.loadSeq
    this.set({ status: "loading", voyage: null, error: null })
    try {
      const stored = await readVoyage(this.owner!)
      if (seq !== this.loadSeq) return // a newer load, retry or logout won
      this.revision = stored?.revision ?? 0
      this.set({ status: "ready", voyage: rollDay(stored?.value ?? startVoyage(today()), today()), error: null })
    } catch (e) {
      if (seq !== this.loadSeq) return
      const error = codeOf(e)
      this.set({ status: error === "locked" ? "locked" : "save-error", voyage: null, error })
    }
  }

  dispatch = (action: VoyageAction) => {
    const { status, voyage } = this.state
    if (!voyage || status === "loading" || status === "locked") return
    const current = rollDay(voyage, today())
    const next = applyAction(current, action)
    if (next === voyage) return
    if (status === "temporary") return this.set({ voyage: next })
    this.pending.push(action)
    this.set({ voyage: next })
    void this.flush()
  }

  refreshDay = () => {
    const { voyage } = this.state
    if (!voyage) return
    const rolled = rollDay(voyage, today())
    if (rolled !== voyage) this.set({ voyage: rolled })
  }

  retry = () => {
    const { status, voyage } = this.state
    if (status === "temporary") return
    if (voyage && this.pending.length) {
      void this.flush() // status returns to "ready" only once the save lands
    } else if (!voyage) {
      void this.load()
    }
  }

  /**
   * Reset my voyage. Drops queued writes, waits for any write already in
   * flight, deletes this member's save and key on this device, then starts a
   * fresh voyage. Nothing is sent anywhere. Other members are untouched.
   */
  reset = async () => {
    const fresh = startVoyage(today())
    if (this.state.status === "temporary" || this.owner === null) return this.set({ voyage: fresh, error: null })
    this.loadSeq++ // ignore any load still running
    this.pending = []
    await this.inflight
    try {
      await deleteVoyage(this.owner)
      this.revision = 0
      this.set({ status: "ready", voyage: fresh, error: null })
    } catch (e) {
      this.set({ status: "save-error", error: codeOf(e) })
    }
  }

  private flush(): Promise<void> {
    if (this.writing || this.owner === null) return this.inflight
    this.inflight = this.write()
    return this.inflight
  }

  private async write() {
    if (this.owner === null) return
    this.writing = true
    let conflicts = 0
    try {
      while (this.pending.length) {
        const count = this.pending.length
        const target = this.state.voyage!
        try {
          this.revision = await writeVoyage(this.owner, target, this.revision)
          this.pending.splice(0, count)
        } catch (e) {
          if (codeOf(e) !== "stale" || ++conflicts > MAX_CONFLICT_RETRIES) throw e
          // Another tab or device-session wrote first: reload and reapply our own distinct ticks on top.
          const stored = await readVoyage(this.owner)
          this.revision = stored?.revision ?? 0
          const base = rollDay(stored?.value ?? startVoyage(today()), today())
          this.state = { ...this.state, voyage: this.pending.reduce(applyAction, base) }
          this.set({})
        }
      }
      if (this.state.status === "save-error") this.set({ status: "ready", error: null })
    } catch (e) {
      // Keep the unsaved voyage on screen and the pending actions queued for retry.
      this.set({ status: "save-error", error: codeOf(e) })
    } finally {
      this.writing = false
    }
  }
}

const stores = new Map<string, PlayerStore>()
let guest: PlayerStore | null = null

/** The shared store for a member (or the disposable guest demo for null). */
export function playerStore(owner: string | null): PlayerStore {
  if (owner === null) return (guest ??= new PlayerStore(null))
  let store = stores.get(owner)
  if (!store) stores.set(owner, (store = new PlayerStore(owner)))
  return store
}

/** Drop a member's in-memory state (sign-out or account switch). Their save stays on disk. */
export function releasePlayer(owner: string | null): void {
  if (owner === null) {
    guest?.dispose()
    guest = null
    return
  }
  stores.get(owner)?.dispose()
  stores.delete(owner)
}

/** Test helper: forget every in-memory player. */
export function resetPlayers(): void {
  for (const owner of [...stores.keys()]) releasePlayer(owner)
  releasePlayer(null)
}

/**
 * Shared UI entry for the cabin and the ship log. Pass the signed-in member id,
 * or null for a guest. Switching owner clears the previous member's state and
 * ignores any of their late async results.
 */
export function useVoyage(owner: string | null): UseVoyage {
  const store = playerStore(owner)
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const previous = useRef(owner)
  useEffect(() => {
    if (previous.current !== owner) releasePlayer(previous.current)
    previous.current = owner
  }, [owner])
  // Never render another member's state, even for one frame.
  const safe = state.owner === owner ? state : { owner, status: "loading" as const, voyage: null, error: null }
  return { ...safe, dispatch: store.dispatch, retry: store.retry, reset: store.reset, refreshDay: store.refreshDay }
}

/**
 * Stand-in member id until The Raven runs inside Swarm Space accounts.
 * `?member=alice` picks a test identity; otherwise a random id is kept in this browser.
 * Returns null (guest) when local storage is unavailable.
 */
export function standInOwner(search: string = typeof location === "undefined" ? "" : location.search): string | null {
  const fromQuery = new URLSearchParams(search).get("member")?.trim()
  if (fromQuery) return `test:${fromQuery.slice(0, 40)}`
  try {
    let id = localStorage.getItem("raven.standInMember")
    if (!id) {
      id = `local:${crypto.randomUUID()}`
      localStorage.setItem("raven.standInMember", id)
    }
    return id
  } catch {
    return null
  }
}
