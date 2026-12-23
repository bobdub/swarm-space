/// <reference types="vite/client" />
import { CREW, giverFor, COURSE_OFFER, MILESTONE_LINES } from "./crew"
import { PORTRAITS, SHIP_VIEW, clipFor, portraitFor } from "./portraits"
import { SCENE_ART } from "./scenes"

describe("crew portraits", () => {
  it("finds Mike, Bob and Otto under every name crew.ts uses", () => {
    expect(portraitFor("Roger and Mike")?.id).toBe("roger")
    expect(portraitFor("Mike")?.id).toBe("mike")
    expect(portraitFor("Bob the Green Cat")?.id).toBe("bob")
    expect(portraitFor("Bob")?.id).toBe("bob")
    expect(portraitFor("Captain Otto")?.id).toBe("otto")
    expect(portraitFor(giverFor("custom-goal"))?.id).toBe("otto")
    for (const l of [...MILESTONE_LINES, ...COURSE_OFFER]) expect(portraitFor(l.speaker)?.id).toBe("otto")
    expect(portraitFor(CREW.bed.ask[1].speaker)?.id).toBe("mike")
    expect(portraitFor(CREW.bed.ask[0].speaker)?.id).toBe("roger")
    expect(portraitFor(CREW.wash.giver)?.id).toBe("bob")
  })

  it("matches whole words only and leaves crew without a portrait empty", () => {
    expect(portraitFor("Bobby")).toBeUndefined()
    expect(portraitFor("Robert the Wizard")?.id).toBe("robert")
    expect(portraitFor("Lord Edworthy")?.id).toBe("edworthy")
    expect(portraitFor("Roberta")).toBeUndefined()
    expect(portraitFor("Sandwich")).toBeUndefined()
    expect(portraitFor("")).toBeUndefined()
    expect(portraitFor(null)).toBeUndefined()
  })

  it("picks the same clip for the same moment", () => {
    for (const p of PORTRAITS) {
      expect(clipFor(p, "bed")).toBe(clipFor(p, "bed"))
      expect(p.clips).toContain(clipFor(p))
    }
  })

  it("has every media file in public/", () => {
    const files = Object.keys(import.meta.glob("/public/raven/**/*.{mp4,webp}", { query: "?url" })).map((f) => f.slice("/public".length))
    for (const c of [SHIP_VIEW, ...PORTRAITS.flatMap((p) => p.clips)]) {
      for (const url of [c.video, c.still]) if (url) expect(files).toContain(url)
    }
    for (const a of Object.values(SCENE_ART) as { src: string; video?: string }[]) {
      for (const url of [a.src, a.video]) if (url) expect(files).toContain(url)
    }
  })

  it("gives every character a unique id and a text description", () => {
    expect(new Set(PORTRAITS.map((p) => p.id)).size).toBe(PORTRAITS.length)
    for (const p of PORTRAITS) expect(p.alt.length).toBeGreaterThan(10)
  })
})
