/**
 * The Raven · talking to the crew and looking around the cabin.
 *
 * Optional, never required for a tick. The same targets are clickable in the
 * 3D cabin and listed as buttons in the ship log, so nothing depends on WebGL.
 * Talking first plays each character's story scenes (which change with the
 * slippers, flower and course), then a pep talk from pep.ts that never repeats.
 * Every talk shows the character's portrait clip as the scene's picture.
 */
import { asset } from "./asset"
import { chestArt } from "./chestArt"
import { DEFAULT_PREFS, everDone, slippers, type CrewPrefs, type Line } from "./crew"
import { pepTalk } from "./pep"
import { PORTRAITS, clipFor } from "./portraits"
import type { SceneArt } from "./scenes"
import { CLUES_TO_FINALE, chapterOpen, cluesFound, isComplete, roomFinds, roomOpen, type Voyage } from "./voyage"
import { SHIP_ROOMS, chestLook } from "./rooms"
import { emberState } from "./care"
import { TREASURES, treasures } from "./treasures"
import { constellations } from "./constellations"
import { chartStars } from "./sky"

export type CrewId = "otto" | "mike" | "bob" | "roger" | "robert" | "edworthy" | "dan" | "death" | "storyella"

export interface CrewMember {
  id: CrewId
  name: string
  /** One line on what they look after aboard, shown in the log. */
  role: string
  /** False for crew who visit only when invited. */
  aboard: boolean
}

export const CREW_ROSTER: readonly CrewMember[] = [
  { id: "otto", name: "Captain Otto", role: "Sets the course. Takes the smallest journey seriously.", aboard: true },
  { id: "mike", name: "Mike", role: "Understands inertia. Small starts, walks and rest.", aboard: true },
  { id: "bob", name: "Bob the Green Cat", role: "Everyday care, company and the only dry towel.", aboard: true },
  { id: "roger", name: "Roger", role: "The voice of The Raven. Remembers your order. Knows when to be quiet.", aboard: true },
  { id: "robert", name: "Robert the Wizard", role: "Turns big jobs into little spells, and occasionally reverses time.", aboard: true },
  { id: "edworthy", name: "Lord Edworthy", role: "Correspondence, lists and exceedingly important unfinished business.", aboard: true },
  { id: "dan", name: "Dan", role: "The lil bee shaman. Flower-Song quests and greetings.", aboard: true },
  { id: "storyella", name: "Storyella", role: "The Fairy. Her wings say what she means.", aboard: true },
  { id: "death", name: "Death", role: "Visits only by invitation, for tea or quiet company. Never because you missed something.", aboard: false },
]

type Talk = (v: Voyage) => Line[][]

