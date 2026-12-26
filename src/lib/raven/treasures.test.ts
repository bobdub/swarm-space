import { DEFAULT_PREFS } from "./crew"
import { responseFor } from "./scenes"
import { TREASURES, treasures } from "./treasures"
import { finish, startVoyage } from "./voyage"

const four = ["bed", "wash", "galley", "work"].reduce(finish, startVoyage("2026-12-19"))

describe("treasures", () => {
  it("brings one with a Silver Star, and none before it", () => {
    expect(treasures(four)).toEqual([])
    const five = finish(four, "greeting")
    expect(treasures(five)).toEqual([TREASURES[0]])
    expect(treasures(finish(five, "greeting"))).toHaveLength(1)
  })

  it("shows in the app's scene, and never in the shared game's", () => {
    const five = finish(four, "greeting")
    expect(responseFor(four, five, DEFAULT_PREFS, true)!.result).toContain("forty-fourth teaspoon")
    expect(responseFor(four, five)!.result).not.toContain("teaspoon")
    expect(responseFor(four, five)!.result).toContain("Practice reward")
  })

  it("has a different id and name for each", () => {
    expect(new Set(TREASURES.map((t) => t.id)).size).toBe(TREASURES.length)
    expect(new Set(TREASURES.map((t) => t.name)).size).toBe(TREASURES.length)
  })
})
