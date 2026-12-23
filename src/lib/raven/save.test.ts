import { IDBFactory } from "fake-indexeddb"
import { act, renderHook, waitFor } from "@testing-library/react"
import { finish, localDay, setMainGoal, startVoyage, type Voyage } from "./voyage"
import { configureSaves, hashOwner, readVoyage, SaveError, writeVoyage, type KeySource } from "./save"
import { PlayerStore, resetPlayers, standInOwner, useVoyage, type VoyageState } from "./useVoyage"

const DB = "raven-private-saves"
let idb: IDBFactory

beforeEach(() => {
  idb = new IDBFactory()
  configureSaves({ indexedDB: idb })
})

afterEach(() => {
  resetPlayers()
  configureSaves()
  vi.restoreAllMocks()
})

const codeOf = (p: Promise<unknown>) => p.then(() => "resolved", (e: SaveError) => e.code)

/** Every raw value in the private store, as text, the way someone poking at IndexedDB would see it. */
async function rawStore(): Promise<{ keys: string[]; text: string }> {
  const db = await new Promise<IDBDatabase>((res, rej) => {
    const r = idb.open(DB)
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
  const names = [...db.objectStoreNames]
  if (!names.length) return db.close(), { keys: [], text: "" }
  const tx = db.transaction(names)
  const keys: string[] = []
  const parts: string[] = []
  const decoder = new TextDecoder("latin1")
  const show = (x: unknown): string => {
    if (x instanceof ArrayBuffer) return decoder.decode(new Uint8Array(x))
    if (ArrayBuffer.isView(x)) return decoder.decode(new Uint8Array(x.buffer))
    if (x && typeof x === "object") return Object.entries(x).map(([k, v]) => `${k}:${show(v)}`).join("|")
    return String(x)
  }
  for (const name of names) {
    const store = tx.objectStore(name)
    const [k, v] = await Promise.all([
      new Promise<IDBValidKey[]>((res) => (store.getAllKeys().onsuccess = (e) => res((e.target as IDBRequest).result))),
      new Promise<unknown[]>((res) => (store.getAll().onsuccess = (e) => res((e.target as IDBRequest).result))),
    ])
    keys.push(...k.map(String))
    parts.push(...v.map(show))
  }
  db.close()
  return { keys, text: parts.join("\n") }
}

async function putRaw(store: string, key: string, mutate: (v: any) => any) {
  const db = await new Promise<IDBDatabase>((res) => (idb.open(DB).onsuccess = (e) => res((e.target as IDBOpenDBRequest).result)))
  const tx = db.transaction(store, "readwrite")
  const os = tx.objectStore(store)
  const value = await new Promise<any>((res) => (os.get(key).onsuccess = (e) => res((e.target as IDBRequest).result)))
  os.put(mutate(value), key)
  await new Promise((res) => (tx.oncomplete = res))
  db.close()
}

describe("private saves", () => {
  it("restores only the current member’s voyage", async () => {
    const a = finish(startVoyage("2026-12-19"), "bed")
    await writeVoyage("alice", a, 0)
    expect((await readVoyage("alice"))?.value).toEqual(a)
    expect(await readVoyage("bob")).toBeNull()
    await expect(writeVoyage("alice", a, 0)).rejects.toThrow("stale")
  })

  it("lets only one of two concurrent writers win and leaves the winner intact", async () => {
    const base = startVoyage("2026-12-19")
    await writeVoyage("alice", base, 0)
    const bed = finish(base, "bed")
    const wash = finish(base, "wash")
    const results = await Promise.allSettled([writeVoyage("alice", bed, 1), writeVoyage("alice", wash, 1)])
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    const loser = results.find((r) => r.status === "rejected") as PromiseRejectedResult
    expect((loser.reason as SaveError).code).toBe("stale")
    const winner = results[0].status === "fulfilled" ? bed : wash
    expect(await readVoyage("alice")).toEqual({ revision: 2, value: winner })
  })

  it("keeps no plaintext goal, main goal or member id in the raw stored payload", async () => {
    let v = setMainGoal(startVoyage("2026-12-19"), "Walk the dog before the meeting")
    v = finish(finish(v, "bed"), "wash")
    await writeVoyage("alice@example.test", v, 0)
    const { keys, text } = await rawStore()
    for (const secret of ["bed", "wash", "galley", "Get out of bed", "Walk the dog", "2026-12-19", "alice", "mainGoal", "green"]) {
      expect(text).not.toContain(secret)
      expect(keys.join("|")).not.toContain(secret)
    }
    expect(keys).toContain(await hashOwner("alice@example.test"))
  })

  it("reports denied storage instead of pretending there is no save", async () => {
    const throwing = { open: () => { throw new DOMException("denied", "SecurityError") } } as unknown as IDBFactory
    configureSaves({ indexedDB: throwing })
    expect(await codeOf(readVoyage("alice"))).toBe("denied")
    expect(await codeOf(writeVoyage("alice", startVoyage("2026-12-19"), 0))).toBe("denied")

    const failing = {
      open: () => {
        const r = {} as IDBOpenDBRequest & { error: DOMException }
        Object.defineProperty(r, "error", { value: new DOMException("quota", "QuotaExceededError") })
        queueMicrotask(() => r.onerror?.(new Event("error")))
        return r
      },
    } as unknown as IDBFactory
    configureSaves({ indexedDB: failing })
    expect(await codeOf(readVoyage("alice"))).toBe("denied")
  })

  it("reports a locked save when the member’s key is unavailable", async () => {
    await writeVoyage("alice", startVoyage("2026-12-19"), 0)
    configureSaves({ indexedDB: idb, keys: { keyFor: async () => null } })
    expect(await codeOf(readVoyage("alice"))).toBe("locked")
    configureSaves({ indexedDB: idb, keys: { keyFor: async () => { throw new Error("vault closed") } } })
    expect(await codeOf(writeVoyage("alice", startVoyage("2026-12-19"), 1))).toBe("locked")
  })

  it("refuses corrupt data and leaves the record untouched", async () => {
    await writeVoyage("alice", finish(startVoyage("2026-12-19"), "bed"), 0)
    const hash = await hashOwner("alice")
    await putRaw("voyages-v1", hash, (r) => {
      const data = new Uint8Array(r.data.slice(0))
      data[3] ^= 0xff
      return { ...r, data: data.buffer }
    })
    const before = await rawStore()
    expect(await codeOf(readVoyage("alice"))).toBe("corrupt")
    expect((await rawStore()).text).toBe(before.text)
  })

  it("will not read one member’s record as another member’s", async () => {
    await writeVoyage("alice", finish(startVoyage("2026-12-19"), "bed"), 0)
    await writeVoyage("bob", startVoyage("2026-12-19"), 0)
    const [a, b] = [await hashOwner("alice"), await hashOwner("bob")]
    let aliceRecord: unknown
    await putRaw("voyages-v1", a, (r) => (aliceRecord = r))
    await putRaw("voyages-v1", b, () => aliceRecord)
    expect(await codeOf(readVoyage("bob"))).toBe("corrupt")
  })

  it("never touches the network, peers, public posts, file sharing or a wallet", async () => {
    const fetchSpy = vi.fn()
    const beacon = vi.fn()
    const socket = vi.fn()
    const peer = vi.fn()
    vi.stubGlobal("fetch", fetchSpy)
    vi.stubGlobal("WebSocket", socket)
    vi.stubGlobal("RTCPeerConnection", peer)
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true })

    const v = finish(startVoyage("2026-12-19"), "bed")
    const rev = await writeVoyage("alice", v, 0)
    await readVoyage("alice")
    const { result } = renderHook(() => useVoyage("alice"))
    await waitFor(() => expect(result.current.status).toBe("ready"))
    act(() => result.current.dispatch({ type: "finish", id: "wash" }))
    await waitFor(async () => expect((await readVoyage("alice"))?.revision).toBe(rev + 1))

    for (const spy of [fetchSpy, beacon, socket, peer]) expect(spy).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

describe("useVoyage", () => {
  const today = localDay(new Date())

  it("gives a guest a disposable demo that is never saved", async () => {
    const { result } = renderHook(() => useVoyage(null))
    expect(result.current.status).toBe("temporary")
    act(() => result.current.dispatch({ type: "finish", id: "bed" }))
    expect(result.current.voyage?.completed).toHaveLength(1)
    expect((await rawStore()).keys).toEqual([])
  })

  it("falls back to a labelled temporary demo when private storage is unavailable", () => {
    configureSaves({ indexedDB: null })
    const { result } = renderHook(() => useVoyage("alice"))
    expect(result.current.status).toBe("temporary")
    expect(result.current.voyage?.completed).toEqual([])
  })

  it("saves each tick and survives the component unmounting mid-save", async () => {
    const first = renderHook(() => useVoyage("alice"))
    await waitFor(() => expect(first.result.current.status).toBe("ready"))
    expect(first.result.current.voyage?.day).toBe(today)
    act(() => first.result.current.dispatch({ type: "finish", id: "bed" }))
    first.unmount() // the write is still in flight

    const second = renderHook(() => useVoyage("alice"))
    expect(second.result.current.voyage?.completed.map((c) => c.goal)).toEqual(["bed"])
    await waitFor(async () => expect((await readVoyage("alice"))?.value.completed).toHaveLength(1))
  })

  it("clears state on account change and never shows the old member’s tasks", async () => {
    await writeVoyage("alice", finish(startVoyage(today), "bed"), 0)
    const seen: Array<[string | null, VoyageState["voyage"]]> = []
    const { result, rerender } = renderHook(({ owner }) => {
      const r = useVoyage(owner)
      seen.push([owner, r.voyage])
      return r
    }, { initialProps: { owner: "alice" as string | null } })
    await waitFor(() => expect(result.current.voyage?.completed).toHaveLength(1))

    rerender({ owner: "bob" })
    await waitFor(() => expect(result.current.status).toBe("ready"))
    expect(result.current.voyage?.completed).toEqual([])
    for (const [owner, v] of seen) if (owner === "bob") expect(v?.completed ?? []).toEqual([])
  })

  it("ignores a delayed load that lands after logout", async () => {
    await writeVoyage("alice", finish(startVoyage(today), "bed"), 0)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const realKeys: KeySource = { keyFor: async () => null }
    let deviceKey: CryptoKey | null = null
    // Grab alice's real device key, then serve it slowly.
    const db = await new Promise<IDBDatabase>((res) => (idb.open(DB).onsuccess = (e) => res((e.target as IDBOpenDBRequest).result)))
    const hash = await hashOwner("alice")
    deviceKey = await new Promise((res) => (db.transaction("keys").objectStore("keys").get(hash).onsuccess = (e) => res((e.target as IDBRequest).result)))
    db.close()
    configureSaves({ indexedDB: idb, keys: { keyFor: async (h) => (await gate, h === hash ? deviceKey : realKeys.keyFor(h)) } })

    const seen: VoyageState["voyage"][] = []
    const { result, rerender } = renderHook(({ owner }) => {
      const r = useVoyage(owner)
      if (owner === null) seen.push(r.voyage)
      return r
    }, { initialProps: { owner: "alice" as string | null } })
    expect(result.current.status).toBe("loading")
    rerender({ owner: null })
    release()
    await new Promise((r) => setTimeout(r, 20))
    expect(result.current.status).toBe("temporary")
    expect(result.current.voyage?.completed).toEqual([])
    expect(seen.every((v) => v?.completed.length === 0)).toBe(true)
  })

  it("shows locked, not an empty voyage, when the key is unavailable", async () => {
    await writeVoyage("alice", finish(startVoyage(today), "bed"), 0)
    configureSaves({ indexedDB: idb, keys: { keyFor: async () => null } })
    const { result } = renderHook(() => useVoyage("alice"))
    await waitFor(() => expect(result.current.status).toBe("locked"))
    expect(result.current.voyage).toBeNull()
    act(() => result.current.dispatch({ type: "finish", id: "wash" }))
    expect(result.current.voyage).toBeNull()
  })

  it("preserves an unreadable save and offers retry", async () => {
    await writeVoyage("alice", finish(startVoyage(today), "bed"), 0)
    const hash = await hashOwner("alice")
    let original: any
    await putRaw("voyages-v1", hash, (r) => {
      original = r
      return { ...r, data: new Uint8Array([1, 2, 3]).buffer }
    })
    const { result } = renderHook(() => useVoyage("alice"))
    await waitFor(() => expect(result.current.status).toBe("save-error"))
    expect(result.current).toMatchObject({ error: "corrupt", voyage: null })

    await putRaw("voyages-v1", hash, () => original) // e.g. restored from a backup
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.status).toBe("ready"))
    expect(result.current.voyage?.completed).toHaveLength(1)
  })

  it("keeps unsaved ticks on screen when a write fails, then saves them on retry", async () => {
    const { result } = renderHook(() => useVoyage("alice"))
    await waitFor(() => expect(result.current.status).toBe("ready"))
    configureSaves({ indexedDB: idb, keys: { keyFor: async () => { throw new Error("vault closed") } } })
    act(() => result.current.dispatch({ type: "finish", id: "bed" }))
    await waitFor(() => expect(result.current.status).toBe("save-error"))
    expect(result.current.error).toBe("locked")
    expect(result.current.voyage?.completed).toHaveLength(1)

    configureSaves({ indexedDB: idb })
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.status).toBe("ready"))
    expect((await readVoyage("alice"))?.value.completed).toHaveLength(1)
  })

  it("reloads and reapplies a distinct pending tick when another tab saved first", async () => {
    const tabA = new PlayerStore("alice")
    const tabB = new PlayerStore("alice")
    const ready = (s: PlayerStore) => waitFor(() => expect(s.getSnapshot().status).toBe("ready"))
    await ready(tabA)
    await ready(tabB)
    tabA.dispatch({ type: "finish", id: "bed" })
    await waitFor(async () => expect((await readVoyage("alice"))?.revision).toBe(1))
    tabB.dispatch({ type: "finish", id: "wash" })
    await waitFor(async () => expect((await readVoyage("alice"))?.revision).toBe(2))

    const saved = (await readVoyage("alice"))!.value as Voyage
    expect(saved.completed.map((c) => c.goal).sort()).toEqual(["bed", "wash"])
    expect(saved.stars).toHaveLength(2)
    expect(tabB.getSnapshot().voyage).toEqual(saved)
    tabA.dispose()
    tabB.dispose()
  })

  it("restores each of two accounts after the app is closed and reopened", async () => {
    for (const [owner, goal] of [["alice", "bed"], ["bob", "wash"]] as const) {
      const { result, unmount } = renderHook(() => useVoyage(owner))
      await waitFor(() => expect(result.current.status).toBe("ready"))
      act(() => result.current.dispatch({ type: "finish", id: goal }))
      await waitFor(async () => expect((await readVoyage(owner))?.revision).toBe(1))
      unmount()
    }
    resetPlayers()
    configureSaves({ indexedDB: idb }) // drop the open connection, as a reload would

    for (const [owner, goal] of [["bob", "wash"], ["alice", "bed"]] as const) {
      const { result, unmount } = renderHook(() => useVoyage(owner))
      await waitFor(() => expect(result.current.status).toBe("ready"))
      expect(result.current.voyage?.completed.map((c) => c.goal)).toEqual([goal])
      unmount()
    }
  })

  it("picks a stand-in member id for testing two accounts", () => {
    expect(standInOwner("?member=alice")).toBe("test:alice")
    const id = standInOwner("")
    expect(id).toMatch(/^local:/)
    expect(standInOwner("")).toBe(id)
  })
})

