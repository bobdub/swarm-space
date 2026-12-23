import { changeCompany, companyBook, companyKept, friendStars, mayInvite, mySignal, COMPANY_MINUTES, INVITE_MINUTES } from "./company"
import { CompanyDesk, type CompanyLink, type CompanyMessage, type LinkEvent } from "./companyDesk"
import { PRETEND_ANSWERS_AFTER, PRETEND_ASKS_AFTER, simulatedLink } from "./companyLink"
import { progress } from "./rewards"
import { responseFor } from "./scenes"
import { starBook } from "./starBook"
import { applyAction, finish, nextDay, rollDay, startVoyage, type Voyage } from "./voyage"

const START = "2026-12-23"
const MIN = 60_000

/** Two or more players on one pretend mesh, with every message written down. */
function mesh(ids: string[], knows?: (a: string, b: string) => boolean) {
  let time = 0
  let n = 0
  const wire: { from: string; to: string; msg: CompanyMessage }[] = []
  const hear = new Map<string, (e: LinkEvent) => void>()
  const cut = new Set<string>()
  const players = Object.fromEntries(
    ids.map((id) => {
      const p = { voyage: startVoyage(START) as Voyage, desk: null as unknown as CompanyDesk, close: () => {} }
      const link: CompanyLink = {
        send(to, msg) {
          wire.push({ from: id, to, msg })
          if (!cut.has(id) && !cut.has(to)) hear.get(to)?.({ from: id, msg })
        },
        open(fn) {
          hear.set(id, fn)
          for (const other of hear.keys()) {
            if (other === id) continue
            fn({ from: other, msg: { t: "met" } })
            hear.get(other)!({ from: id, msg: { t: "met" } })
          }
          return () => {
            hear.delete(id)
            hear.forEach((f) => f({ from: id, msg: { t: "gone" } }))
          }
        },
      }
      p.desk = new CompanyDesk({
        link,
        voyage: () => p.voyage,
        save: (change) => (p.voyage = applyAction(p.voyage, { type: "company", change })),
        knows: knows && ((who) => knows(id, who)),
        nameOf: (w) => w,
        now: () => time,
        newId: () => `i${++n}`,
      })
      return [id, p]
    }),
  )
  ids.forEach((id) => (players[id].close = players[id].desk.open()))
  const signal = (id: string, s: "welcome" | "help" | "quiet" | null, noAdvice = false) => {
    players[id].voyage = applyAction(players[id].voyage, { type: "company", change: { do: "signal", shown: s && { signal: s, noAdvice } } })
    players[id].desk.share()
  }
  const wait = (minutes: number) => {
    time += minutes * MIN
    ids.forEach((id) => players[id].desk.tick())
  }
  return { ...players, players, signal, wait, wire, cut, hear } as { players: typeof players; signal: typeof signal; wait: typeof wait; wire: typeof wire; cut: typeof cut; hear: typeof hear }
}

const stars = (v: Voyage) => v.stars.filter((s) => s.occurrence?.endsWith(":company")).length

function together() {
  const m = mesh(["ann", "bo"])
  const { ann, bo } = m.players
  m.signal("bo", "help", true)
  ann.desk.invite("bo", "ask")
  bo.desk.answer(bo.desk.getSnapshot().got[0].id, true)
  return { ...m, ann, bo }
}

describe("signals", () => {
  it("lets nobody ask until a signal is set, and only for what it says", () => {
    const m = mesh(["ann", "bo"])
    const { ann } = m.players
    expect(ann.desk.canInvite("bo", "ask")).toBe(false)
    m.signal("bo", "welcome")
    expect([ann.desk.canInvite("bo", "offer"), ann.desk.canInvite("bo", "ask")]).toEqual([true, false])
    m.signal("bo", "quiet")
    expect(ann.desk.canInvite("bo", "offer")).toBe(false)
  })

  it("shows no advice beside the signal", () => {
    const m = mesh(["ann", "bo"])
    m.signal("bo", "welcome", true)
    expect(m.players.ann.desk.getSnapshot().people.bo).toEqual({ signal: "welcome", noAdvice: true })
  })

  it("ends with the day", () => {
    const m = mesh(["ann", "bo"])
    m.signal("bo", "welcome")
    m.players.bo.voyage = rollDay(m.players.bo.voyage, nextDay(START))
    m.wait(1)
    expect(mySignal(m.players.bo.voyage)).toBeNull()
    expect(m.players.ann.desk.getSnapshot().people.bo).toBeNull()
  })

  it("reads nonsense from another game as no signal", () => {
    const m = mesh(["ann", "bo"])
    m.hear.get("ann")!({ from: "bo", msg: { t: "signal", shown: { signal: "boo" } as never } })
    expect(m.players.ann.desk.getSnapshot().people.bo).toBeNull()
  })
})

