import { describe, expect, it } from "vitest"
import {
  CREW,
  DEFAULT_PREFS,
  askLines,
  courseOffered,
  doneLines,
  printableList,
  sceneCues,
} from "./crew"
import { PRACTICE_REWARD_LABEL, awardMilestones, practiceRewards, progress } from "./rewards"
import {
  applyAction,
  chooseCourse,
  finish,
  rankGoal,
  replaceRoute,
  rollDay,
  splitGoal,
  startVoyage,
  type Voyage,
} from "./voyage"

const MORNING = ["bed", "wash", "galley", "work", "greeting"]
const run = (v: Voyage, ids: string[]) => ids.reduce(finish, v)
const silver = (v: Voyage) => v.stars.filter((s) => s.colour === "silver")

describe("stars and milestones", () => {
  it("gives many stars but only one milestone", () => {
    let v = splitGoal(startVoyage("2026-12-19"), "galley", ["cup", "bench"])
    for (const id of ["bed", "wash", "cup", "bench", "work", "greeting", "greeting"])
      v = finish(v, id)
    expect(progress(v)).toEqual({ goals: 5, milestones: 1, remainder: 0 })
    expect(v.stars.filter((s) => s.colour === "silver")).toHaveLength(1)
    expect(chooseCourse(v, "flower").course).toBe("flower")
  })

  it("persists each star's unique source and parent occurrence", () => {
    const v = run(splitGoal(startVoyage("2026-12-19"), "galley", ["cup", "bench"]), ["bed", "wash", "cup", "bench", "work", "greeting"])
    const sources = v.stars.map((s) => s.source)
    expect(new Set(sources).size).toBe(sources.length)
    expect(v.stars.find((s) => s.source === "2026-12-19:galley:cup")).toEqual({ source: "2026-12-19:galley:cup", colour: "green", occurrence: "2026-12-19:galley" })
    expect(silver(v)).toEqual([{ source: "milestone:1", colour: "silver", occurrence: null }])
    expect(v.stars).toHaveLength(7) // six green (two for the split galley) and one silver
  })

  it("gives five green stars and one silver for an unsplit morning", () => {
    const v = run(startVoyage("2026-12-19"), MORNING)
    expect(progress(v)).toEqual({ goals: 5, milestones: 1, remainder: 0 })
    expect(v.stars.filter((s) => s.colour === "green")).toHaveLength(5)
    expect(silver(v)).toHaveLength(1)
  })

  it("counts four plus one across midnight as one milestone", () => {
    let v = run(startVoyage("2026-12-19"), ["bed", "wash", "galley", "work"])
    expect(progress(v)).toEqual({ goals: 4, milestones: 0, remainder: 4 })
    expect(silver(v)).toHaveLength(0)
    v = finish(rollDay(v, "2026-12-20"), "bed")
    expect(progress(v)).toEqual({ goals: 5, milestones: 1, remainder: 0 })
    expect(silver(v)).toHaveLength(1)
    v = finish(v, "wash")
    expect(progress(v)).toEqual({ goals: 6, milestones: 1, remainder: 1 })
    expect(silver(v)).toHaveLength(1)
  })

  it("counts the quiet alternative to a greeting the same", () => {
    const v = run(replaceRoute(startVoyage("2026-12-19"), "greeting", "alt"), MORNING)
    expect(v.completed.find((c) => c.goal === "greeting")?.route).toBe("alt")
    expect(progress(v).milestones).toBe(1)
  })

  it("earns exactly the same stars however goals are ranked", () => {
    const plain = run(startVoyage("2026-12-19"), MORNING)
    const ranked = run(MORNING.reduce((v, id) => rankGoal(v, id, 3), startVoyage("2026-12-19")), MORNING)
    const sources = (v: Voyage) => v.stars.map((s) => s.source)
    expect(sources(ranked)).toEqual(sources(plain))
    expect(progress(ranked)).toEqual(progress(plain))
    expect(sources(rankGoal(ranked, "bed", 1))).toEqual(sources(plain))
  })

  it("offers each milestone once", () => {
    const v = run(startVoyage("2026-12-19"), MORNING)
    expect(awardMilestones(v)).toBe(v)
    expect(finish(v, "greeting")).toBe(v)
    const ten = run(rollDay(v, "2026-12-20"), MORNING)
    expect(silver(ten).map((s) => s.source)).toEqual(["milestone:1", "milestone:2"])
  })

  it("keeps simulated rewards labelled, valueless and derived from silver stars", () => {
    expect(practiceRewards(run(startVoyage("2026-12-19"), ["bed", "wash"]))).toEqual([])
    const v = run(startVoyage("2026-12-19"), MORNING)
    expect(practiceRewards(v)).toEqual([{ source: "milestone:1", label: PRACTICE_REWARD_LABEL, amount: 1, unit: "demo token", simulated: true }])
    expect(PRACTICE_REWARD_LABEL).toBe("Practice reward · 1 demo token · no value")
    expect(Object.keys(v).sort()).toEqual(["completed", "course", "day", "goals", "mainGoal", "stars", "steps", "version"])
  })
})

