import { describe, expect, it } from "vitest"
import {
  applyAction,
  finish,
  labelFor,
  localDay,
  rankGoal,
  nextGoal,
  rollDay,
  startVoyage,
  type Voyage,
} from "./voyage"

describe("morning trail", () => {
  it("remembers one tick and offers the next task", () => {
    const v = startVoyage("2026-12-19")
    const a = finish(v, "bed")
    expect(finish(a, "bed")).toEqual(a)
    expect(nextGoal(a)).toBe("wash")
    expect(rollDay(a, "2027-01-19").completed).toEqual(a.completed)
  })

  it("starts in the default order with the default main goal", () => {
    const v = startVoyage("2026-12-19")
    expect(v.goals.map((g) => g.id)).toEqual(["bed", "wash", "galley", "work", "greeting"])
    expect(v.mainGoal).toBe("Start my day")
    expect(nextGoal(v)).toBe("bed")
  })

  it("returns the same object for a double tap", () => {
    const a = finish(startVoyage("2026-12-19"), "bed")
    expect(finish(a, "bed")).toBe(a)
  })

  it("gives each occurrence a stable id and one green star", () => {
    const a = finish(startVoyage("2026-12-19"), "bed")
    expect(a.completed).toEqual([{ occurrence: "2026-12-19:bed", goal: "bed", day: "2026-12-19", gold: false, route: null }])
    expect(a.stars).toEqual([{ source: "2026-12-19:bed", colour: "green", occurrence: "2026-12-19:bed" }])
  })
})

describe("calendar", () => {
  it("cannot recreate a completed occurrence after a backward clock change", () => {
    const day2 = finish(rollDay(finish(startVoyage("2026-12-19"), "bed"), "2026-12-20"), "bed")
    const back = rollDay(day2, "2026-12-19")
    expect(back).toBe(day2)
    expect(finish(back, "bed")).toBe(back)
    expect(day2.completed.map((c) => c.occurrence)).toEqual(["2026-12-19:bed", "2026-12-20:bed"])
  })

  it("leaves no backlog after a month away", () => {
    const a = finish(startVoyage("2026-12-19"), "bed")
    const later = rollDay(a, "2027-01-19")
    expect(nextGoal(later)).toBe("bed")
    expect(later.completed).toHaveLength(1)
    expect(later.stars).toHaveLength(1)
  })

  it("ignores invalid days", () => {
    const v = startVoyage("2026-12-19")
    expect(rollDay(v, "tomorrow")).toBe(v)
    expect(() => startVoyage("19/12/2026")).toThrow()
  })

  it("uses the local calendar day", () => {
    expect(localDay(new Date(2026, 11, 19, 23, 59))).toBe("2026-12-19")
    expect(localDay(new Date(2027, 0, 1, 0, 1))).toBe("2026-12-31")
    expect(localDay(new Date(2027, 0, 1, 3, 59))).toBe("2026-12-31")
    expect(localDay(new Date(2027, 0, 1, 4, 0))).toBe("2027-01-01")
    expect(localDay(new Date(2027, 2, 1, 1, 0))).toBe("2027-02-28")
  })
})

