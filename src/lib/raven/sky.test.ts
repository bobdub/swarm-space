import { beforeEach, describe, expect, it } from "vitest"
import { cabinScene } from "./boarding"
import { FORMING_LINES, constellations, huntHint, unnamed } from "./constellations"
import { ALL_LEGENDS, LEGENDS } from "./legends"
import { LIGHT_LINES, emptyLetterbox, postLight, waitingLights } from "./lights"
import { practiceRewards } from "./rewards"
import { responseFor } from "./scenes"
import { MAX_LIGHT_LINE, chartStars, skyProgress, type SkyEntry } from "./sky"
import { starBook } from "./starBook"
import { lookAt, lookTargets } from "./talk"
import { applyAction, finish, nextDay, rollDay, startVoyage, type Voyage } from "./voyage"

const START = "2026-12-01"
const FIVE = ["bed", "wash", "galley", "work", "greeting"]

/** `n` days of the given goals, one after another, or `gap` days apart. */
function live(v: Voyage, n: number, goals = FIVE, gap = 1): Voyage {
  for (let i = 0; i < n; i++) {
    for (const g of goals) v = finish(v, g)
    for (let d = 0; d < gap; d++) v = rollDay(v, nextDay(v.day))
  }
  return v
}

/** Gentle throughout, so five goals always make a Silver Star. */
const gentle = (day = START) => applyAction(startVoyage(day), { type: "keepGentle", on: true })
const week = () => live(gentle(), 7)

describe("forming a constellation", () => {
  it("takes seven Silver Stars from seven different days", () => {
    const six = live(gentle(), 6)
    expect(six.sky).toBeUndefined()
    expect(skyProgress(six)).toEqual({ silvers: 6, days: 6 })
    const v = live(six, 1)
    expect(v.sky).toEqual([{ until: "milestone:7", day: "2026-12-07" }])
    expect(skyProgress(v)).toEqual({ silvers: 0, days: 0 })
  })

  it("can’t be rushed by ticking more in a day", () => {
    let v = gentle()
    for (let i = 0; i < 10; i++) v = applyAction(v, { type: "add", label: `Extra ${i}` })
    const goals = v.goals.map((g) => g.id)
    v = live(v, 6, goals)
    expect(skyProgress(v)).toEqual({ silvers: 18, days: 6 })
    expect(v.sky).toBeUndefined()
    v = live(v, 1, ["bed", "wash", "galley", "work", "greeting"])
    expect(v.sky).toHaveLength(1)
    // Every Silver Star that was waiting went into it.
    expect(constellations(v)[0].stars.filter((s) => s.colour === "silver")).toHaveLength(19)
  })

  it("doesn’t mind gaps", () => {
    expect(live(gentle(), 7, FIVE, 30).sky).toHaveLength(1)
  })

  it("keeps every star and pays nothing", () => {
    const v = week()
    expect(v.stars).toHaveLength(42)
    expect(practiceRewards(v)).toHaveLength(7)
    expect(starBook(v).reduce((n, p) => n + p.entries.length, 0)).toBe(42)
    expect(constellations(v)[0].stars).toEqual(v.stars)
  })

  it("starts a fresh chart on the cabin door", () => {
    const v = week()
    expect(chartStars(v)).toEqual([])
    expect(cabinScene(v)).toMatchObject({ chart: [], chartRanks: [] })
    expect(cabinScene(v).sky).toHaveLength(1)
    expect(cabinScene(finish(v, "bed")).chart).toEqual(["green"])
    expect(lookAt("chart", v).text).toMatch(/fresh chart/i)
  })

  it("leaves a sky formed under other numbers as it was", () => {
    const old: SkyEntry[] = [{ until: "milestone:3", day: "2026-12-03", name: "Three" }]
    const v = live({ ...live(gentle(), 3), sky: old }, 7)
    expect(v.sky?.map((e) => e.until)).toEqual(["milestone:3", "milestone:10"])
    expect(constellations(v)[0]).toMatchObject({ title: "Three", number: 1 })
  })

  it("joins up what an older save had already earned", () => {
    const { sky: _sky, ...old } = live(gentle(), 14)
    expect(finish(old, "bed").sky).toHaveLength(2)
  })
})

describe("naming it", () => {
  it("takes its area from where most of the stars came from", () => {
    let v = applyAction(gentle(), { type: "add", label: "Practise the banjo" })
    for (const g of ["bed", "wash", "work", "greeting"]) v = applyAction(v, { type: "remove", id: g })
    v = applyAction(v, { type: "split", id: "galley", steps: ["one", "two", "three"] })
    for (let d = 0; d < 40 && !v.sky; d++) {
      for (const s of ["one", "two", "three", "own-1"]) v = finish(v, s)
      v = rollDay(v, nextDay(v.day))
    }
    expect(constellations(v)[0].area).toBe("galley")
    expect(LEGENDS.galley.map((l) => l.name)).toContain(constellations(v)[0].title)
  })

  it("gives someone with the same routine a different part of it each time", () => {
    const sky = constellations(live(gentle(), 35))
    expect(sky).toHaveLength(5)
    expect(new Set(sky.map((c) => c.area)).size).toBe(5)
  })

  it("never offers a name that is already up there", () => {
    let v = gentle()
    for (const g of ["bed", "wash", "work", "greeting"]) v = applyAction(v, { type: "remove", id: g })
    v = live(v, 35 * 5, ["galley"])
    const titles = constellations(v).map((c) => c.title)
    expect(titles).toHaveLength(5)
    expect(new Set(titles).size).toBe(5)
    expect(titles[3]).toMatch(/^The Second /)
  })

  it("takes Otto’s idea or the player’s own, and can be renamed", () => {
    let v = week()
    const c = unnamed(v)!
    const idea = c.ideas[1]
    v = applyAction(v, { type: "nameConstellation", until: c.until, name: idea.name, legend: idea.legend.id })
    expect(unnamed(v)).toBeNull()
    expect(constellations(v)[0]).toMatchObject({ title: idea.name, told: idea.legend })
    v = applyAction(v, { type: "nameConstellation", until: c.until, name: "  Grandad’s Shed " })
    expect(constellations(v)[0]).toMatchObject({ title: "Grandad’s Shed", told: idea.legend })
    expect(applyAction(v, { type: "nameConstellation", until: c.until, name: "  " })).toBe(v)
    expect(applyAction(v, { type: "nameConstellation", until: "milestone:99", name: "Nope" })).toBe(v)
  })
})

