import { describe, expect, it } from "vitest"
import { PACE, PACE_LINES, PACE_RISE_LINES, effortOf, paceOn, paceRoseSinceLastJob, paceSuggestion } from "./pace"
import { progress, silverTarget } from "./rewards"
import { responseFor, welcomeScene } from "./scenes"
import { finish, nextDay, replaceRoute, rollDay, splitGoal, startVoyage, type Route, type Voyage } from "./voyage"

const MORNING = ["bed", "wash", "galley", "work", "greeting"]

/** Play `days` days in a row, logging `ids` each day, optionally on a route. */
function play(v: Voyage, days: number, ids: string[] = MORNING, route: Route | null = null): Voyage {
  for (let i = 0; i < days; i++) {
    if (i > 0 || v.completed.length) v = rollDay(v, nextDay(v.day))
    for (const id of ids) {
      if (route) v = replaceRoute(v, id, route)
      v = finish(v, id)
    }
  }
  return v
}

describe("the crew's pace", () => {
  it("starts at the easiest pace, where every job earns a star", () => {
    const v = play(startVoyage("2026-12-01"), 1)
    expect(paceOn(v).tier).toBe(1)
    expect(v.stars.filter((s) => s.colour === "green")).toHaveLength(5)
  })

  it("weighs the smaller version less and a stretch more", () => {
    expect(effortOf({ route: "smaller" })).toBe(0.5)
    expect(effortOf({ route: null })).toBe(1)
    expect(effortOf({ route: "stretch" })).toBe(1.5)
  })

  it("never rises inside the first two weeks, however busy", () => {
    const v = play(startVoyage("2026-12-01"), 14)
    for (let d = "2026-12-01"; d <= "2026-12-14"; d = nextDay(d)) expect(paceOn(v, d).tier).toBe(1)
  })

  it("rises after a genuine two-week trend", () => {
    const v = play(startVoyage("2026-12-01"), 15)
    expect(paceOn(v, "2026-12-15").tier).toBe(2)
    expect(paceOn(v, "2026-12-15")).toMatchObject({ changedOn: "2026-12-15", direction: "up" })
  })

  it("does not rise for a burst with idle days between", () => {
    let v = startVoyage("2026-12-01")
    for (let i = 0; i < 30; i++) {
      if (i) v = rollDay(v, nextDay(v.day))
      if (i % 2 === 0) for (const id of MORNING) v = finish(v, id) // every other day
    }
    expect(paceOn(v).tier).toBe(1)
  })

  it("does not rise when only the smaller version is logged", () => {
    const v = play(startVoyage("2026-12-01"), 30, MORNING, "smaller")
    expect(paceOn(v).tier).toBe(1)
  })

  it("climbs slowly, at most one step a fortnight", () => {
    const v = play(startVoyage("2026-12-01"), 60, MORNING, "stretch")
    const tiers: number[] = []
    for (let d = "2026-12-01"; d <= v.day; d = nextDay(d)) tiers.push(paceOn(v, d).tier)
    for (let i = 1; i < tiers.length; i++) expect(tiers[i] - tiers[i - 1]).toBeLessThanOrEqual(1)
    expect(Math.max(...tiers)).toBeGreaterThanOrEqual(4)
    const rises = tiers.flatMap((t, i) => (i && t > tiers[i - 1] ? [i] : []))
    for (let i = 1; i < rises.length; i++) expect(rises[i] - rises[i - 1]).toBeGreaterThanOrEqual(14)
  })

  it("eases quietly after an absence and never takes a star away", () => {
    let v = play(startVoyage("2026-12-01"), 30, MORNING, "stretch")
    const high = paceOn(v).tier
    const stars = v.stars.length
    expect(high).toBeGreaterThan(1)
    for (let i = 0; i < 14; i++) v = rollDay(v, nextDay(v.day))
    expect(paceOn(v).tier).toBeLessThan(high)
    expect(paceOn(v).direction).toBe("down")
    expect(v.stars).toHaveLength(stars)
    expect(paceSuggestion(v).eased).toBe(true)
  })

  it("stops giving each step its own star at the able crew pace", () => {
    let v = play(startVoyage("2026-12-01"), 40, MORNING, "stretch")
    while (paceOn(v).tier < 3) v = play(v, 1, MORNING, "stretch")
    v = rollDay(v, nextDay(v.day))
    expect(PACE[paceOn(v).tier].stepStars).toBe(false)
    v = splitGoal(v, "galley", ["cup", "bench"])
    const before = v.stars.length
    v = finish(v, "cup")
    expect(v.stars).toHaveLength(before)
    expect(responseFor(splitGoal(rollDay(v, v.day), "galley", ["cup", "bench"]), v)).toBeNull() // nothing changed
    const after = finish(v, "bench")
    expect(after.stars.filter((s) => s.occurrence === `${v.day}:galley`)).toHaveLength(1)
  })

  it("logs the smaller version without a star at the bosun pace, and says why", () => {
    let v = play(startVoyage("2026-12-01"), 30, MORNING, "stretch")
    while (paceOn(v).tier < 4) v = play(v, 1, [...MORNING], "stretch")
    v = rollDay(v, nextDay(v.day))
    expect(paceOn(v).tier).toBeGreaterThanOrEqual(4)
    const goals = progress(v).goals
    const small = replaceRoute(v, "bed", "smaller")
    const done = finish(small, "bed")
    expect(progress(done).goals).toBe(goals + 1)
    expect(done.stars.filter((s) => s.occurrence === `${v.day}:bed`)).toHaveLength(0)
    expect(responseFor(small, done)!.result).toMatch(/smaller version earns no Green Star/)
    const full = finish(v, "bed")
    expect(full.stars.filter((s) => s.occurrence === `${v.day}:bed`)).toHaveLength(1)
  })

  it("asks more of the player as the pace rises", () => {
    expect(PACE_LINES[1]).toHaveLength(0)
    for (const t of [2, 3, 4, 5] as const) expect(PACE_LINES[t].length).toBeGreaterThanOrEqual(6)
    for (const t of [1, 2, 3, 4, 5] as const) {
      const r = PACE[t]
      if (t > 1) {
        const p = PACE[(t - 1) as 1]
        expect(r.silverEvery).toBeGreaterThan(p.silverEvery)
        expect(r.dailyTarget ?? 0).toBeGreaterThan(p.dailyTarget ?? 0)
        expect(r.stretches).toBeGreaterThanOrEqual(p.stretches)
      }
    }
    const all = [...Object.values(PACE_LINES).flat(), ...Object.values(PACE_RISE_LINES).flat()]
    for (const l of all) expect(l.text).not.toMatch(/great job|well done|amazing|proud of you|keep it up/i)
  })

  it("adds a pace line to the crew's response once the pace has risen", () => {
    let v = play(startVoyage("2026-12-01"), 15)
    expect(paceOn(v).tier).toBe(2)
    v = rollDay(v, nextDay(v.day))
    const scene = responseFor(v, finish(v, "bed"))!
    const said = scene.lines.map((l) => l.text)
    expect(PACE_LINES[2].some((l) => said.includes(l.text))).toBe(true)
  })

  it("announces a rise once, on the first visit after it", () => {
    const v = play(startVoyage("2026-12-01"), 14)
    expect(paceRoseSinceLastJob(v, "2026-12-15")).toBe(2)
    expect(welcomeScene(v, "2026-12-15")!.title).toBe("New pace: Steady hand")
    const after = finish(rollDay(v, "2026-12-15"), "bed")
    expect(paceRoseSinceLastJob(after, "2026-12-15")).toBeNull()
    expect(welcomeScene(after, "2026-12-15")!.title).toBe("Back aboard")
  })

  it("raises the Silver count only from the next Silver Star", () => {
    const v = play(startVoyage("2026-12-01"), 15)
    // 75 goals: 14 days at 5 per Silver (70, 14 Silver), then day 15 at the new pace of 6
    expect(progress(v)).toEqual({ goals: 75, milestones: 14, remainder: 5 })
    const tomorrow = rollDay(v, nextDay(v.day))
    expect(silverTarget(tomorrow)).toBe(6)
    expect(v.stars.filter((s) => s.colour === "silver")).toHaveLength(progress(v).milestones)
  })

  it("suggests stretches for goals logged most days", () => {
    let v = play(startVoyage("2026-12-01"), 15)
    v = rollDay(v, nextDay(v.day))
    const s = paceSuggestion(v)
    expect(s.target).toBe(4)
    expect(s.stretch).toHaveLength(1)
    expect(MORNING).toContain(s.stretch[0])
  })
})