const TALK: Record<CrewId, Talk> = {
  otto: (v) => [
    v.course
      ? [{ speaker: "Captain Otto", text: v.course === "tavern" ? "We follow the cat when you’re ready. The ship doesn’t mind waiting. She’s a ship." : "Dan’s flower is doing well in the porthole. Better than the last navigator." }]
      : [{ speaker: "Captain Otto", text: "Every voyage starts in a bunk. Mine did. I stayed in it three days. It was a very good bunk." }],
    [
      { speaker: "Captain Otto", text: "I turned the brightness down on the dashboard once." },
      { speaker: "Bob", text: "It was a star." },
      { speaker: "Captain Otto", text: "Much better, though." },
    ],
    [{ speaker: "Captain Otto", text: "Arr. (He clears his throat.) Sorry. That one gets out sometimes." }],
  ],
  mike: (v) => [
    isComplete(v, "bed")
      ? [{ speaker: "Mike", text: "You’re up. I’m up. Nobody panic." }]
      : [{ speaker: "Mike", text: "Take your time, dude. The floor’s not going anywhere. I checked." }],
    [
      { speaker: "Mike", text: "Have you seen my wallet?" },
      { speaker: "Roger", text: "It has not been seen since the last time you asked." },
      { speaker: "Mike", text: "Cool. Cool cool." },
    ],
    [{ speaker: "Mike", text: "I had a plan for today. Then I sat down. Then the plan sat down too." }],
  ],
  bob: (v) => [
    slippers(v).found === 1
      ? [{ speaker: "Bob", text: "Why do people have two feet but only lose one slipper?" }]
      : slippers(v).found === 2
        ? [{ speaker: "Bob", text: "Now you have two slippers and no wallet. Is that better?" }]
        : [{ speaker: "Bob", text: "Is that my towel?" }, { speaker: "Roger", text: "It is the ship’s towel." }, { speaker: "Bob", text: "So, mine." }],
    [{ speaker: "Bob", text: "(sits on the exact button you were about to press)" }],
    [{ speaker: "Bob", text: "If you’re tired, why don’t you just lie down?" }, { speaker: "Mike", text: "That’s… actually fair." }],
  ],
  roger: (v) => [
    [{ speaker: "Roger", text: `Current heading: ${v.course === "tavern" ? "the tavern, via cat" : v.course === "flower" ? "the flowering porthole" : "the kitchen"}. Estimated arrival: whenever you like.` }],
    [{ speaker: "Roger", text: "If you’d like me to be quiet, turn off crew dialogue in the log settings. I will still log the distance. Silently." }],
    [{ speaker: "Roger", text: "Searches in progress: one wallet. Searches completed: none. Morale: unaffected." }],
  ],
  robert: (v) => [
    isComplete(v, "galley")
      ? [{ speaker: "Robert", text: "The hatch is still open. I’ve decided not to touch it. That’s also a spell." }]
      : [{ speaker: "Robert", text: "Every big job is just several small spells in a coat. Step one of every spell: pick up the sponge." }],
    [{ speaker: "Robert", text: "I looked into the orb this morning. It showed me this cabin. Thanks, orb." }],
  ],
  edworthy: (v) => [
    everDone(v, "work")
      ? [{ speaker: "Lord Edworthy", text: "I have begun a fresh list. Item one: thank whoever moved my slipper. Item two: discover whose slipper it was." }]
      : [{ speaker: "Lord Edworthy", text: "I am composing a strongly worded letter to whoever designed slippers. I am on page three of the salutation." }],
    [{ speaker: "Lord Edworthy", text: "A flask is not a drink, it is a philosophy. A small, silver, warming philosophy." }],
  ],
  dan: (v) => [
    slippers(v).flower
      ? [{ speaker: "Dan", text: "The flower likes the slipper. They never would have met without you." }]
      : [{ speaker: "Dan", text: "What did you see on the way to the kettle? Keep it if you like. A private answer stays aboard." }],
    [{ speaker: "Dan", text: "Two things make a third thing. A sock and a song. A cup and a morning. You and a ship." }],
  ],
  storyella: () => [
    [{ speaker: "Storyella", text: "oooooooooo" }],
    [{ speaker: "Storyella", text: "oooooooooo" }, { speaker: "Roger", text: "She says the light by your bunk is a good colour today." }],
  ],
  death: () => [
    [{ speaker: "Death", text: "Kettle’s on. I’m off duty. The apron says so." }],
    [{ speaker: "Death", text: "I watched a tea tutorial. Forty minutes. The kettle boiled at thirty-eight." }],
    [{ speaker: "Death", text: "(pours two cups, sits with you, and says nothing at all for a while)" }],
  ],
}

/**
 * The n-th thing a crew member says (n counts talks, from 0). The story scenes
 * come first, then pep talks, so nothing repeats for over a thousand talks.
 * Empty when dialogue is off.
 */
export function talkLines(id: CrewId, v: Voyage, n = 0, prefs: CrewPrefs = DEFAULT_PREFS): Line[] {
  if (!prefs.dialogue) return []
  const story = TALK[id](v)
  const k = Math.max(0, Math.floor(n))
  return k < story.length ? story[k] : pepTalk(id, k - story.length)
}

/** The picture for the n-th talk: the character's portrait clips, in turn. */
export function talkArt(id: CrewId, n = 0): SceneArt | undefined {
  const p = PORTRAITS.find((x) => x.id === id)
  if (!p) return undefined
  const c = p.clips.length > 1 ? p.clips[Math.abs(Math.floor(n)) % p.clips.length] : clipFor(p)
  return { src: c.still, alt: p.alt, ...(c.video ? { video: c.video } : {}) }
}