describe("what the crew say", () => {
  it("announces it, then tells the legend once it is named", () => {
    const before = live(gentle(), 6)
    let v = before
    for (const g of FIVE.slice(0, 4)) v = finish(v, g)
    const after = finish(v, "greeting")
    expect(responseFor(v, after)!.result).toMatch(/7 Silver Stars have joined into a constellation/)
    const c = unnamed(after)!
    const named = applyAction(after, { type: "nameConstellation", until: c.until, name: "Grandad’s Shed", legend: c.ideas[0].legend.id })
    const scene = responseFor(after, named)!
    expect(scene.title).toBe("Grandad’s Shed")
    expect(scene.lines).toEqual(expect.arrayContaining([...c.ideas[0].legend.story]))
    expect(scene.result).toContain(huntHint(c).figure)
  })

  it("has three complete legends for every part of life", () => {
    expect(new Set(ALL_LEGENDS.map((l) => l.id)).size).toBe(ALL_LEGENDS.length)
    expect(new Set(ALL_LEGENDS.map((l) => l.name)).size).toBe(ALL_LEGENDS.length)
    for (const legends of Object.values(LEGENDS)) expect(legends).toHaveLength(3)
    for (const l of ALL_LEGENDS) {
      expect(l.points).toHaveLength(7)
      expect([...new Set(l.lines.flat())].sort()).toEqual([0, 1, 2, 3, 4, 5, 6])
      for (const [x, y] of l.points) expect(Math.min(x, y) >= 0 && Math.max(x, y) <= 10).toBe(true)
      expect(l.story.length).toBeGreaterThan(1)
    }
  })

  it("never praises, and no line is used twice", () => {
    const lines = [...ALL_LEGENDS.flatMap((l) => l.story), ...FORMING_LINES.flat()].map((l) => l.text)
    for (const l of [...lines, ...LIGHT_LINES]) expect(l).not.toMatch(/great job|well done|amazing|proud of you|keep it up/i)
    expect(new Set(lines).size).toBe(lines.length)
  })
})

describe("a light", () => {
  const send = (v: Voyage, n: number, to: string, line = "Kettle’s on."): Voyage => applyAction(v, { type: "sendLight", until: v.sky![n].until, to, line })

  it("goes once per constellation, and once a week to the same person", () => {
    const start = live(gentle(), 14)
    expect(start.sky).toHaveLength(2)
    const one = send(start, 0, "fern")
    expect(one.sky![0].light).toEqual({ to: "fern", day: start.day, line: "Kettle’s on." })
    expect(send(one, 0, "moss")).toBe(one)
    expect(send(one, 1, "fern")).toBe(one)
    expect(send(one, 1, "moss").sky![1].light?.to).toBe("moss")
    let later = one
    for (let i = 0; i < 7; i++) later = rollDay(later, nextDay(later.day))
    expect(send(later, 1, "fern").sky![1].light?.to).toBe("fern")
  })

  it("changes no stars, on either side", () => {
    const v = week()
    const sent = send(v, 0, "fern")
    expect(sent.stars).toBe(v.stars)
    const fern = startVoyage(START)
    const lantern = { id: "a", from: "Moss", line: "Kettle’s on.", day: START }
    const got = applyAction(fern, { type: "hangLantern", lantern })
    expect(got).toEqual({ ...fern, lanterns: [lantern] })
    expect(cabinScene(got).lantern).toBe(true)
    expect(responseFor(fern, got)!.result).toContain("Kettle’s on.")
    expect(applyAction(got, { type: "hangLantern", lantern })).toBe(got)
    expect(lookTargets(got).map((t) => t.id)).toContain("lantern")
    expect(applyAction(got, { type: "stowLantern", id: "a" }).lanterns).toEqual([])
  })

  it("ignores an empty line and trims a long one", () => {
    const v = week()
    expect(send(v, 0, "fern", "  ")).toBe(v)
    expect(send(v, 0, "fern", "x".repeat(500)).sky![0].light!.line).toHaveLength(MAX_LIGHT_LINE)
  })

  describe("in the pretend letterbox", () => {
    beforeEach(() => localStorage.clear())

    it("carries a line and a name, and nothing else", () => {
      postLight("fern", "moss", "Kettle’s on.", START)
      const [l, ...rest] = waitingLights("fern")
      expect(rest).toEqual([])
      expect(l).toEqual({ id: expect.any(String), from: "Moss", line: "Kettle’s on.", day: START })
      expect(waitingLights("moss")).toEqual([])
      emptyLetterbox("fern")
      expect(waitingLights("fern")).toEqual([])
    })

    it("survives rubbish in storage", () => {
      localStorage.setItem("raven.sim.lights.fern", '[{"id":1},"x",null]')
      expect(waitingLights("fern")).toEqual([])
      localStorage.setItem("raven.sim.lights.fern", "{")
      expect(waitingLights("fern")).toEqual([])
    })
  })
})
