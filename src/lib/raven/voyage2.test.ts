import { describe, expect, it } from "vitest"
import {
  applyAction,
  chapterOpen,
  cluesFound,
  finish,
  labelFor,
  nextDay,
  rollDay,
  startVoyage,
  voyage2Open,
  type Voyage,
} from "./voyage"
import { progress } from "./rewards"
import { CHAPTERS, chapterStates } from "./chapters"
import { QUEST_CATALOGUE, questsFor } from "./questCatalogue"
import { responseFor, welcomeScene } from "./scenes"
import { askLines, doneLines, giverFor, routeOptions } from "./crew"
import { cabinScene } from "./boarding"
import { lookAt, lookTargets } from "./talk"

const DAY1 = "2026-12-19"
const DAY2 = "2026-12-20"
const run = (v: Voyage, ids: string[]) => ids.reduce(finish, v)

/** A finished Voyage 1 morning with the course chosen on day 1. */
function morning(course: "tavern" | "flower" = "tavern"): Voyage {
  const v = run(startVoyage(DAY1), ["bed", "wash", "galley", "work", "greeting"])
  return applyAction(v, { type: "chooseCourse", course })
}

const tavern = questsFor("tavern").map((q) => q.id)
const flower = questsFor("flower").map((q) => q.id)

describe("Voyage 2 opens the morning after the course", () => {
  it("waits for the next morning, then opens on its own", () => {
    const v = morning()
    expect(v.setOffDay).toBe(DAY2)
    expect(voyage2Open(v)).toBe(false)
    expect(chapterStates(v)[0]).toMatchObject({ waiting: true, open: false })
    const day2 = rollDay(v, DAY2)
    expect(voyage2Open(day2)).toBe(true)
    expect(chapterOpen(day2, "tavern")).toBe(true)
    expect(chapterOpen(day2, "flower")).toBe(false)
  })

  it("can set off early, once, and only after a course", () => {
    expect(applyAction(startVoyage(DAY1), { type: "setOff" })).toEqual(startVoyage(DAY1))
    const v = applyAction(morning(), { type: "setOff" })
    expect(v.setOffDay).toBe(DAY1)
    expect(voyage2Open(v)).toBe(true)
    expect(applyAction(v, { type: "setOff" })).toBe(v)
  })

  it("opens straight away for saves from before Voyage 2", () => {
    const old: Voyage = { ...run(startVoyage(DAY1), ["bed", "wash", "galley", "work", "greeting"]), course: "tavern" }
    expect(voyage2Open(old)).toBe(true)
  })

  it("starts day 2 with the chapter instead of the usual welcome, until a job is taken on", () => {
    const v = morning("flower")
    const s = welcomeScene(v, DAY2)!
    expect(s.title).toBe("Voyage 2 · Flower-Song")
    expect(s.art?.src).toContain("flower-song")
    const taken = applyAction(rollDay(v, DAY2), { type: "acceptQuest", id: "q-flower-rest" })
    expect(welcomeScene(taken, DAY2)!.title).toBe("A new morning")
    // The same day it was chosen, the usual welcome still applies.
    expect(welcomeScene(v, DAY1)!.title).toBe("Back aboard")
  })

  it("plays the chapter opening when the day rolls over or the player sets off", () => {
    const v = morning()
    const rolled = responseFor(v, rollDay(v, DAY2))!
    expect(rolled.title).toBe("Voyage 2 · Under the floorboard")
    expect(rolled.lines.map((l) => l.text)).toContain("Follow the cat.")
    const early = responseFor(v, applyAction(v, { type: "setOff" }))!
    expect(early.title).toBe("Voyage 2 · Under the floorboard")
    expect(early.art?.src).toContain("tavern-hearth")
  })
})

describe("crew quests from the catalogue", () => {
  it("joins the list as an ordinary goal with routes, giver and lines", () => {
    const v = applyAction(rollDay(morning(), DAY2), { type: "acceptQuest", id: "q-tavern-move" })
    const goal = v.goals.at(-1)!
    expect(goal.id).toBe("q-tavern-move")
    expect(labelFor(goal)).toBe("Move for five minutes")
    expect(labelFor({ id: "q-tavern-move", route: "smaller" })).toBe("Stand up and stretch")
    expect(giverFor("q-tavern-move")).toBe("Mike")
    expect(routeOptions("q-tavern-move")?.stretch).toBe("Go for a walk outside")
    expect(askLines("q-tavern-move")[0].speaker).toBe("Mike")
    const s = responseFor(rollDay(morning(), DAY2), v)!
    expect(s.title).toBe("Move for five minutes · on your list")
  })

  it("can't be taken from a chapter that isn't open, twice, or past the list limit", () => {
    const waiting = morning()
    expect(applyAction(waiting, { type: "acceptQuest", id: "q-tavern-eat" })).toBe(waiting)
    const open = rollDay(waiting, DAY2)
    expect(applyAction(open, { type: "acceptQuest", id: "q-flower-rest" })).toBe(open)
    expect(applyAction(open, { type: "acceptQuest", id: "q-made-up" })).toBe(open)
    const once = applyAction(open, { type: "acceptQuest", id: "q-tavern-eat" })
    expect(applyAction(once, { type: "acceptQuest", id: "q-tavern-eat" })).toBe(once)
  })

  it("earns stars and counts towards Silver like any goal", () => {
    let v = rollDay(morning(), DAY2)
    for (const id of tavern.slice(0, 5)) v = applyAction(v, { type: "acceptQuest", id })
    const before = progress(v).goals
    v = run(v, tavern.slice(0, 5))
    expect(progress(v).goals).toBe(before + 5)
    expect(v.stars.filter((s) => s.colour === "silver")).toHaveLength(2)
  })

  it("never uses generic praise, and rotates later-day lines", () => {
    for (const q of QUEST_CATALOGUE) {
      const all = [...q.ask, ...q.accept, ...q.done, ...q.doneMore.flat(), q.step]
      for (const l of all) expect(l.text).not.toMatch(/great job|well done|amazing|proud of you|keep it up/i)
      expect(q.id.startsWith("q-")).toBe(true)
      const scenes = [1, 2, 3].map((n) => JSON.stringify(doneLines(q.id, undefined, n)))
      expect(new Set(scenes).size).toBe(3)
    }
    for (const c of Object.values(CHAPTERS)) {
      for (const l of [...c.opening, ...c.finale, ...c.other.lines]) expect(l.text).not.toMatch(/great job|well done|amazing|proud of you|keep it up/i)
    }
  })

  it("never rewards eating less, weight or health readings", () => {
    for (const q of QUEST_CATALOGUE) {
      const text = [q.label, q.smaller, q.alt, q.stretch].join(" ")
      expect(text).not.toMatch(/weigh|calorie|diet|skip|less|fast|medic|dose|pill/i)
    }
  })
})

