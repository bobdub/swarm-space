/**
 * The Raven · looking after yourself, with Bob (the self-care app).
 *
 * bobdub, 24 December 2026: mood check-ins, breathing exercises and written
 * reflections; Bob as the companion who welcomes people and settles them in;
 * friendships with the crew; and Ember, a baby dragon people can earn.
 *
 * Pure rules over `voyage.care`, saved with the rest of the encrypted voyage.
 *
 * Rules it keeps:
 * - Nothing goes down. Bob never gets hungry, ill or sad, friendships never
 *   fade, and an absence changes nothing.
 * - A check-in counts the same whatever the mood, and a reflection whatever it
 *   says. None of them earns a star.
 * - No video counts towards anything (see screenings.ts).
 */
import type { CrewId } from "./talk"
import type { LocalDay, Voyage } from "./voyage"

export type Mood = 1 | 2 | 3 | 4 | 5

export interface MoodEntry {
  id: string
  day: LocalDay
  mood: Mood
}

export interface Reflection {
  id: string
  day: LocalDay
  /** The question as it was asked, so changing the list later never changes an old page. */
  prompt: string
  text: string
}

export interface Trip {
  day: LocalDay
  /** When Bob is home again, in ms since 1970. */
  back: number
  /** The player has heard the story. */
  heard?: boolean
}

export interface CareBook {
  /** Bob has said hello. */
  met?: boolean
  moods?: MoodEntry[]
  reflections?: Reflection[]
  /** Days with a breathing exercise. */
  breathed?: LocalDay[]
  /** Days with any check-in, reflection or breathing. Kept when a page is thrown away. */
  days?: LocalDay[]
  /** Different days the player has talked with each crew member. */
  friends?: Partial<Record<CrewId, { days: number; last: LocalDay }>>
  /** Bob's adventures, oldest first. */
  trips?: Trip[]
  /** The player has said hello to Ember. */
  emberMet?: boolean
}

export type CareChange =
  | { do: "meet" }
  | { do: "mood"; id: string; mood: Mood }
  | { do: "forgetMoods" }
  | { do: "reflect"; id: string; prompt: string; text: string }
  | { do: "throwAway"; id: string }
  | { do: "breathe" }
  | { do: "talk"; crew: CrewId }
  | { do: "sendBob"; now: number }
  | { do: "hearBob"; now: number }
  | { do: "meetEmber" }

export const MAX_REFLECTION = 4000
/** Small things in one day (goals, a check-in, a breath, a page) before Bob fancies an adventure. */
export const PAWS_FOR_TRIP = 3
/** How long Bob is out. She is always home by the next day. */
export const TRIP_MS = 30 * 60_000
/** Bob brings the egg home from this adventure. */
export const EGG_TRIP = 2
/** Different days of looking after yourself, from the day the egg arrives, before it hatches. */
export const EGG_DAYS = 5

const careOf = (v: Voyage): CareBook => v.care ?? {}
const once = (days: LocalDay[] | undefined, day: LocalDay) => (days?.includes(day) ? days : [...(days ?? []), day])

export function changeCare(v: Voyage, change: CareChange): Voyage {
  const c = careOf(v)
  const set = (patch: Partial<CareBook>): Voyage => ({ ...v, care: { ...c, ...patch } })
  const cared = (patch: Partial<CareBook>) => set({ ...patch, days: once(c.days, v.day) })
  switch (change.do) {
    case "meet":
      return c.met ? v : set({ met: true })
    case "mood":
      if (![1, 2, 3, 4, 5].includes(change.mood) || c.moods?.some((m) => m.id === change.id)) return v
      return cared({ moods: [...(c.moods ?? []), { id: change.id, day: v.day, mood: change.mood }] })
    case "forgetMoods":
      return c.moods?.length ? set({ moods: [] }) : v
    case "reflect": {
      const text = change.text.trim().slice(0, MAX_REFLECTION)
      if (!text || c.reflections?.some((r) => r.id === change.id)) return v
      return cared({ reflections: [...(c.reflections ?? []), { id: change.id, day: v.day, prompt: change.prompt, text }] })
    }
    case "throwAway":
      return c.reflections?.some((r) => r.id === change.id) ? set({ reflections: c.reflections.filter((r) => r.id !== change.id) }) : v
    case "breathe":
      return c.breathed?.includes(v.day) ? v : cared({ breathed: once(c.breathed, v.day) })
    case "talk": {
      const f = c.friends?.[change.crew]
      if (f && f.last >= v.day) return v
      return set({ friends: { ...c.friends, [change.crew]: { days: (f?.days ?? 0) + 1, last: v.day } } })
    }
    case "meetEmber":
      return !c.emberMet && emberState(v).stage === "hatched" ? set({ emberMet: true }) : v
    case "sendBob":
      return bobState(v, change.now) === "ready" ? set({ trips: [...(c.trips ?? []), { day: v.day, back: change.now + TRIP_MS }] }) : v
    case "hearBob":
      return bobState(v, change.now) === "back" ? set({ trips: c.trips!.map((t, i, all) => (i === all.length - 1 ? { ...t, heard: true } : t)) }) : v
  }
}

/** Small things done today: goals, plus one each for a check-in, a breath and a page. */
export function pawsToday(v: Voyage): number {
  const c = careOf(v)
  const today = <T extends { day: LocalDay }>(list: T[] | undefined) => (list?.some((x) => x.day === v.day) ? 1 : 0)
  return v.completed.filter((x) => x.day === v.day).length + today(c.moods) + today(c.reflections) + (c.breathed?.includes(v.day) ? 1 : 0)
}

/** home: resting. ready: fancies an adventure. out: on one. back: has a story to tell. */
export type BobState = "home" | "ready" | "out" | "back"

export function bobState(v: Voyage, now: number): BobState {
  const last = careOf(v).trips?.at(-1)
  if (last && !last.heard) return now >= last.back || v.day > last.day ? "back" : "out"
  if (last?.day === v.day) return "home"
  return pawsToday(v) >= PAWS_FOR_TRIP ? "ready" : "home"
}

/** Adventures whose stories have been heard. */
export const tripsHeard = (v: Voyage): number => careOf(v).trips?.filter((t) => t.heard).length ?? 0

export type EmberState = { stage: "none" } | { stage: "egg"; days: number } | { stage: "hatched"; day: LocalDay }

/** Worked out from days that are never removed, so Ember can't be lost. */
export function emberState(v: Voyage): EmberState {
  const c = careOf(v)
  const trip = c.trips?.[EGG_TRIP - 1]
  if (!trip?.heard) return { stage: "none" }
  const days = [...new Set([...(c.days ?? []), ...v.completed.map((x) => x.day)])].filter((d) => d >= trip.day).sort()
  return days.length >= EGG_DAYS ? { stage: "hatched", day: days[EGG_DAYS - 1] } : { stage: "egg", days: days.length }
}

export const FRIEND_LEVELS = [
  { days: 1, label: "You’ve met" },
  { days: 3, label: "Friends" },
  { days: 10, label: "Old friends" },
] as const

export const friendDays = (v: Voyage, crew: CrewId): number => careOf(v).friends?.[crew]?.days ?? 0

export function friendLabel(v: Voyage, crew: CrewId): string | null {
  const n = friendDays(v, crew)
  return FRIEND_LEVELS.filter((l) => n >= l.days).at(-1)?.label ?? null
}

/** Friends tell you something they don't tell everyone. */
export const isFriend = (v: Voyage, crew: CrewId): boolean => friendDays(v, crew) >= FRIEND_LEVELS[1].days