const SCENE_ART_TAVERN: SceneArt = {
  src: asset("/raven/scenes/tavern-hearth.webp"),
  alt: "Inside The Green Cat & Red Dragon: timber tables, a stone hearth with a roaring fire and a dragon skull above it.",
}

/** The view from the cabin porthole: an umbrella drifting past in space. */
export const PORTHOLE_ART: SceneArt = {
  src: asset("/raven/ship/umbrella.webp"),
  video: asset("/raven/ship/umbrella.mp4"),
  alt: "Through the ship’s window, a lone black umbrella drifts past in the dark.",
}

export type LookTarget = "bunk" | "slipper" | "towel" | "chart" | "hatch" | "desk" | "porthole" | "intercom" | "floorboard" | "hearth" | "bridge" | "chest" | "tavernDoor" | "galley" | "screen" | "tavernScreen" | "sky" | "lantern" | "shelf" | "ember"

/** The control room, after the bridge in the art pack. */
export const BRIDGE_ART: SceneArt = {
  src: asset("/raven/scenes/bridge-crew.webp"),
  alt: "The Raven’s control room: amber consoles, Captain Otto at the controls, Bob on a chair and space through the wide window.",
}

/** Things to look at. Those with `when` appear only once the story reaches them. */
export const LOOK_TARGETS: ReadonlyArray<{ id: LookTarget; label: string; when?: (v: Voyage) => boolean }> = [
  { id: "bunk", label: "Look at the bunk" },
  { id: "towel", label: "Look at the towels" },
  { id: "slipper", label: "Look for slippers" },
  { id: "desk", label: "Look at the desk" },
  { id: "hatch", label: "Look at the galley hatch" },
  { id: "porthole", label: "Look out of the porthole" },
  { id: "chart", label: "Look at the star chart" },
  { id: "intercom", label: "Look at the intercom" },
  { id: "floorboard", label: "Look at the floorboard", when: (v) => chapterOpen(v, "tavern") },
  { id: "hearth", label: "Look at the hearth", when: (v) => chapterOpen(v, "tavern") },
  { id: "bridge", label: "Look around the control room", when: (v) => roomOpen(v) },
  { id: "chest", label: "Look at the chest marked SAFE", when: (v) => roomOpen(v) },
  { id: "tavernDoor", label: "Look at the tavern door", when: (v) => roomOpen(v) && !chapterOpen(v, "tavern") },
  { id: "sky", label: "Look at your sky", when: (v) => !!v.sky?.length },
  { id: "lantern", label: "Look at the lantern", when: (v) => !!v.lanterns?.length },
  { id: "galley", label: "Look around the galley", when: (v) => roomOpen(v) },
  // The self-care app's cabin.
  { id: "shelf", label: "Look at your treasure shelf", when: (v) => !!v.care?.met },
  { id: "ember", label: "Look at the cushion", when: (v) => emberState(v).stage !== "none" },
]

/** The look targets the player can use right now. */
export const lookTargets = (v: Voyage) => LOOK_TARGETS.filter((t) => !t.when || t.when(v))

/**
 * What the player finds when they look at something. `text` is the plain
 * description (always shown); `lines` is optional crew commentary.
 */
