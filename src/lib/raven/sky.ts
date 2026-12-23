/**
 * The Raven · turning Silver Stars into constellations, and the light that
 * can go with one.
 *
 * Rules only: what the save holds and how it changes. The names, stories and
 * shapes are read back from it in constellations.ts.
 *
 * Forming a constellation changes the display, never the record: every star
 * stays in the save. One that has formed stays formed, so the numbers below
 * can be changed at any time without disturbing anybody's sky.
 */
import { milestoneSource, silverDays } from "./rewards"
import { weekStart, type LocalDay, type Star, type Voyage } from "./voyage"

/** ── The numbers. bobdub's to change. ── */
/** Silver Stars in one constellation. */
export const SILVERS_PER_CONSTELLATION = 7
/** Different days those Silver Stars must come from. They need not be in a row. */
export const DAYS_PER_CONSTELLATION = 7
/** Lights one person can be sent by the same player in a Monday-to-Sunday week. */
export const LIGHTS_PER_PERSON_PER_WEEK = 1

export const MAX_SKY_NAME = 40
export const MAX_LIGHT_LINE = 120
/** Lanterns kept in the cabin. The oldest goes when a new one would be one too many. */
export const MAX_LANTERNS = 12

/** A constellation in the save. Its stars are those after the previous one, up to and including `until`. */
export interface SkyEntry {
  /** The Silver Star that completed it. Unique, so it is also the constellation's id. */
  until: string
  /** The day it formed. */
  day: LocalDay
  /** Missing until the player has named it. */
  name?: string
  /** The legend that goes with the name. */
  legend?: string
  /** The one light it can send, once sent. */
  light?: { to: string; day: LocalDay; line: string }
}

/** A light someone sent this player: a small lantern in their cabin. */
export interface Lantern {
  id: string
  from: string
  line: string
  day: LocalDay
}

const silverNumber = (source: string) => Number(source.split(":")[1])

const lastFormed = (v: Voyage) => v.sky?.[v.sky.length - 1]

/** The stars on the chart being filled now: everything since the last constellation. */
export function chartStars(v: Voyage): Star[] {
  const last = lastFormed(v)
  return last ? v.stars.slice(v.stars.findIndex((s) => s.source === last.until) + 1) : v.stars
}

/** What has gathered towards the next constellation. */
export function skyProgress(v: Voyage): { silvers: number; days: number } {
  const last = lastFormed(v)
  const days = silverDays(v).slice(last ? silverNumber(last.until) : 0)
  return { silvers: days.length, days: new Set(days).size }
}

/** Join up every constellation the Silver Stars have reached. Returns the same object when there is none. */
export function formConstellations(v: Voyage): Voyage {
  const last = lastFormed(v)
  const days = silverDays(v)
  const formed: SkyEntry[] = []
  let silvers = 0
  let seen = new Set<LocalDay>()
  for (let i = last ? silverNumber(last.until) : 0; i < days.length; i++) {
    silvers++
    seen.add(days[i])
    if (silvers < SILVERS_PER_CONSTELLATION || seen.size < DAYS_PER_CONSTELLATION) continue
    formed.push({ until: milestoneSource(i + 1), day: days[i] })
    silvers = 0
    seen = new Set()
  }
  return formed.length ? { ...v, sky: [...(v.sky ?? []), ...formed] } : v
}

const change = (v: Voyage, until: string, fn: (e: SkyEntry) => SkyEntry): Voyage =>
  v.sky?.some((e) => e.until === until) ? { ...v, sky: v.sky.map((e) => (e.until === until ? fn(e) : e)) } : v

/** Name a constellation, or rename it. The legend is kept unless a new one is given. */
export function nameConstellation(v: Voyage, until: string, name: string, legend?: string): Voyage {
  const text = name.trim().slice(0, MAX_SKY_NAME)
  const was = v.sky?.find((e) => e.until === until)
  if (!text || !was || (was.name === text && (legend ?? was.legend) === was.legend)) return v
  return change(v, until, (e) => ({ ...e, name: text, ...(legend ? { legend } : {}) }))
}

/** This person can still be sent a light this week. */
export function canReceiveLight(v: Voyage, to: string): boolean {
  const week = weekStart(v.day)
  const sent = (v.sky ?? []).filter((e) => e.light?.to === to && weekStart(e.light.day) === week)
  return sent.length < LIGHTS_PER_PERSON_PER_WEEK
}

/**
 * Send a constellation's one light to one person. It changes nothing but this
 * record: no stars, no credits and nothing towards anybody's constellations.
 */
export function sendLight(v: Voyage, until: string, to: string, line: string): Voyage {
  const text = line.trim().slice(0, MAX_LIGHT_LINE)
  const entry = v.sky?.find((e) => e.until === until)
  if (!text || !to || !entry || entry.light || !canReceiveLight(v, to)) return v
  return change(v, until, (e) => ({ ...e, light: { to, day: v.day, line: text } }))
}

/** Hang a light someone sent in the cabin. The same light only ever arrives once. */
export function hangLantern(v: Voyage, lantern: Lantern): Voyage {
  const had = v.lanterns ?? []
  const line = lantern.line.trim().slice(0, MAX_LIGHT_LINE)
  if (!line || had.some((l) => l.id === lantern.id)) return v
  return { ...v, lanterns: [...had, { ...lantern, line }].slice(-MAX_LANTERNS) }
}

/** Take a lantern down. The sender is never told. */
export function stowLantern(v: Voyage, id: string): Voyage {
  if (!v.lanterns?.some((l) => l.id === id)) return v
  return { ...v, lanterns: v.lanterns.filter((l) => l.id !== id) }
}