describe("player choices", () => {
  it("keeps past completions when the order changes", () => {
    let v = finish(startVoyage("2026-12-19"), "bed")
    v = applyAction(v, { type: "reorder", id: "greeting", to: 0 })
    expect(v.goals[0].id).toBe("greeting")
    expect(v.completed.map((c) => c.goal)).toEqual(["bed"])
    expect(nextGoal(v)).toBe("greeting")
  })

  it("defers a task to the end without penalty", () => {
    const v = applyAction(startVoyage("2026-12-19"), { type: "defer", id: "bed" })
    expect(v.goals.map((g) => g.id)).toEqual(["wash", "galley", "work", "greeting", "bed"])
    expect(v.stars).toHaveLength(0)
  })

  it("makes a task smaller or picks another route and still counts it", () => {
    let v = applyAction(startVoyage("2026-12-19"), { type: "replace", id: "greeting", route: "alt" })
    expect(labelFor(v.goals[4])).toBe("Quiet alternative: think of someone kindly")
    v = finish(v, "greeting")
    expect(v.completed[0].route).toBe("alt")
    expect(v.stars).toHaveLength(1)
  })

  it("lets the player rename a task and change the main goal any time", () => {
    let v = applyAction(startVoyage("2026-12-19"), { type: "edit", id: "work", label: "Open the laptop" })
    v = applyAction(v, { type: "setMainGoal", text: "Be gentle with myself" })
    expect(labelFor(v.goals[3])).toBe("Open the laptop")
    expect(v.mainGoal).toBe("Be gentle with myself")
    expect(applyAction(v, { type: "setMainGoal", text: "  " }).mainGoal).toBe("Start my day")
  })

  it("ranks a goal, keeps the rank from day to day, and never rewrites earlier days", () => {
    let v = finish(rankGoal(startVoyage("2026-12-19"), "bed", 3), "bed")
    v = finish(rollDay(v, "2026-12-20"), "bed")
    expect(v.stars.map((s) => s.rank ?? null)).toEqual([3, 3])
    // Changed after it was done: today follows, yesterday keeps its rank.
    v = rankGoal(v, "bed", 1)
    expect(v.stars.map((s) => s.rank ?? null)).toEqual([3, 1])
    v = rankGoal(v, "bed", null)
    expect(v.stars.map((s) => s.rank ?? null)).toEqual([3, null])
    expect(v.goals[0]).toEqual({ id: "bed" })
  })

  it("ignores a rank that changes nothing, a goal not on the list or a rank that doesn't exist", () => {
    const v = rankGoal(startVoyage("2026-12-19"), "bed", 2)
    expect(rankGoal(v, "bed", 2)).toBe(v)
    expect(rankGoal(v, "nope", 2)).toBe(v)
    expect(rankGoal(v, "bed", 9 as never)).toBe(v)
  })

  it("keeps the rank through a split, and shows it on each finished step", () => {
    let v = applyAction(rankGoal(startVoyage("2026-12-19"), "galley", 3), { type: "split", id: "galley", steps: ["cup", "bench"] })
    v = finish(v, "cup")
    expect(v.stars[0].rank).toBe(3)
    v = finish(v, "bench")
    expect(v.stars.map((s) => s.rank ?? null)).toEqual([3, 3])
  })

  it("keeps a finished step's rank when its goal is left unfinished overnight", () => {
    let v = applyAction(rankGoal(startVoyage("2026-12-19"), "galley", 3), { type: "split", id: "galley", steps: ["cup", "bench"] })
    v = rankGoal(rollDay(finish(v, "cup"), "2026-12-20"), "galley", 1)
    expect(v.stars[0].rank).toBe(3)
  })

  it("re-ranks a weekly goal's star all week, then leaves it alone", () => {
    // 2026-12-14 is a Monday.
    let v = applyAction(startVoyage("2026-12-14"), { type: "repeat", id: "galley", every: "week" })
    v = rankGoal(rollDay(finish(v, "galley"), "2026-12-16"), "galley", 3)
    expect([v.stars[0].rank, v.completed[0].rank]).toEqual([3, 3])
    v = rankGoal(rollDay(v, "2026-12-21"), "galley", 1)
    expect([v.stars[0].rank, v.completed[0].rank]).toEqual([3, 3])
  })

  it("finishes a split goal once all its steps are done", () => {
    const base = startVoyage("2026-12-19")
    let v: Voyage = { ...base, goals: base.goals.map((g) => (g.id === "galley" ? { ...g, steps: ["cup", "bench"] } : g)) }
    v = finish(v, "galley")
    expect(v.completed).toHaveLength(0)
    v = finish(finish(finish(v, "cup"), "cup"), "bench")
    expect(v.completed.map((c) => c.goal)).toEqual(["galley"])
    expect(v.stars).toHaveLength(2)
  })

  it("stays JSON-serialisable", () => {
    const v = finish(startVoyage("2026-12-19"), "bed")
    expect(JSON.parse(JSON.stringify(v))).toEqual(v)
  })
})

describe("own goals", () => {
  it("adds, ticks and removes the player's own goal, keeping its star", () => {
    let v = applyAction(startVoyage("2026-12-19"), { type: "add", label: "  Water the plant  " })
    expect(v.goals.at(-1)).toEqual({ id: "own-1", label: "Water the plant" })
    v = finish(v, "own-1")
    expect(v.stars).toHaveLength(1)
    v = applyAction(v, { type: "remove", id: "own-1" })
    expect(v.goals.some((g) => g.id === "own-1")).toBe(false)
    expect(v.stars).toHaveLength(1)
    // A new goal never reuses a removed id, so its old star cannot be claimed twice.
    v = applyAction(v, { type: "add", label: "Feed the fish" })
    expect(v.goals.at(-1)?.id).toBe("own-2")
  })

  it("ignores empty goals", () => {
    const v = startVoyage("2026-12-19")
    expect(applyAction(v, { type: "add", label: "   " })).toBe(v)
    expect(applyAction(v, { type: "remove", id: "nope" })).toBe(v)
  })
})