describe("quiet company", () => {
  it("needs a yes from both, and starts for both", () => {
    const m = mesh(["ann", "bo"])
    const { ann, bo } = m.players
    m.signal("bo", "help")
    ann.desk.invite("bo", "ask")
    expect(ann.desk.getSnapshot().together).toBeNull()
    bo.desk.answer(bo.desk.getSnapshot().got[0].id, true)
    expect(ann.desk.getSnapshot().together?.who).toBe("bo")
    expect(bo.desk.getSnapshot().together?.who).toBe("ann")
    expect(companyKept(ann.voyage)).toHaveLength(1)
  })

  it("says when ten minutes are up and stays open until somebody closes it", () => {
    const { ann, bo, wait } = together()
    wait(COMPANY_MINUTES - 1)
    expect(ann.desk.getSnapshot().together?.timeUp).toBe(false)
    wait(1)
    expect(ann.desk.getSnapshot().together?.timeUp).toBe(true)
    wait(30)
    expect(bo.desk.getSnapshot().together).not.toBeNull()
  })

  it("lets either stop at any time", () => {
    const { ann, bo } = together()
    bo.desk.leave()
    expect(ann.desk.getSnapshot()).toMatchObject({ together: null, after: { who: "bo", how: "them" } })
    expect(bo.desk.getSnapshot().after?.how).toBe("me")
  })

  it("ends calmly when the other disconnects", () => {
    const { ann, hear } = together()
    hear.get("ann")!({ from: "bo", msg: { t: "gone" } })
    expect(ann.desk.getSnapshot()).toMatchObject({ together: null, after: { how: "lost" } })
  })

  it("closes the other side too when the page closes", () => {
    const { ann, bo } = together()
    bo.close()
    expect(ann.desk.getSnapshot().together).toBeNull()
  })

  it("can't be interrupted by a third person", () => {
    const m = mesh(["ann", "bo", "cy"])
    const { ann, bo, cy } = m.players
    m.signal("bo", "help")
    ann.desk.invite("bo", "ask")
    cy.desk.invite("bo", "ask")
    expect(bo.desk.getSnapshot().got).toHaveLength(2)
    bo.desk.answer(bo.desk.getSnapshot().got[0].id, true)
    expect(bo.desk.getSnapshot().got).toEqual([])
    expect(cy.desk.getSnapshot().people.bo).toBeNull()
    m.wait(INVITE_MINUTES)
    expect(cy.desk.getSnapshot().after?.how).toBe("unanswered")
  })
})

describe("saying no", () => {
  it("tells the other plainly and stops a second invitation that day", () => {
    const m = mesh(["ann", "bo"])
    const { ann, bo } = m.players
    m.signal("bo", "help")
    ann.desk.invite("bo", "ask")
    bo.desk.answer(bo.desk.getSnapshot().got[0].id, false)
    expect(ann.desk.getSnapshot().after).toEqual({ who: "bo", how: "no" })
    expect(ann.desk.canInvite("bo", "ask")).toBe(false)
    // A game that ignores the rule gets nowhere either.
    m.hear.get("bo")!({ from: "ann", msg: { t: "invite", id: "again", kind: "ask" } })
    expect(bo.desk.getSnapshot().got).toEqual([])
    ann.voyage = rollDay(ann.voyage, nextDay(START))
    expect(mayInvite(ann.voyage, "bo", "me")).toBe(true)
  })

  it("lets an unanswered invitation go on both sides", () => {
    const m = mesh(["ann", "bo"])
    const { ann, bo } = m.players
    m.signal("bo", "help")
    ann.desk.invite("bo", "ask")
    m.wait(INVITE_MINUTES)
    expect(ann.desk.getSnapshot()).toMatchObject({ sent: null, after: { how: "unanswered" } })
    expect(bo.desk.getSnapshot().got).toEqual([])
    expect(ann.desk.canInvite("bo", "ask")).toBe(false)
  })

  it("can be taken back before an answer", () => {
    const m = mesh(["ann", "bo"])
    m.signal("bo", "help")
    m.players.ann.desk.invite("bo", "ask")
    m.players.ann.desk.withdraw()
    expect(m.players.bo.desk.getSnapshot().got).toEqual([])
  })

  it("doesn't leave someone alone on the channel when their yes arrives too late", () => {
    const m = mesh(["ann", "bo"])
    const { ann, bo } = m.players
    m.signal("bo", "help")
    ann.desk.invite("bo", "ask")
    m.cut.add("ann") // the withdrawal never arrives
    ann.desk.withdraw()
    m.cut.clear()
    bo.desk.answer(bo.desk.getSnapshot().got[0].id, true)
    expect(ann.desk.getSnapshot().together).toBeNull()
    expect(bo.desk.getSnapshot()).toMatchObject({ together: null, after: { how: "them" } })
  })
})

