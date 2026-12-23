import { describe, expect, it } from "vitest"
import { applyAction, finish, splitGoal, startVoyage, rollDay, type Voyage } from "./voyage"
import { SCENE_ART, openingScene, responseFor, welcomeScene } from "./scenes"
import { lookAt, talkLines, CREW_ROSTER } from "./talk"
import { doneLines, slippers, CREW } from "./crew"

const quiet = { dialogue: false, motion: false }
const run = (v: Voyage, ids: string[]) => ids.reduce(finish, v)

describe("crew responses", () => {
  it("plays the canonical bunk scene and the first slipper on the first tick", () => {
    const before = startVoyage("2026-12-19")
    const s = responseFor(before, finish(before, "bed"))!
    expect(s.title).toBe("Get out of bed · logged")
    expect(s.lines.map((l) => l.text)).toContain("As far as the floor.")
    expect(s.lines.map((l) => l.text)).toContain("There’s a slipper under the bunk.")
    expect(s.stars).toEqual(["green"])
    expect(s.reward).toBe(false)
  })

  it("does not replay discoveries or repeat the same lines on later days", () => {
    const day1 = finish(startVoyage("2026-12-19"), "bed")
    const day2 = rollDay(day1, "2026-12-20")
    const s = responseFor(day2, finish(day2, "bed"))!
    expect(s.lines.map((l) => l.text)).not.toContain("There’s a slipper under the bunk.")
    expect(s.lines).not.toEqual(CREW.bed.done)
    // Four days in a row give four different scenes.
    const scenes = [1, 2, 3, 4].map((n) => JSON.stringify(doneLines("bed", undefined, n)))
    expect(new Set(scenes).size).toBe(4)
  })

  it("reaches the milestone once, with Botty's practice reward and Otto's offer", () => {
    const four = run(startVoyage("2026-12-19"), ["bed", "wash", "galley", "work"])
    const five = finish(four, "greeting")
    const s = responseFor(four, five)!
    expect(s.reward).toBe(true)
    expect(s.stars).toEqual(["green", "silver"])
    expect(s.lines.some((l) => l.speaker === "Botty")).toBe(true)
    expect(s.lines.some((l) => l.text.startsWith("Two ways on from here"))).toBe(true)
    expect(s.result).toContain("Practice reward · 1 demo token · no value")
    expect(responseFor(five, finish(five, "greeting"))).toBeNull()
  })

  it("shows the MTCG flight for the first token and ship clips on return", () => {
    const four = run(startVoyage("2026-12-19"), ["bed", "wash", "galley", "work"])
    expect(responseFor(four, finish(four, "greeting"))!.art).toBe(SCENE_ART.token)
    const v = finish(startVoyage("2026-12-19"), "bed")
    expect(welcomeScene(v, "2026-12-19")!.art).toBeUndefined()
    expect(welcomeScene(v, "2026-12-21")!.art).toBe(SCENE_ART.morning)
    expect(welcomeScene(v, "2027-01-19")!.art).toBe(SCENE_ART.homecoming)
    for (const a of [SCENE_ART.token, SCENE_ART.morning, SCENE_ART.homecoming]) expect(a.video).toMatch(/^\/raven\/ship\/.+\.mp4$/)
  })

  it("finds both slippers and the flower whatever the order", () => {
    let v = startVoyage("2026-12-19")
    v = finish(v, "greeting")
    expect(slippers(v)).toEqual({ found: 0, flower: false })
    const before = v
    v = finish(v, "work")
    expect(slippers(v)).toEqual({ found: 1, flower: true })
    const s = responseFor(before, v)!
    expect(s.result).toContain("Dan’s flower has found its slipper.")
  })

  it("names a split step and its own line", () => {
    const v = splitGoal(startVoyage("2026-12-19"), "galley", ["cup", "bench"])
    const s = responseFor(v, finish(v, "cup"))!
    expect(s.title).toBe("cup · one step")
    expect(s.lines[0].speaker).toBe("Robert")
  })

  it("notices a job ranked hard when it is done, and stays quiet about ranking itself", () => {
    const v = startVoyage("2026-12-19")
    const hard = applyAction(v, { type: "rank", id: "bed", rank: 3 })
    expect(responseFor(v, hard)).toBeNull()
    const s = responseFor(hard, finish(hard, "bed"))!
    expect(s.lines.map((l) => l.text).join(" ")).toContain("You marked that one hard")
    expect(s.stars).toEqual(["green"])
    const easy = applyAction(v, { type: "rank", id: "bed", rank: 1 })
    expect(responseFor(easy, finish(easy, "bed"))!.lines).toEqual(responseFor(v, finish(v, "bed"))!.lines)
  })

  it("describes the course choice and that the wallet is still missing", () => {
    const v = run(startVoyage("2026-12-19"), ["bed", "wash", "galley", "work", "greeting"])
    const s = responseFor(v, applyAction(v, { type: "chooseCourse", course: "tavern" }))!
    expect(s.title).toBe("Follow the paw prints")
    expect(s.result).toContain("The wallet is still missing.")
  })

  it("keeps every result in plain words when dialogue is off", () => {
    const v = startVoyage("2026-12-19")
    const s = responseFor(v, finish(v, "bed"), quiet)!
    expect(s.lines).toEqual([])
    expect(s.result).toContain("one slipper")
    expect(openingScene(quiet).lines).toEqual([])
  })

  it("speaks in different voices: no generic praise", () => {
    const all = Object.values(CREW).flatMap((q) => [...q.ask, ...q.done, ...q.doneMore.flat()])
    for (const l of all) expect(l.text).not.toMatch(/great job|well done|amazing|proud of you|keep it up/i)
    expect(new Set(all.map((l) => l.speaker)).size).toBeGreaterThanOrEqual(7)
  })
})

describe("welcome back", () => {
  it("says nothing on a first visit, and nothing is overdue after a gap", () => {
    expect(welcomeScene(startVoyage("2026-12-19"), "2026-12-19")).toBeNull()
    const v = finish(startVoyage("2026-12-19"), "bed")
    expect(welcomeScene(v, "2026-12-19")!.title).toBe("Back aboard")
    expect(welcomeScene(v, "2026-12-21")!.lines[0].text).toContain("Nothing is overdue")
    const month = welcomeScene(v, "2027-01-19")!
    expect(month.title).toBe("Welcome back")
    expect(month.lines[0].text).toContain("away 31 days")
  })
})

describe("looking around and talking", () => {
  it("changes what you find with the story", () => {
    const v = startVoyage("2026-12-19")
    expect(lookAt("slipper", v).text).toContain("No slippers")
    expect(lookAt("slipper", finish(v, "bed")).text).toContain("One slipper is under the bunk")
    expect(lookAt("slipper", run(v, ["bed", "work", "greeting"])).text).toContain("flower")
    expect(lookAt("towel", finish(v, "wash")).text).toContain("second towel")
    expect(lookAt("desk", rollDay(finish(v, "work"), "2026-12-20")).text).toContain("fresh list")
  })

  it("walks through lines on repeated taps and goes quiet when asked", () => {
    const v = startVoyage("2026-12-19")
    expect(talkLines("mike", v, 0)).not.toEqual(talkLines("mike", v, 1))
    expect(talkLines("mike", v, 0, quiet)).toEqual([])
    expect(talkLines("storyella", v, 0)[0].text).toBe("oooooooooo")
  })

  it("lists Death as an invited visitor only", () => {
    const death = CREW_ROSTER.find((c) => c.id === "death")!
    expect(death.aboard).toBe(false)
    expect(death.role).toContain("Never because you missed something")
  })
})