export function lookAt(target: LookTarget, v: Voyage, prefs: CrewPrefs = DEFAULT_PREFS): { text: string; lines: Line[]; art?: SceneArt } {
  const say = (lines: Line[]) => (prefs.dialogue ? lines : [])
  const story = slippers(v)
  switch (target) {
    case "bunk":
      return isComplete(v, "bed")
        ? { text: "The bunk light is on. The blanket remembers the shape of you.", lines: say([{ speaker: "Roger", text: "Bunk vacated. Bunk remains available." }]) }
        : { text: "The bunk is warm and very comfortable. The floor is about one bunk away.", lines: say([{ speaker: "Mike", text: "Get out of bed is the first thing on the list, dude. One tap." }]) }
    case "screen":
      // The ship log opens the screening wall for this one (RavenPanel); the words are for hosts that don't.
      return { text: "A screen on the cabin wall, tuned to Dude, Where’s My Wallet? Open Watch DWMW in the ship log to play an episode.", lines: [] }
    case "tavernScreen":
      // The ship log fills the window with the player for this one; the words are for hosts that don't.
      return { text: "The tavern’s screen, tuned to Dude, Where’s My Wallet? Open Watch DWMW in the ship log to play an episode.", lines: [] }
    case "towel":
      return isComplete(v, "wash")
        ? { text: "Bob has moved to the second towel. Damp paw prints lead across the floor.", lines: say([{ speaker: "Bob", text: "Don’t look at me. Look at the towel." }]) }
        : { text: "Bob the Green Cat is asleep on the only clean towel. The second towel is underneath her.", lines: say([{ speaker: "Bob", text: "(does not wake up, but her ear turns towards you)" }]) }
    case "slipper":
      if (story.found === 0) return { text: "No slippers in sight. Something tells you to look under the bunk once you’re up.", lines: [] }
      if (story.found === 1)
        return {
          text: everDone(v, "bed") ? "One slipper is under the bunk. The other one is somewhere aboard." : "One slipper is on Edworthy’s desk. Its partner is somewhere aboard.",
          lines: say([{ speaker: "Bob", text: "Slippers come in twos." }]),
        }
      return {
        text: story.flower ? "Both slippers are found. One of them has a flower growing in it." : "Both slippers are found. The wallet is still missing.",
        lines: say([{ speaker: "Mike", text: "Two slippers. Zero wallets. Progress." }]),
      }
    case "desk":
      if (isComplete(v, "work"))
        return { text: "Edworthy’s list is rolled up. The other slipper sits where his flask used to rest.", lines: say([{ speaker: "Lord Edworthy", text: "Mind the flask." }]) }
      return everDone(v, "work")
        ? { text: "Lord Edworthy has started a fresh list. The other slipper is still on the desk.", lines: say([{ speaker: "Lord Edworthy", text: "A new day deserves a new list. This one is barely three pages." }]) }
        : { text: "Lord Edworthy’s list unrolls off the desk and across the floor. It is on its fourth page.", lines: say([{ speaker: "Lord Edworthy", text: "Do pick the first actual job. I’m terribly curious which it will be." }]) }
    case "hatch":
      return isComplete(v, "galley")
        ? { text: "The galley hatch is open. Nothing from yesterday is in the sink. Probably.", lines: say([{ speaker: "Robert", text: "Time is behaving. For now." }]) }
        : { text: "The galley hatch is jammed. Something on the other side clinks like a cup.", lines: say([{ speaker: "Robert", text: "One cup counts. I’m a wizard, not a monster." }]) }
    case "porthole": {
      const umbrella = " An umbrella drifts past the glass, all on its own."
      if (v.course === "flower") return { text: `Flowers ring the porthole. Beyond them, the stars look interested.${umbrella}`, lines: say([{ speaker: "Dan", text: "It’s growing towards the light. All of it." }]), art: PORTHOLE_ART }
      if (v.course === "tavern") return { text: `Far below, the lights of the village and The Green Cat & Red Dragon.${umbrella}`, lines: say([{ speaker: "Mike", text: "Floorboards. I’m telling you." }]), art: PORTHOLE_ART }
      return {
        text: `The Raven is in orbit. Far below are the village lights near The Green Cat & Red Dragon.${umbrella}`,
        lines: say([
          { speaker: "Bob", text: "Whose umbrella is that?" },
          { speaker: "Roger", text: "Unclaimed. Like Mike’s wallet. I am keeping a list." },
        ]),
        art: PORTHOLE_ART,
      }
    }
    case "chart": {
      const n = chartStars(v).length
      if (!n && v.sky?.length)
        return {
          text: "A fresh chart on the cabin door. The last one’s stars are in your sky now.",
          lines: say([{ speaker: "Roger", text: "I have kept the old pins. They are warm." }]),
        }
      return {
        text: n ? `${n} ${n === 1 ? "star" : "stars"} on your cabin door chart. Each one stays yours.` : "Your cabin door chart is empty. The first star is one tap away.",
        lines: say([{ speaker: "Roger", text: n ? "I have logged every one. In order." : "I have the pins ready." }]),
      }
    }
    case "intercom":
      return { text: "The intercom shows whoever has the next quest for you.", lines: say([{ speaker: "Roger", text: "This is the intercom. I am also the intercom." }]) }
    case "floorboard": {
      const n = cluesFound(v, "tavern").length
      if (n >= CLUES_TO_FINALE)
        return {
          text: "The third board from the hearth is up. Where the brass key lay there is only dust, and Botty’s handwriting on the joist: “SAFE.”",
          lines: say([{ speaker: "Bob", text: "I liked it better when it was warm." }]),
        }
      if (n === 0)
        return { text: "The third board from the hearth looks like every other board. Mike is staring at it.", lines: say([{ speaker: "Mike", text: "That one. I can feel it." }]) }
      return {
        text: `The third board from the hearth. ${n} ${n === 1 ? "clue points" : "clues point"} at it. Lord Edworthy wants ${CLUES_TO_FINALE}.`,
        lines: say([{ speaker: "Lord Edworthy", text: "Evidence, not feelings, Michael." }]),
      }
    }
    case "hearth":
      return {
        text: "A stone hearth with a roaring fire. A dragon skull hangs above it, looking pleased with itself.",
        lines: say([{ speaker: "Robert", text: "I could make it roar louder. I’ve been asked not to." }]),
        art: SCENE_ART_TAVERN,
      }
    case "bridge": {
      const lamps = roomFinds(v, "bridge").length
      const lit = lamps ? ` ${lamps === 1 ? "One lamp is" : `${lamps} lamps are`} lit along the console.` : " The lamps along the console are dark, waiting for a job."
      return { text: `${SHIP_ROOMS.bridge.arrive}${lit}`, lines: say(SHIP_ROOMS.bridge.arriveLines), art: BRIDGE_ART }
    }
    case "sky": {
      const sky = constellations(v)
      if (!sky.length) return { text: "The usual stars, and room for some of your own.", lines: [] }
      return {
        text: `Your own sky, through the control room window: ${sky.map((c) => c.title).join(", ")}. Open “Your sky” for the stories and the stars in each.`,
        lines: say([{ speaker: "Roger", text: "They are not on any official chart. I have checked the official charts and written “incomplete” on them." }]),
      }
    }
    case "lantern": {
      const l = v.lanterns?.[v.lanterns.length - 1]
      if (!l) return { text: "An empty hook. It isn’t waiting for anything.", lines: [] }
      return {
        text: `A small lantern from ${l.from}. The line on it reads: “${l.line}”`,
        lines: say([{ speaker: "Bob", text: "It’s warm. I’ve decided to sit near it." }]),
      }
    }
    case "shelf": {
      const found = treasures(v)
      if (!found.length) return { text: "Your treasure shelf, with a place for each thing the crew turn up. The first arrives with your first Silver Star.", lines: say([{ speaker: "Bob", text: "I tried the shelf. It’s good. I left it for you." }]) }
      const last = found[found.length - 1]
      return {
        text: `Your treasure shelf: ${found.length} of ${TREASURES.length}. The newest is ${last.name.charAt(0).toLowerCase()}${last.name.slice(1)}. ${last.about}`,
        lines: say([last.found]),
      }
    }
    case "ember": {
      const e = emberState(v)
      if (e.stage === "hatched") return { text: "Ember has the good cushion. She is keeping it warm, whether or not it asked.", lines: say([{ speaker: "Bob", text: "She breathes on my towel. I allow it. It’s warm." }]) }
      return { text: "The warm egg, on a cushion Bob gave up. It glows a little when the room is quiet.", lines: say([{ speaker: "Bob", text: "I sat on it for a bit. Not in a mum way. In a cat way." }]) }
    }
    case "chest":
      return { ...chestLook(v, prefs), art: chestArt(v) }
    case "tavernDoor":
      return {
        text: "The door from the control room to The Green Cat & Red Dragon. The lamp over it is dark. It opens when Captain Otto sets a heading for the tavern.",
        lines: say([{ speaker: "Captain Otto", text: "The tavern isn’t going anywhere. I’ve checked. Twice, with refreshments." }]),
      }
    case "galley": {
      const n = roomFinds(v, "galley").length
      const shelf = n ? ` ${n === 1 ? "One thing sits" : `${n} things sit`} on the shelf now.` : ""
      return { text: `${SHIP_ROOMS.galley.arrive}${shelf}`, lines: say(SHIP_ROOMS.galley.arriveLines) }
    }
  }
}