describe("blocking", () => {
  it("ends company, hides the signal and stops everything after it, without saying so", () => {
    const { ann, bo, hear, wire } = together()
    const from = wire.length
    bo.desk.block("ann")
    expect(ann.desk.getSnapshot()).toMatchObject({ together: null, after: { how: "them" } })
    expect(ann.desk.getSnapshot().people.ann ?? null).toBeNull()
    expect(ann.desk.getSnapshot().people.bo).toBeNull()
    expect(wire.slice(from).map((w) => w.msg.t)).not.toContain("block")
    hear.get("bo")!({ from: "ann", msg: { t: "invite", id: "x", kind: "ask" } })
    hear.get("bo")!({ from: "ann", msg: { t: "star", id: "y", line: "hello" } })
    expect(bo.desk.getSnapshot().got).toEqual([])
    expect(friendStars(bo.voyage)).toEqual([])
    bo.desk.unblock("ann")
    expect(ann.desk.getSnapshot().people.bo?.signal).toBe("help")
  })

  it("looks like no answer to someone who was waiting", () => {
    const m = mesh(["ann", "bo"])
    m.signal("bo", "help")
    m.players.ann.desk.invite("bo", "ask")
    m.players.bo.desk.block("ann")
    expect(m.players.ann.desk.getSnapshot().after).toBeNull()
    m.wait(INVITE_MINUTES)
    expect(m.players.ann.desk.getSnapshot().after?.how).toBe("unanswered")
  })

  it("ignores people the player doesn't know", () => {
    const m = mesh(["ann", "bo"], (_, b) => b !== "ann")
    m.signal("bo", "help")
    expect(m.players.bo.desk.getSnapshot().people).toEqual({})
    m.hear.get("bo")!({ from: "ann", msg: { t: "invite", id: "x", kind: "ask" } })
    expect(m.players.bo.desk.getSnapshot().got).toEqual([])
  })
})

describe("what counts", () => {
  it("brings the asker and the answerer one star each, yes or no", () => {
    for (const yes of [true, false]) {
      const m = mesh(["ann", "bo"])
      const { ann, bo } = m.players
      m.signal("bo", "help")
      ann.desk.invite("bo", "ask")
      expect([stars(ann.voyage), stars(bo.voyage)]).toEqual([1, 0])
      bo.desk.answer(bo.desk.getSnapshot().got[0].id, yes)
      expect([stars(ann.voyage), stars(bo.voyage)]).toEqual([1, 1])
      expect(progress(bo.voyage).goals).toBe(1)
    }
  })

  it("counts once a day however much company there is", () => {
    const { ann, bo } = together()
    ann.desk.leave()
    ann.desk.invite("bo", "ask")
    bo.desk.answer(bo.desk.getSnapshot().got[0].id, true)
    expect(companyKept(ann.voyage)).toHaveLength(2)
    expect([stars(ann.voyage), stars(bo.voyage)]).toEqual([1, 1])
  })

  it("gives nothing for ignoring an invitation, or for a signal", () => {
    const m = mesh(["ann", "bo"])
    m.signal("bo", "help")
    m.players.ann.desk.invite("bo", "ask")
    m.wait(INVITE_MINUTES)
    expect(m.players.bo.voyage.stars).toEqual([])
  })

  it("goes in the star book under Friends Aboard, with its own scene", () => {
    const { ann } = together()
    expect(starBook(ann.voyage)[0]).toMatchObject({ chart: { id: "friends" }, entries: [{ label: "Company", giver: "Mike" }] })
    expect(responseFor(startVoyage(START), ann.voyage)?.title).toBe("Company · logged")
  })
})

