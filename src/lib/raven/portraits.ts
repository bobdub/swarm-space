/**
 * The Raven · crew portraits.
 *
 * Who looks like what. Each crew member has a still (always shown first and
 * used when motion is off) and one or more short silent clips. Media lives in
 * `public/raven/`, so paths are plain URLs that work the same here and in the
 * Swarm Space Brain once `src/lib/raven/` and `public/raven/` are copied over.
 *
 * To add a character: drop `<look>/<n>.webp` and `<n>.mp4` into
 * `public/raven/crew/`, then add one entry below. Folders are named by look,
 * not by name, so reassigning a portrait is a one-line change here.
 */

import { asset } from "./asset"

export interface PortraitClip {
  /** Silent looping clip, H.264 MP4, 640×360. Characters drawn from the art pack have stills only. */
  video?: string
  /** Still from the same clip, WebP, 640×360. Also the video poster. */
  still: string
  /** Where the face sits, as a CSS object-position, so small crops keep it in frame. */
  focus?: string
}

export interface CrewPortrait {
  id: string
  /** Display name. */
  name: string
  /**
   * Every name this character speaks or gives quests under in crew.ts
   * ("Captain Otto", "Otto", …). Matched as whole words.
   */
  names: string[]
  /** Plain description for screen readers and when images fail. */
  alt: string
  clips: PortraitClip[]
}

const BASE = asset("raven/")

const clip = (look: string, n: number, focus = "50% 30%"): PortraitClip => ({
  video: `${BASE}crew/${look}/${n}.mp4`,
  still: `${BASE}crew/${look}/${n}.webp`,
  focus,
})

/** A still from The-Raven-DWMW-Game-Art pack, cropped to 640×360. No clip yet. */
const still = (look: string, n: number, focus = "50% 30%"): PortraitClip => ({
  still: `${BASE}crew/${look}/${n}.webp`,
  focus,
})

export const PORTRAITS: readonly CrewPortrait[] = [
  {
    id: "otto",
    name: "Captain Otto",
    names: ["Captain Otto", "Otto"],
    alt: "Captain Otto, a white-bearded elder in a red robe, on the bridge of The Raven.",
    clips: [clip("elder", 1, "40% 25%"), clip("elder", 2, "45% 25%"), clip("elder", 3, "50% 25%"), still("elder", 4, "50% 25%")],
  },
  {
    id: "mike",
    name: "Mike",
    names: ["Mike"],
    alt: "Mike, a dragon with glowing orange scales, at the ship’s console.",
    clips: [clip("dragon", 2, "35% 25%"), clip("dragon", 1, "70% 20%"), clip("dragon", 3, "55% 25%"), clip("dragon", 4, "50% 20%"), still("dragon", 5, "38% 25%")],
  },
  {
    id: "bob",
    name: "Bob the Green Cat",
    names: ["Bob the Green Cat", "Bob"],
    alt: "Bob the Green Cat, a large fluffy green cat, aboard The Raven.",
    clips: [clip("green-cat", 2, "45% 35%"), clip("green-cat", 3, "45% 35%"), clip("green-cat", 1, "40% 40%"), still("green-cat", 4, "50% 35%")],
  },
  {
    id: "roger",
    name: "Roger",
    names: ["Roger"],
    alt: "Roger, the voice of The Raven, in his bronze mechanical body at the helm.",
    clips: [still("roger", 1, "50% 30%"), still("roger", 2, "40% 30%"), still("roger", 3, "40% 30%")],
  },
  {
    id: "robert",
    name: "Robert the Wizard",
    names: ["Robert the Wizard", "Robert"],
    alt: "Robert the Wizard, curly-haired and bespectacled in blue and gold, holding a glowing scrying orb.",
    clips: [still("robert", 1, "38% 25%")],
  },
  {
    id: "edworthy",
    name: "Lord Edworthy",
    names: ["Lord Edworthy", "Edworthy"],
    alt: "Lord Edworthy, tall and pale with dark curls, in an embroidered navy coat.",
    clips: [still("edworthy", 1, "72% 25%"), still("edworthy", 2, "32% 25%")],
  },
  {
    id: "dan",
    name: "Dan",
    names: ["Dan", "SatoriD"],
    alt: "Dan, the lil bee shaman, masked, among flowers and monarch wings.",
    clips: [still("dan", 2, "62% 30%"), still("dan", 1, "80% 20%")],
  },
  {
    id: "death",
    name: "Death",
    names: ["Death"],
    alt: "Death, a dark-haired man in a hoodie and apron, on the bridge of The Raven.",
    clips: [still("death", 1, "35% 25%"), still("death", 2, "38% 25%")],
  },
  {
    id: "botty",
    name: "Botty",
    names: ["Botty"],
    alt: "Botty, a small oblong clay robot with luminous eyes, from The Green Cat & Red Dragon episodes.",
    clips: [still("botty", 1, "50% 40%")],
  },
  {
    id: "storyella",
    name: "Storyella",
    names: ["Storyella"],
    alt: "Storyella the Fairy, with amber-glass wings, aboard The Raven.",
    clips: [still("storyella", 1, "45% 25%"), still("storyella", 2, "42% 25%")],
  },
]

/** The view from the bridge: a golden vortex. Used behind the cabin porthole while in orbit. */
export const SHIP_VIEW: PortraitClip = {
  video: `${BASE}ship/vortex.mp4`,
  still: `${BASE}ship/vortex.webp`,
  focus: "50% 40%",
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * The portrait for a speaker or quest giver, if one exists. "Roger and Mike"
 * finds Mike; the longest matching name wins, so "Captain Otto" beats "Otto".
 */
export function portraitFor(who: string | null | undefined): CrewPortrait | undefined {
  if (!who) return undefined
  let best: { p: CrewPortrait; len: number; at: number } | undefined
  for (const p of PORTRAITS) {
    for (const n of p.names) {
      const m = new RegExp(`(^|[^\\p{L}])${escape(n)}(?![\\p{L}])`, "iu").exec(who)
      if (!m) continue
      const at = m.index + m[1].length
      if (!best || at < best.at || (at === best.at && n.length > best.len)) best = { p, len: n.length, at }
    }
  }
  return best?.p
}

/** A stable clip for a moment (e.g. the goal id), so the same quest always shows the same clip. */
export function clipFor(p: CrewPortrait, key = ""): PortraitClip {
  let h = 0
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return p.clips[h % p.clips.length]
}