describe("reset my voyage", () => {
  it("erases only this member's save and starts fresh, surviving a reload", async () => {
    const alice = new PlayerStore("alice")
    await waitFor(() => expect(alice.getSnapshot().status).toBe("ready"))
    alice.dispatch({ type: "finish", id: "bed" })
    await waitFor(async () => expect((await readVoyage("alice"))?.value.stars).toHaveLength(1))
    await writeVoyage("bob", finish(startVoyage("2026-12-19"), "bed"), 0)

    await alice.reset()
    expect(alice.getSnapshot()).toMatchObject({ status: "ready", error: null })
    expect(alice.getSnapshot().voyage?.stars).toEqual([])
    expect(await readVoyage("alice")).toBeNull()
    expect((await readVoyage("bob"))?.value.stars).toHaveLength(1)

    // The next tick saves cleanly from revision 0.
    alice.dispatch({ type: "finish", id: "wash" })
    await waitFor(async () => expect((await readVoyage("alice"))?.value.completed.map((c) => c.goal)).toEqual(["wash"]))
    alice.dispose()
  })

  it("waits for a write in flight so the old voyage cannot come back", async () => {
    const s = new PlayerStore("carol")
    await waitFor(() => expect(s.getSnapshot().status).toBe("ready"))
    s.dispatch({ type: "finish", id: "bed" })
    await s.reset()
    expect(await readVoyage("carol")).toBeNull()
    expect(s.getSnapshot().voyage?.completed).toEqual([])
    s.dispose()
  })

  it("starts a fresh demo for a guest", async () => {
    const g = new PlayerStore(null)
    g.dispatch({ type: "finish", id: "bed" })
    expect(g.getSnapshot().voyage?.stars).toHaveLength(1)
    await g.reset()
    expect(g.getSnapshot()).toMatchObject({ status: "temporary" })
    expect(g.getSnapshot().voyage?.stars).toEqual([])
  })
})
