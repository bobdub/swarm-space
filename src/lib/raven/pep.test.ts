import { describe, expect, it } from "vitest"
import { PART_COUNT, PEP, PEP_COMBINATIONS, pepTalk } from "./pep"
import { CREW_ROSTER, PORTHOLE_ART, lookAt, talkArt, talkLines } from "./talk"
import { nextTalk, resetTalkCounts } from "./talkCount"
import { startVoyage } from "./voyage"

const v = startVoyage("2026-12-19")

describe("crew pep talks", () => {
  it("never repeats a conversation for over a thousand talks with each character", () => {
    for (const { id } of CREW_ROSTER) {
      const seen = new Set<string>()
      for (let n = 0; n < PEP_COMBINATIONS + 2; n++) seen.add(JSON.stringify(talkLines(id, v, n)))
      expect(seen.size, id).toBe(PEP_COMBINATIONS + 2)
      // Every talk differs from the one before, story part included.
      for (let n = 1; n < 200; n++) expect(pepTalk(id, n)[0].text).not.toBe(pepTalk(id, n - 1)[0].text)
    }
  })

  it("gives every talk in the first thousand a different combination", () => {
    for (const { id } of CREW_ROSTER) {
      const all = new Set(Array.from({ length: PEP_COMBINATIONS }, (_, n) => JSON.stringify(pepTalk(id, n))))
      expect(all.size).toBe(PEP_COMBINATIONS)
    }
  })

  it("has ten of each part, no generic praise, and Storyella only says oooooooooo", () => {
    for (const [id, p] of Object.entries(PEP)) {
      expect([p.story.length, p.nudge.length, p.closer.length], id).toEqual([PART_COUNT, PART_COUNT, PART_COUNT])
      for (const t of [...p.story, ...p.nudge, ...p.closer.map((l) => l.text)]) expect(t).not.toMatch(/great job|well done|amazing|proud of you|keep it up/i)
      for (const l of p.closer) if (l.speaker === "Storyella") expect(l.text).toMatch(/^(oooooooooo|\()/)
    }
    for (const s of PEP.storyella.story) expect(s.startsWith("oooooooooo")).toBe(true)
    expect(new Set(PEP.storyella.story).size).toBe(PART_COUNT)
  })

  it("never repeats a single line in the first talks, and never reuses a story scene line", () => {
    for (const { id } of CREW_ROSTER) {
      // Story scenes come first; count them by where the pep talks begin.
      let scenes = 0
      while (JSON.stringify(talkLines(id, v, scenes)) !== JSON.stringify(pepTalk(id, 0))) scenes++
      const lines: string[] = []
      for (let n = 0; n < scenes + PART_COUNT; n++) for (const l of talkLines(id, v, n)) if (l.text !== "oooooooooo") lines.push(`${l.speaker}: ${l.text}`)
      expect(new Set(lines).size, id).toBe(lines.length)
      for (const p of Object.values(PEP))
        for (const t of [...p.story, ...p.nudge, ...p.closer.map((l) => l.text)])
          for (let n = 0; n < scenes; n++) expect(talkLines(id, v, n).map((l) => l.text)).not.toContain(t)
    }
  })

  it("has no duplicate lines anywhere in the pep talks", () => {
    const all = Object.values(PEP).flatMap((p) => [...p.story, ...p.nudge, ...p.closer.map((l) => `${l.speaker}: ${l.text}`)])
    expect(new Set(all).size).toBe(all.length)
  })

  it("talks about the wallet and owning the next small job", () => {
    const text = Object.values(PEP).flatMap((p) => p.nudge).join(" ")
    expect(text).toMatch(/wallet/i)
    expect(text).toMatch(/yours|own/i)
  })

  it("shows each character's portrait, turning through their clips", () => {
    for (const { id } of CREW_ROSTER) expect(talkArt(id)?.src).toMatch(/^\/raven\/crew\/.+\.webp$/)
    expect(talkArt("mike", 0)?.video).not.toBe(talkArt("mike", 1)?.video)
    expect(talkArt("death")?.video).toBeUndefined()
    expect(lookAt("porthole", v).art).toBe(PORTHOLE_ART)
  })

  it("keeps counting across visits", () => {
    localStorage.removeItem("raven.talks")
    resetTalkCounts()
    expect(nextTalk("bob")).toBe(0)
    expect(nextTalk("bob")).toBe(1)
    resetTalkCounts()
    expect(nextTalk("bob")).toBe(2)
    expect(nextTalk("otto")).toBe(0)
    localStorage.removeItem("raven.talks")
    resetTalkCounts()
  })
})