describe("clues, blooms and the finale", () => {
  const withQuests = (course: "tavern" | "flower", ids: string[]) =>
    ids.reduce((v, id) => applyAction(v, { type: "acceptQuest", id }), rollDay(morning(course), DAY2))

  it("finds a clue the first time each job is done, and keeps it after the job is removed", () => {
    let v = withQuests("tavern", tavern.slice(0, 2))
    const before = v
    v = finish(v, tavern[1])
    const s = responseFor(before, v)!
    expect(s.result).toContain("Clue 1 of 3 before the floorboard comes up.")
    expect(cluesFound(v, "tavern")).toEqual([tavern[1]])
    v = applyAction(v, { type: "remove", id: tavern[1] })
    expect(cluesFound(v, "tavern")).toEqual([tavern[1]])
    // The next day, doing it again finds nothing new.
    v = applyAction(rollDay(v, "2026-12-21"), { type: "acceptQuest", id: tavern[1] })
    const again = finish(v, tavern[1])
    expect(cluesFound(again, "tavern")).toHaveLength(1)
    expect(responseFor(v, again)!.result).not.toContain("Clue")
  })

  it("lifts the floorboard on the third clue, once, and offers the flower", () => {
    let v = withQuests("tavern", tavern.slice(0, 4))
    v = run(v, tavern.slice(0, 2))
    const before = v
    v = finish(v, tavern[2])
    const s = responseFor(before, v)!
    expect(s.title).toBe("The floorboard")
    expect(s.lines.map((l) => l.text)).toContain("WALLET MOVED FOR SAFEKEEPING. LOCATION: SAFE.")
    expect(s.result).toContain("brass key")
    expect(cabinScene(v)).toMatchObject({ floorboardLifted: true, tavernClues: 3 })
    const fourth = finish(v, tavern[3])
    expect(responseFor(v, fourth)!.title).not.toBe("The floorboard")
    expect(responseFor(v, fourth)!.result).toContain("Clue 4 found.")

    // The other heading opens at once, with Dan's lines first.
    expect(applyAction(before, { type: "chooseLaterCourse", course: "flower" })).toBe(before)
    const both = applyAction(v, { type: "chooseLaterCourse", course: "flower" })
    expect(both.laterCourse).toBe("flower")
    expect(chapterOpen(both, "flower")).toBe(true)
    const opened = responseFor(v, both)!
    expect(opened.title).toBe("Voyage 2 · Flower-Song")
    expect(opened.lines[0].speaker).toBe("Dan")
    expect(applyAction(both, { type: "chooseLaterCourse", course: "tavern" })).toBe(both)
    expect(cabinScene(both)).toMatchObject({ porthole: "flower", pawTrail: true })
  })

  it("grows blooms in order in the flower chapter", () => {
    let v = withQuests("flower", flower.slice(0, 3))
    v = run(v, [flower[2], flower[0]])
    expect(cabinScene(v).blooms).toEqual([flower[2], flower[0]])
    const before = v
    v = finish(v, flower[1])
    const s = responseFor(before, v)!
    expect(s.title).toBe("The porthole garden")
    expect(s.result).toContain("Bloom 3 of 3")
    expect(s.art?.src).toContain("flower-song")
  })

  it("only shows the floorboard and hearth once the tavern chapter is open", () => {
    const waiting = morning()
    expect(lookTargets(waiting).map((t) => t.id)).not.toContain("floorboard")
    const open = rollDay(waiting, DAY2)
    expect(lookTargets(open).map((t) => t.id)).toEqual(expect.arrayContaining(["floorboard", "hearth"]))
    expect(lookAt("floorboard", open).text).toContain("Mike is staring at it")
  })

  it("keeps the day helper honest across months", () => {
    expect(nextDay("2026-12-31")).toBe("2027-01-01")
    expect(nextDay("2028-02-28")).toBe("2028-02-29")
  })
})
