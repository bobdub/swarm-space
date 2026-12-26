import { EGG_DAYS, TRIP_MS, bobState, emberState, friendDays, friendLabel, isFriend, pawsToday, type CareChange } from "./care"
import { ADVENTURES, BREATHS, FRIEND_SECRETS, MOODS, PROMPTS, adventure, breathAt, moodLine } from "./careLines"
import { CREW_ROSTER } from "./talk"
import { applyAction, finish, nextDay, rollDay, startVoyage, type Voyage } from "./voyage"

const T = 1_800_000_000_000
const care = (v: Voyage, change: CareChange) => applyAction(v, { type: "care", change })
const start = () => startVoyage("2026-12-24")
const three = (v: Voyage) => ["bed", "wash", "galley"].reduce(finish, v)
/** One whole adventure, sent and heard on the voyage's day. */
const trip = (v: Voyage) => care(care(three(v), { do: "sendBob", now: T }), { do: "hearBob", now: T + TRIP_MS })
const tomorrow = (v: Voyage) => rollDay(v, nextDay(v.day))

describe("care", () => {
  it("counts small things of every kind, whatever the mood or the page says, and never a star", () => {
    let v = care(start(), { do: "mood", id: "a", mood: 1 })
    v = care(v, { do: "mood", id: "b", mood: 5 })
    v = care(v, { do: "breathe" })
    v = care(v, { do: "reflect", id: "p", prompt: "?", text: "  rubbish day " })
    expect(pawsToday(v)).toBe(3)
    expect(v.care!.reflections![0].text).toBe("rubbish day")
    expect(v.stars).toEqual([])
    expect(pawsToday(tomorrow(v))).toBe(0)
  })

  it("ignores repeats, so a replayed save changes nothing", () => {
    const v = care(care(start(), { do: "mood", id: "a", mood: 2 }), { do: "breathe" })
    expect(care(v, { do: "mood", id: "a", mood: 2 })).toBe(v)
    expect(care(v, { do: "breathe" })).toBe(v)
    expect(care(v, { do: "reflect", id: "p", prompt: "?", text: "  " })).toBe(v)
  })

  it("sends Bob out once a day after three small things, and she comes home", () => {
    expect(bobState(start(), T)).toBe("home")
    expect(care(start(), { do: "sendBob", now: T })).toEqual(start())
    let v = three(start())
    expect(bobState(v, T)).toBe("ready")
    v = care(v, { do: "sendBob", now: T })
    expect(bobState(v, T)).toBe("out")
    expect(care(v, { do: "hearBob", now: T })).toBe(v)
    expect(bobState(v, T + TRIP_MS)).toBe("back")
    expect(bobState(tomorrow(v), T)).toBe("back")
    v = care(v, { do: "hearBob", now: T + TRIP_MS })
    expect(bobState(v, T + TRIP_MS)).toBe("home")
    expect(bobState(rollDay(v, "2027-06-01"), T)).toBe("home")
  })

  it("brings the egg on the second adventure and hatches Ember after five days, gaps allowed", () => {
    let v = trip(start())
    expect(emberState(v)).toEqual({ stage: "none" })
    v = trip(tomorrow(v))
    expect(emberState(v)).toEqual({ stage: "egg", days: 1 })
    expect(care(v, { do: "meetEmber" })).toBe(v)
    for (let i = 1; i < EGG_DAYS; i++) {
      v = care(rollDay(v, `2027-0${i + 1}-01`), { do: "mood", id: `m${i}`, mood: 1 })
    }
    expect(emberState(v)).toEqual({ stage: "hatched", day: "2027-05-01" })
    // Forgetting check-ins never takes Ember away.
    expect(emberState(care(v, { do: "forgetMoods" })).stage).toBe("hatched")
    expect(care(v, { do: "meetEmber" }).care!.emberMet).toBe(true)
  })

  it("grows a friendship once a day, and it never fades", () => {
    let v = care(start(), { do: "talk", crew: "mike" })
    expect(care(v, { do: "talk", crew: "mike" })).toBe(v)
    expect(friendLabel(v, "mike")).toBe("You’ve met")
    for (let i = 0; i < 2; i++) v = care(tomorrow(v), { do: "talk", crew: "mike" })
    expect(isFriend(rollDay(v, "2028-01-01"), "mike")).toBe(true)
    expect(friendDays(v, "bob")).toBe(0)
  })

  it("throws a page away for good", () => {
    const v = care(start(), { do: "reflect", id: "p", prompt: "?", text: "x" })
    expect(JSON.stringify(care(v, { do: "throwAway", id: "p" }).care!.reflections)).toBe("[]")
  })
})

describe("careLines", () => {
  it("steps through each breath and starts again", () => {
    const [tide, , box] = BREATHS
    expect(breathAt(tide, 0)).toMatchObject({ phase: "in", left: 5 })
    expect(breathAt(tide, 9)).toMatchObject({ phase: "out", left: 1 })
    expect(breathAt(tide, 10)).toMatchObject({ phase: "in", left: 5 })
    expect([0, 4, 8, 12].map((s) => breathAt(box, s).phase)).toEqual(["in", "hold", "out", "hold"])
  })

  it("never cheers, and gives every friend something to say", () => {
    const all = [...PROMPTS, ...ADVENTURES.flatMap((a) => a.lines), ...Object.values(FRIEND_SECRETS), ...MOODS.flatMap((m) => [moodLine(m.mood, 0), moodLine(m.mood, 1)])]
    for (const l of all) expect(l.text).not.toMatch(/great job|well done|amazing|proud of you|keep it up|cheer up/i)
    for (const c of CREW_ROSTER) expect(FRIEND_SECRETS[c.id]).toBeTruthy()
  })

  it("finds the egg on the second adventure only, however many there are", () => {
    for (let n = 0; n < 40; n++) expect(adventure(n).title === "Something warm").toBe(n === 1)
  })
})
