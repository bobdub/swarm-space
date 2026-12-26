import { describe, expect, it } from "vitest"
import { INTENTIONS } from "./intentions"
import { QUEST_CATALOGUE, questsFor } from "./questCatalogue"
import { LAST_PAGE } from "./rooms"
import { responseFor } from "./scenes"
import { SIGIL_DAYS, SIGIL_LINES, sigils } from "./sigils"
import { SHEET_SIZE, editionFor, searchStarBook, sheets, starBook } from "./starBook"
import { TRAILS, trailStates } from "./trails"
import { applyAction, finish, nextDay, rollDay, startVoyage, type Voyage, type VoyageAction } from "./voyage"

const DAY = "2026-12-24"
const act = (v: Voyage, ...actions: VoyageAction[]) => actions.reduce(applyAction, v)
const take = (v: Voyage, id: string) => finish(act(v, { type: "acceptQuest", id }), id)
const DEFAULTS = ["bed", "wash", "galley", "work", "greeting"]

describe("the crew's trails", () => {
  it("covers every trail job once, open from the first day", () => {
    expect(TRAILS.map((t) => t.quest).sort()).toEqual(QUEST_CATALOGUE.filter((q) => q.room === "trail").map((q) => q.id).sort())
    const v = startVoyage(DAY)
    for (const { quest } of trailStates(v)) expect(act(v, { type: "acceptQuest", id: quest.id }).goals.at(-1)!.id).toBe(quest.id)
  })

  it("brings Death's job only after he has been invited", () => {
    const v = startVoyage(DAY)
    expect(act(v, { type: "acceptQuest", id: "q-trail-remember" })).toBe(v)
    expect(trailStates(v)).toHaveLength(TRAILS.length - 1)
    const tea = act(v, { type: "care", change: { do: "talk", crew: "death" } })
    expect(trailStates(tea)).toHaveLength(TRAILS.length)
    expect(take(tea, "q-trail-remember").stars).toHaveLength(1)
  })

  it("never opens a chapter's or a room's jobs early", () => {
    const v = startVoyage(DAY)
    for (const q of QUEST_CATALOGUE.filter((x) => x.room !== "trail")) expect(act(v, { type: "acceptQuest", id: q.id })).toBe(v)
  })

  it("lets two jobs be done at different sizes on the same day", () => {
    let v = act(startVoyage(DAY), { type: "acceptQuest", id: "q-trail-work" }, { type: "acceptQuest", id: "q-trail-wash" })
    v = act(v, { type: "replace", id: "q-trail-work", route: "stretch" }, { type: "replace", id: "q-trail-wash", route: "smaller" })
    v = ["q-trail-work", "q-trail-wash"].reduce(finish, v)
    expect(v.completed.map((c) => c.route)).toEqual(["stretch", "smaller"])
    expect(v.stars).toHaveLength(2)
  })
})

describe("what would you like", () => {
  it("gives every answer a quiet way and a livelier one, and only offers jobs that are open", () => {
    for (const i of INTENTIONS) {
      expect(i.ways.map((w) => w.kind)).toEqual(["quiet", "lively"])
      for (const w of i.ways) if (w.quest) expect(trailStates(startVoyage(DAY)).map((t) => t.quest.id)).toContain(w.quest)
    }
  })
})

describe("star editions, sheets and a hundred stars", () => {
  it("dresses a crew job's star in its giver's edition, and leaves it Green", () => {
    const v = take(startVoyage(DAY), "q-trail-make")
    expect(v.stars[0].colour).toBe("green")
    expect(editionFor("q-trail-make")?.id).toBe("pollen")
    expect(editionFor("wash")).toBeNull()
    expect(searchStarBook(starBook(v), "amber pollen")[0].entries).toHaveLength(1)
  })

  it("keeps a hundred stars across several charts, and a finished sheet never changes", () => {
    let v = startVoyage(DAY)
    for (let i = 0; i < 25; i++) v = rollDay(DEFAULTS.reduce(finish, v), nextDay(v.day))
    expect(v.stars.length).toBeGreaterThan(100)
    const pages = starBook(v)
    expect(pages.reduce((n, p) => n + p.entries.length, 0)).toBe(v.stars.length)
    const steps = (x: Voyage) => sheets(starBook(x).find((p) => p.chart.id === "first-steps")!)
    const [current, finished] = steps(v)
    expect(finished).toMatchObject({ number: 1, finished: true })
    expect(finished.entries).toHaveLength(SHEET_SIZE)
    expect(current).toMatchObject({ number: 2, finished: false })
    expect(steps(finish(v, "bed"))[1]).toEqual(finished)
  })
})

describe("living marks", () => {
  it("draws lines from different days, and keeps them after a gap", () => {
    expect(sigils(startVoyage(DAY))).toEqual([])
    for (const lines of Object.values(SIGIL_LINES)) expect(lines).toHaveLength(SIGIL_DAYS.length)
    let v = finish(startVoyage(DAY), "bed")
    // More in one day draws no faster.
    v = take(v, "q-trail-rest")
    expect(sigils(v)).toMatchObject([{ days: 1, lines: 1, today: true }])
    v = finish(rollDay(v, "2026-12-26"), "bed")
    v = finish(rollDay(v, "2027-03-01"), "bed")
    expect(sigils(v)[0]).toMatchObject({ days: 3, lines: 2 })
    expect(sigils(rollDay(v, "2028-01-01"))[0]).toMatchObject({ lines: 2, today: false })
  })
})

describe("the last page", () => {
  const first3 = (course: "tavern" | "flower") => questsFor(course).slice(0, 3).map((q) => q.id)
  const chapters = (first: "tavern" | "flower") => {
    const other = first === "tavern" ? "flower" : "tavern"
    let v = act(DEFAULTS.reduce(finish, startVoyage(DAY)), { type: "chooseCourse", course: first }, { type: "setOff" })
    v = first3(first).reduce(take, v)
    v = act(v, { type: "chooseLaterCourse", course: other })
    return { v, finishOther: (x: Voyage) => first3(other).reduce(take, x) }
  }

  it.each(["tavern", "flower"] as const)("ends the voyage once both chapters and the chest are done, starting with %s", (first) => {
    const { v, finishOther } = chapters(first)
    expect(act(v, { type: "openChest" }, { type: "turnLastPage" }).lastPage).toBeUndefined()
    const both = act(finishOther(v), { type: "openChest" })
    const done = act(both, { type: "turnLastPage" })
    expect(done).toEqual({ ...both, lastPage: DAY })
    expect(act(done, { type: "turnLastPage" })).toBe(done)
    const scene = responseFor(both, done)!
    expect(scene.title).toBe(LAST_PAGE.title)
    expect(scene.result).toContain("with a friend")
    expect(scene.stars).toEqual([])
    // Jobs and stars carry on afterwards.
    expect(take(done, "q-trail-home").stars.length).toBeGreaterThan(done.stars.length)
  })
})