describe("split goals", () => {
  it("counts the parent once however many steps it has", () => {
    let v = splitGoal(startVoyage("2026-12-19"), "galley", ["cup", "bench", "floor"])
    v = run(v, ["cup", "cup", "bench"])
    expect(progress(v).goals).toBe(0)
    v = finish(v, "floor")
    expect(progress(v).goals).toBe(1)
    expect(v.stars).toHaveLength(3)
    expect(finish(v, "floor")).toBe(v)
  })

  it("cleans step names and refuses clashes", () => {
    const v = startVoyage("2026-12-19")
    expect(splitGoal(v, "galley", [" cup ", "cup", ""]).goals[2].steps).toEqual(["cup"])
    expect(splitGoal(v, "galley", ["bed"])).toBe(v)
    const one = splitGoal(v, "galley", ["cup"])
    expect(splitGoal(one, "work", ["cup"])).toBe(one)
    expect(splitGoal(one, "galley", ["cup"])).toBe(one)
    expect(splitGoal(v, "nope", ["cup"])).toBe(v)
  })

  it("will not re-split a goal already done today", () => {
    const v = finish(startVoyage("2026-12-19"), "galley")
    expect(splitGoal(v, "galley", ["cup"])).toBe(v)
  })

  it("joins a split goal back up with an empty list", () => {
    const v = splitGoal(splitGoal(startVoyage("2026-12-19"), "galley", ["cup"]), "galley", [])
    expect(v.goals[2].steps).toBeUndefined()
    expect(progress(finish(v, "galley")).goals).toBe(1)
  })

  it("completes the parent when a re-split leaves only finished steps", () => {
    let v = finish(splitGoal(startVoyage("2026-12-19"), "galley", ["cup", "bench"]), "cup")
    v = splitGoal(v, "galley", ["cup"])
    expect(progress(v).goals).toBe(1)
    expect(v.stars).toHaveLength(1)
  })

  it("splits through applyAction", () => {
    const v = applyAction(startVoyage("2026-12-19"), { type: "split", id: "galley", steps: ["cup", "bench"] })
    expect(v.goals[2].steps).toEqual(["cup", "bench"])
  })
})

describe("course choice", () => {
  it("is offered only after a milestone", () => {
    const early = run(startVoyage("2026-12-19"), ["bed", "wash"])
    expect(courseOffered(early)).toBe(false)
    expect(chooseCourse(early, "tavern")).toBe(early)
    const ready = run(startVoyage("2026-12-19"), MORNING)
    expect(courseOffered(ready)).toBe(true)
  })

  it("persists the chosen story across days and cannot be switched in the same save", () => {
    const v = applyAction(run(startVoyage("2026-12-19"), MORNING), { type: "chooseCourse", course: "tavern" })
    expect(v.course).toBe("tavern")
    expect(courseOffered(v)).toBe(false)
    expect(chooseCourse(v, "flower")).toBe(v)
    const later = rollDay(v, "2027-01-19")
    expect(later.course).toBe("tavern")
    // Today's routine starts fresh; the slipper story, the Silver Star and the course stay.
    expect(sceneCues(later).map((c) => c.id)).toEqual(["slipperUnderBunk", "slipperOnDesk", "flowerInSlipper", "silverStar", "pawTrailToTavern"])
  })

  it("ignores an unknown course", () => {
    const v = run(startVoyage("2026-12-19"), MORNING)
    expect(chooseCourse(v, "wallet" as never)).toBe(v)
  })
})

describe("crew content", () => {
  it("covers every default goal with a giver, lines and a visible change", () => {
    let v = startVoyage("2026-12-19")
    for (const id of MORNING) {
      const q = CREW[id as keyof typeof CREW]
      expect(q.giver).toBeTruthy()
      expect(q.done.length).toBeGreaterThan(0)
      expect(q.doneMore.length).toBeGreaterThan(1)
      const before = sceneCues(v).length
      v = finish(v, id)
      expect(sceneCues(v).length).toBeGreaterThan(before)
    }
    expect(doneLines("bed")[0]).toEqual({ speaker: "Roger", text: "One member of the crew has successfully left their bunk." })
  })

  it("turns dialogue and motion off", () => {
    const quiet = { dialogue: false, motion: false }
    expect(askLines("bed", quiet)).toEqual([])
    expect(doneLines("bed", quiet)).toEqual([])
    const v = run(startVoyage("2026-12-19"), ["bed"])
    expect(sceneCues(v, DEFAULT_PREFS).some((c) => c.animate)).toBe(true)
    expect(sceneCues(v, quiet).every((c) => !c.animate && c.text)).toBe(true)
  })

  it("derives today's cabin from completed actions", () => {
    let v = startVoyage("2026-12-19")
    expect(sceneCues(v)).toEqual([])
    v = run(v, ["bed", "wash"])
    expect(sceneCues(v).map((c) => c.id)).toEqual(["bunkLight", "slipperUnderBunk", "bobSecondTowel", "dampPawPrints"])
    // A new morning: the routine resets, the slipper that was found stays found.
    expect(sceneCues(rollDay(v, "2026-12-20")).map((c) => c.id)).toEqual(["slipperUnderBunk"])
  })

  it("prints the list in the player's order with steps", () => {
    let v = splitGoal(startVoyage("2026-12-19"), "galley", ["cup", "bench"])
    v = applyAction(finish(finish(v, "bed"), "cup"), { type: "reorder", id: "galley", to: 0 })
    expect(printableList(v).slice(0, 5)).toEqual([
      "Start my day",
      "[ ] Clean the kitchen · Robert the Wizard",
      "    [x] cup",
      "    [ ] bench",
      "[x] Get out of bed · Roger and Mike",
    ])
  })
})
