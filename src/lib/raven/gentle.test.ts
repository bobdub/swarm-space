import { describe, expect, it } from "vitest"
import { paceOn, paceSuggestion } from "./pace"
import { progress, silverTarget } from "./rewards"
import { addGoal, applyAction, finish, gentleOn, isComplete, keepGentle, nextDay, nextGoal, repeatGoal, rollDay, splitGoal, startVoyage, weekStart, type Voyage } from "./voyage"

const MORNING = ["bed", "wash", "galley", "work", "greeting"]
const day = (v: Voyage) => rollDay(v, nextDay(v.day))
const morning = (v: Voyage) => MORNING.reduce(finish, v)
const play = (v: Voyage, days: number) => {
  for (let i = 0; i < days; i++) v = day(morning(v))
  return v
}
const silver = (v: Voyage) => v.stars.filter((s) => s.colour === "silver").length

describe("keep it gentle", () => {
  it("never lets the pace rise, however steady the log", () => {
    const v = play(keepGentle(startVoyage("2026-12-01"), true), 60)
    expect(paceOn(v).tier).toBe(1)
    expect(paceSuggestion(v).target).toBeNull()
    expect(silverTarget(v)).toBe(5)
    expect(silver(v)).toBe(60)
  })

  it("brings back the easiest pace the same day and keeps every star", () => {
    const risen = play(startVoyage("2026-12-01"), 31)
    expect(paceOn(risen).tier).toBeGreaterThan(1)
    const v = keepGentle(risen, true)
    expect(paceOn(v).tier).toBe(1)
    expect(v.stars).toBe(risen.stars)
    expect(progress(v).milestones).toBe(progress(risen).milestones)
    expect(paceOn(v, "2026-12-20")).toEqual(paceOn(risen, "2026-12-20"))
  })

  it("turns off from tomorrow, then needs a fresh two weeks to rise", () => {
    let v = keepGentle(play(keepGentle(startVoyage("2026-12-01"), true), 40), false)
    expect(gentleOn(v)).toBe(false)
    const off = v.day
    v = play(v, 13)
    expect(paceOn(v).tier).toBe(1)
    v = play(v, 2)
    expect(paceOn(v).tier).toBe(2)
    expect(paceOn(v, off).tier).toBe(1)
  })

  it("ignores repeats and undoes a same-day change", () => {
    const v = startVoyage("2026-12-01")
    expect(keepGentle(v, false)).toBe(v)
    const on = applyAction(v, { type: "keepGentle", on: true })
    expect(keepGentle(on, true)).toBe(on)
    expect(keepGentle(keepGentle(on, false), true).gentle).toEqual(on.gentle)
  })

  it("never takes back a Silver Star when switched on and off mid-count", () => {
    let v = play(startVoyage("2026-12-01"), 40)
    v = finish(keepGentle(v, true), "bed")
    const before = silver(v)
    v = keepGentle(v, false)
    expect(progress(v).milestones).toBe(before)
    v = day(v)
    expect(progress(v).milestones).toBe(before)
  })
})

describe("weekly goals", () => {
  // 21 December 2026 is a Monday.
  const start = () => addGoal(startVoyage("2026-12-22"), "Parkrun", "week")

  it("starts weeks on Monday", () => {
    expect(weekStart("2026-12-21")).toBe("2026-12-21")
    expect(weekStart("2026-12-27")).toBe("2026-12-21")
    expect(weekStart("2026-12-28")).toBe("2026-12-28")
  })

  it("counts once for the week, then comes back on Monday", () => {
    let v = finish(rollDay(start(), "2026-12-26"), "own-1")
    expect(v.completed).toHaveLength(1)
    expect(v.stars).toHaveLength(1)
    v = rollDay(v, "2026-12-27")
    expect(isComplete(v, "own-1")).toBe(true)
    expect(finish(v, "own-1")).toBe(v)
    v = rollDay(v, "2026-12-28")
    expect(isComplete(v, "own-1")).toBe(false)
    expect(finish(v, "own-1").completed).toHaveLength(2)
  })

  it("never stands in the way of the day", () => {
    const v = applyAction(start(), { type: "reorder", id: "own-1", to: 0 })
    expect(nextGoal(v)).toBe("bed")
    expect(nextGoal(morning(v))).toBeNull()
  })

  it("lets small jobs spread over the week", () => {
    let v = splitGoal(start(), "own-1", ["Find shoes", "Run it"])
    v = finish(v, "Find shoes")
    v = rollDay(v, "2026-12-26")
    expect(finish(v, "Find shoes")).toBe(v)
    v = finish(v, "Run it")
    expect(isComplete(v, "own-1")).toBe(true)
    expect(v.stars).toHaveLength(2)
  })

  it("can't be switched while it is logged, so one job is never counted twice", () => {
    let v = finish(start(), "own-1")
    expect(repeatGoal(v, "own-1", "day")).toBe(v)
    v = finish(startVoyage("2026-12-22"), "galley")
    expect(repeatGoal(v, "galley", "week")).toBe(v)
    v = repeatGoal(rollDay(v, "2026-12-23"), "galley", "week")
    expect(isComplete(v, "galley")).toBe(true)
  })
})