describe("free stars", () => {
  it("carry a line and a name, once a day, and count towards nothing", () => {
    const { ann, bo } = together()
    const before = bo.voyage
    ann.desk.sendStar("bo", "You stayed while I got started.")
    ann.desk.sendStar("bo", "and again")
    expect(friendStars(bo.voyage).map((s) => s.line)).toEqual(["You stayed while I got started."])
    expect(bo.voyage.stars).toBe(before.stars)
    expect(progress(bo.voyage)).toEqual(progress(before))
    expect(ann.desk.canSendStar("bo")).toBe(false)
  })

  it("can't come again the same day after being put away", () => {
    const { ann, bo, hear } = together()
    ann.desk.sendStar("bo", "hi")
    bo.voyage = changeCompany(bo.voyage, { do: "putAwayStar", id: friendStars(bo.voyage)[0].id })
    hear.get("bo")!({ from: "ann", msg: { t: "star", id: "z", line: "hi" } })
    expect(friendStars(bo.voyage)).toEqual([])
  })

  it("don't reach someone with no signal who hasn't kept company today", () => {
    const m = mesh(["ann", "bo"])
    expect(m.players.ann.desk.canSendStar("bo")).toBe(false)
    m.hear.get("bo")!({ from: "ann", msg: { t: "star", id: "z", line: "hi" } })
    expect(friendStars(m.players.bo.voyage)).toEqual([])
  })
})

describe("a night out", () => {
  it("opens with a constellation, and the invitation says nothing about it", () => {
    const m = mesh(["ann", "bo"])
    const { ann, bo } = m.players
    m.signal("bo", "welcome")
    expect(ann.desk.canInvite("bo", "stars")).toBe(false)
    ann.voyage = { ...ann.voyage, sky: [{ until: "milestone:7", day: START, name: "Grandad’s Shed" }] }
    const from = m.wire.length
    ann.desk.invite("bo", "stars")
    expect(m.wire.slice(from)).toEqual([{ from: "ann", to: "bo", msg: { t: "invite", id: expect.any(String), kind: "stars" } }])
    bo.desk.answer(bo.desk.getSnapshot().got[0].id, true)
    // Going out records company and nothing else: no sighting can come from here.
    expect(ann.voyage.sky).toHaveLength(1)
    expect(Object.keys(bo.voyage).sort()).toEqual([...Object.keys(startVoyage(START)), "company"].sort())
  })
})

describe("privacy", () => {
  it("never sends a goal, a finished job or a star count", () => {
    const m = mesh(["ann", "bo"])
    const { ann, bo } = m.players
    ann.voyage = finish(applyAction(ann.voyage, { type: "edit", id: "bed", label: "SECRET" }), "bed")
    m.signal("bo", "help", true)
    m.signal("ann", "welcome")
    ann.desk.invite("bo", "ask")
    bo.desk.answer(bo.desk.getSnapshot().got[0].id, true)
    ann.desk.sendStar("bo", "thanks")
    ann.desk.leave()
    const keys = new Set(m.wire.flatMap((w) => Object.keys(w.msg)))
    expect([...keys].sort()).toEqual(["id", "kind", "line", "shown", "t", "yes"])
    expect(JSON.stringify(m.wire)).not.toContain("SECRET")
  })

  it("replays harmlessly", () => {
    const change = { do: "invited", id: "a", who: "bo", kind: "ask", from: "me" } as const
    const once = applyAction(startVoyage(START), { type: "company", change })
    expect(applyAction(once, { type: "company", change })).toBe(once)
    expect(companyBook(once).log).toHaveLength(1)
  })
})

describe("pretend crewmates", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function alone() {
    let voyage = startVoyage(START)
    const desk: CompanyDesk = new CompanyDesk({ link: simulatedLink("crewmate"), voyage: () => voyage, save: (change) => (voyage = applyAction(voyage, { type: "company", change })), nameOf: (w) => w })
    const close = desk.open()
    const signal = (s: "welcome" | "help") => {
      voyage = applyAction(voyage, { type: "company", change: { do: "signal", shown: { signal: s, noAdvice: false } } })
      desk.share()
    }
    return { desk, close, signal, voyage: () => voyage }
  }

  it("say yes, say not today, and can't all be asked", () => {
    const p = alone()
    expect(p.desk.canInvite("wren", "ask")).toBe(false)
    p.desk.invite("juniper", "ask")
    vi.advanceTimersByTime(PRETEND_ANSWERS_AFTER + 10)
    expect(p.desk.getSnapshot().after).toEqual({ who: "juniper", how: "no" })
    p.desk.invite("fern", "offer")
    vi.advanceTimersByTime(PRETEND_ANSWERS_AFTER + 10)
    expect(p.desk.getSnapshot().together?.who).toBe("fern")
    vi.advanceTimersByTime(COMPANY_MINUTES * MIN + 2000)
    expect(friendStars(p.voyage())[0].who).toBe("fern")
    p.close()
  })

  it("come to the player once a signal is on", () => {
    const p = alone()
    p.signal("help")
    vi.advanceTimersByTime(PRETEND_ASKS_AFTER + 10)
    expect(p.desk.getSnapshot().got[0]).toMatchObject({ who: "fern", kind: "ask" })
    p.close()
  })
})
