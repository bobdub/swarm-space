import { CHEST_ART } from "./chestArt"
import { describe, expect, it } from "vitest"
import { applyAction, finish, hasBrassKey, roomFinds, roomOpen, rollDay, startVoyage, type Voyage } from "./voyage"
import { questsFor, questsIn } from "./questCatalogue"
import { roomState } from "./rooms"
import { responseFor } from "./scenes"
import { cabinScene } from "./boarding"
import { lookAt, lookTargets } from "./talk"
import { chartFor, searchStarBook, starBook } from "./starBook"
import { giverFor } from "./crew"

const DAY1 = "2026-12-19"
const DAY2 = "2026-12-20"
const run = (v: Voyage, ids: string[]) => ids.reduce(finish, v)
const take = (v: Voyage, ids: string[]) => ids.reduce((x, id) => applyAction(x, { type: "acceptQuest", id }), v)

function morning(course: "tavern" | "flower" = "tavern"): Voyage {
  const v = run(startVoyage(DAY1), ["bed", "wash", "galley", "work", "greeting"])
  return applyAction(v, { type: "chooseCourse", course })
}

/** Day 2 with the tavern finale reached: the brass key is found. */
function withKey(): Voyage {
  const ids = questsFor("tavern").slice(0, 3).map((q) => q.id)
  return run(take(rollDay(morning("tavern"), DAY2), ids), ids)
}

const bridge = questsIn("bridge").map((q) => q.id)
const galley = questsIn("galley").map((q) => q.id)

describe("the control room and the galley", () => {
  it("each offer three jobs that belong to no chapter", () => {
    expect(bridge).toEqual(["q-bridge-week", "q-bridge-reminder", "q-bridge-letter"])
    expect(galley).toEqual(["q-galley-cook", "q-galley-drink", "q-galley-list"])
    expect(giverFor("q-bridge-week")).toBe("Captain Otto")
    expect(giverFor("q-bridge-reminder")).toBe("Roger")
    expect(giverFor("q-galley-cook")).toBe("Robert")
  })

  it("open with Voyage 2, whichever course was chosen", () => {
    const waiting = morning("flower")
    expect(roomOpen(waiting)).toBe(false)
    expect(take(waiting, [bridge[0]])).toBe(waiting)
    expect(lookTargets(waiting).map((t) => t.id)).not.toContain("chest")
    const open = rollDay(waiting, DAY2)
    expect(roomOpen(open)).toBe(true)
    expect(cabinScene(open).roomsOpen).toBe(true)
    expect(lookTargets(open).map((t) => t.id)).toEqual(expect.arrayContaining(["bridge", "chest", "galley"]))
  })

  it("shows a closed tavern door until a heading is set for the tavern", () => {
    const flower = rollDay(morning("flower"), DAY2)
    expect(lookTargets(flower).map((t) => t.id)).toContain("tavernDoor")
    expect(lookAt("tavernDoor", flower).text).toContain("It opens when Captain Otto sets a heading for the tavern")
    const tavern = rollDay(morning("tavern"), DAY2)
    expect(lookTargets(tavern).map((t) => t.id)).not.toContain("tavernDoor")
  })

  it("lights a console lamp or fills the shelf the first time each job is done, for good", () => {
    let v = take(rollDay(morning(), DAY2), [bridge[1], galley[0], galley[2]])
    expect(v.goals.map((g) => g.id)).toEqual(expect.arrayContaining([bridge[1], galley[0], galley[2]]))
    const before = v
    v = finish(v, bridge[1])
    expect(responseFor(before, v)!.result).toContain("second lamp")
    v = run(v, [galley[2], galley[0]])
    expect(cabinScene(v)).toMatchObject({ bridgeLamps: 1, galleyFinds: [galley[2], galley[0]] })
    v = applyAction(v, { type: "remove", id: bridge[1] })
    expect(roomFinds(v, "bridge")).toEqual([bridge[1]])
    expect(roomState(v, "bridge").offers.find((o) => o.quest.id === bridge[1])).toMatchObject({ accepted: false, found: true })
    expect(lookAt("bridge", v).text).toContain("One lamp is lit")
    expect(lookAt("galley", v).text).toContain("2 things sit on the shelf")
  })
})

describe("Botty's chest and the brass key", () => {
  it("stays locked without the key, and says where the key might be", () => {
    const flowerOnly = rollDay(morning("flower"), DAY2)
    expect(hasBrassKey(flowerOnly)).toBe(false)
    expect(applyAction(flowerOnly, { type: "openChest" })).toBe(flowerOnly)
    expect(lookAt("chest", flowerOnly).text).toContain("locked")
    expect(lookAt("chest", flowerOnly).art).toBe(CHEST_ART.locked)
  })

  it("opens once with the brass key from under the floorboard, and the star book comes out", () => {
    const v = withKey()
    expect(hasBrassKey(v)).toBe(true)
    expect(cabinScene(v)).toMatchObject({ brassKey: true, chestOpen: false })
    expect(lookAt("chest", v).text).toContain("brass key")
    expect(lookAt("chest", v).art).toBe(CHEST_ART.key)
    const opened = applyAction(v, { type: "openChest" })
    expect(opened.chestOpen).toBe(true)
    expect(applyAction(opened, { type: "openChest" })).toBe(opened)
    const s = responseFor(v, opened)!
    expect(s.title).toBe("Botty’s chest")
    expect(s.art).toBe(CHEST_ART.open)
    expect(s.lines.map((l) => l.text)).toContain("WALLET MOVED FOR SAFEKEEPING. LOCATION: SAFER.")
    expect(s.result).toContain("star book")
    expect(s.result).toContain("The wallet is still missing.")
    expect(cabinScene(opened).chestOpen).toBe(true)
    expect(lookAt("chest", opened).text).toContain("stands open")
    expect(lookAt("chest", opened).art).toBe(CHEST_ART.open)
  })

  it("needs the control room to be open as well as the key", () => {
    // An old save can't skip ahead: no course means no Voyage 2, no rooms and no key.
    const v = run(startVoyage(DAY1), ["bed", "wash"])
    expect(applyAction(v, { type: "openChest" })).toBe(v)
  })

  it("never lets dialogue off hide what happened", () => {
    const v = withKey()
    const s = responseFor(v, applyAction(v, { type: "openChest" }), { dialogue: false, motion: true })!
    expect(s.lines).toEqual([])
    expect(s.result).toContain("star book")
  })
})

describe("the star book", () => {
  it("puts every star on its chart, newest first", () => {
    const v = withKey()
    const book = starBook(v)
    const titles = book.map((p) => p.chart.title)
    expect(titles).toEqual(["First Steps", "Shipshape", "Galley", "Miles Travelled", "Promises Kept", "Friends Aboard", "Silver Stars"])
    expect(book.reduce((n, p) => n + p.entries.length, 0)).toBe(v.stars.length)
    const galleyPage = book.find((p) => p.chart.id === "galley")!
    expect(galleyPage.entries.map((e) => e.label)).toEqual(["Eat something", "Clean the kitchen"])
    expect(galleyPage.entries[0]).toMatchObject({ day: DAY2, giver: "Robert", colour: "green" })
    expect(book.at(-1)!.entries[0]).toMatchObject({ label: "Silver Star 1", day: null })
    expect(chartFor("q-bridge-reminder")).toBe("promises")
    expect(chartFor("own-3")).toBe("own")
  })

  it("searches by job, date, crew member, chart, colour and star rank", () => {
    let v = withKey()
    v = finish(applyAction(v, { type: "rank", id: "bed", rank: 3 }), "bed")
    const book = starBook(v)
    const count = (q: string) => searchStarBook(book, q).reduce((n, p) => n + p.entries.length, 0)
    expect(count("")).toBe(v.stars.length)
    expect(count("kitchen")).toBe(1)
    expect(count("robert")).toBe(2) // Clean the kitchen and Eat something
    expect(count(DAY2)).toBe(4)
    expect(count("2026-12")).toBe(v.stars.length - 1) // all but the Silver Star
    expect(count("hard for me")).toBe(1) // only the day it was ranked
    expect(count("galley robert")).toBe(2)
    expect(count("friends")).toBe(1)
    expect(count("no such thing")).toBe(0)
  })

  it("keeps a removed goal's stars, labelled honestly", () => {
    let v = applyAction(startVoyage(DAY1), { type: "add", label: "Water the plant" })
    v = finish(v, "own-1")
    v = applyAction(v, { type: "remove", id: "own-1" })
    const page = starBook(v).find((p) => p.chart.id === "own")!
    expect(page.entries[0].label).toContain("since taken off the list")
  })
})
