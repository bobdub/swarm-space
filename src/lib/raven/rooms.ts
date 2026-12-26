/**
 * The Raven · ship rooms (Voyage 2).
 *
 * The control room (the bridge) and the galley open with Voyage 2, whatever
 * course was chosen. Each room offers three optional crew jobs from the
 * catalogue; each one done for the first time changes the room for good (a
 * console lamp, the stove, a jar on the shelf).
 *
 * The control room also holds the chest. Botty stencilled SAFE on its lid,
 * which is why his note under the tavern floorboard said “LOCATION: SAFE.”
 * The brass key from under that floorboard opens it, and inside is the star
 * book. The wallet is not inside. It never is.
 *
 * Content only; the rules live in voyage.ts.
 */
import { DEFAULT_PREFS, type CrewPrefs, type Line } from "./crew"
import { questsIn, type CatalogueQuest } from "./questCatalogue"
import { hasBrassKey, roomFinds, roomOpen, type ShipRoom, type Voyage } from "./voyage"

export interface ShipRoomInfo {
  room: ShipRoom
  /** "The control room" */
  title: string
  /** One line on the room, for the log. */
  intro: string
  /** The plain description when the player walks in. */
  arrive: string
  arriveLines: Line[]
  /** What each job changes, e.g. "lamp". */
  unit: string
  /** Walk button, from the cabin. */
  walk: string
}

export const SHIP_ROOMS: Readonly<Record<ShipRoom, ShipRoomInfo>> = {
  bridge: {
    room: "bridge",
    title: "The control room",
    intro:
      "Captain Otto’s helm, Roger’s console and a window onto open space. Against the starboard wall sits an old sea chest with SAFE stencilled on the lid in Botty’s capitals.",
    arrive:
      "The control room. Amber screens glow along the console, Captain Otto’s chair faces a wide window full of stars, and an old sea chest marked SAFE sits against the starboard wall.",
    arriveLines: [
      { speaker: "Captain Otto", text: "The control room. Mind the buttons. Most of them do something." },
      { speaker: "Roger", text: "And one of them does nothing at all. Nobody remembers which. I am not telling." },
    ],
    unit: "lamp",
    walk: "Go to the control room",
  },
  galley: {
    room: "galley",
    title: "The galley",
    intro: "Robert’s stove, Mike’s kettle and a shelf that fills up as you go. Through the hatch from your cabin.",
    arrive: "The galley. A small stove, a kettle, a sink, and a long shelf with not very much on it yet. Robert’s orb sits by the bread bin.",
    arriveLines: [
      { speaker: "Robert", text: "Welcome to the galley. Everything in here is exactly where I left it, which worries me." },
      { speaker: "Bob", text: "(is already sitting in the sink)" },
    ],
    unit: "thing on the shelf",
    walk: "Go through the hatch to the galley",
  },
}

/** Botty's chest in the control room, before and after the brass key. */
export const CHEST = {
  lockedNoKey: {
    text: "An old sea chest with brass corners. SAFE is stencilled on the lid in Botty’s capitals. It is locked, and the keyhole is small and brass-shaped.",
    lines: [
      { speaker: "Bob", text: "It says SAFE." },
      { speaker: "Roger", text: "Botty labels things by what they are. He labelled the kettle KETTLE and the captain CAPTAIN." },
      { speaker: "Captain Otto", text: "It was a sticker. It came off." },
    ] as Line[],
  },
  lockedWithKey: {
    text: "Botty’s chest, marked SAFE. The brass key from under the tavern floorboard is in your pocket, and it looks exactly the right size.",
    lines: [
      { speaker: "Mike", text: "Dude. The key. The SAFE. It’s a safe." },
      { speaker: "Lord Edworthy", text: "Evidence, Michael. Though I concede this is rather a lot of it." },
    ] as Line[],
  },
  finished: {
    text: "Botty’s chest stands open. The star book lies on top with its last page turned, and three of Botty’s notes are pinned inside the lid.",
    lines: [{ speaker: "Roger", text: "Safe, safer, friend. As directions go, they are improving." }] as Line[],
  },
  open: {
    text: "Botty’s chest stands open. The star book lives here now, next to Botty’s second note. The wallet is still missing.",
    lines: [{ speaker: "Roger", text: "The star book is where you left it. So is the note. The wallet is not where anyone left it." }] as Line[],
  },
  opening: [
    { speaker: "Captain Otto", text: "Go on. It’s your key." },
    { speaker: "Roger", text: "(click)" },
    { speaker: "Mike", text: "Is it the wallet? Tell me it’s the wallet." },
    { speaker: "Roger", text: "Contents: one star book, very large, and a note." },
    { speaker: "Botty", text: "WALLET MOVED FOR SAFEKEEPING. LOCATION: SAFER." },
    { speaker: "Mike", text: "Dude." },
    { speaker: "Bob", text: "Which safer?" },
    { speaker: "Lord Edworthy", text: "The book, however, is magnificent. Every star you have ever earned, on its proper chart." },
    { speaker: "Captain Otto", text: "Keep it in the chest. It’s safe there. Botty says so." },
  ] as Line[],
  openingResult:
    "The brass key opens Botty’s chest. Inside is the star book, with every star you’ve earned on its own chart, and Botty’s second note: “Wallet moved for safekeeping. Location: safer.” The wallet is still missing.",
}

/** The end of Voyage 2: Dan's petal lifts the star book's last page. It leads into Voyage 3, which is about company. */
export const LAST_PAGE = {
  title: "The last page",
  /** Before Dan's garden has grown. */
  stuck: "The star book’s last page is stuck down. Dan says it wants a petal, and that petals come from gardens.",
  ready: "The star book’s last page is stuck down. Dan’s pressed petal is just thin enough to slide under the edge.",
  lines: [
    { speaker: "Roger", text: "The last page is stuck down. With honey. I make no accusations." },
    { speaker: "Dan", text: "(slides the pressed petal under the edge, and the page lets go)" },
    { speaker: "Botty", text: "WALLET MOVED FOR SAFEKEEPING. LOCATION: WITH A FRIEND." },
    { speaker: "Mike", text: "Dude. Which friend?" },
    { speaker: "Botty", text: "FIELD LEFT BLANK. TOO MANY RESULTS." },
    { speaker: "Lord Edworthy", text: "That is either appalling bookkeeping or the kindest thing I have ever read." },
    { speaker: "Bob", text: "Is it me? Would I know?" },
    { speaker: "Captain Otto", text: "Then we don’t search. We ask. That’s a different sort of voyage." },
  ] as Line[],
  result:
    "Dan’s petal lifts the star book’s last page. Botty’s third note reads: “Wallet moved for safekeeping. Location: with a friend.” That’s the end of Voyage 2. The wallet is still missing, but somebody is looking after it.",
  done: "Voyage 2 is complete. Botty’s third note says the wallet is with a friend. Your list, the crew’s jobs and every star carry on as they are.",
}

export interface ShipRoomState {
  info: ShipRoomInfo
  open: boolean
  /** Jobs done at least once, in the order first done. */
  found: CatalogueQuest[]
  offers: { quest: CatalogueQuest; accepted: boolean; found: boolean }[]
}

export function roomState(v: Voyage, room: ShipRoom): ShipRoomState {
  const quests = questsIn(room)
  const ids = roomFinds(v, room)
  return {
    info: SHIP_ROOMS[room],
    open: roomOpen(v),
    found: ids.map((id) => quests.find((q) => q.id === id)!),
    offers: quests.map((quest) => ({ quest, accepted: v.goals.some((g) => g.id === quest.id), found: ids.includes(quest.id) })),
  }
}

/** What the chest shows when looked at. */
export function chestLook(v: Voyage, prefs: CrewPrefs = DEFAULT_PREFS): { text: string; lines: Line[] } {
  const c = v.lastPage ? CHEST.finished : v.chestOpen ? CHEST.open : hasBrassKey(v) ? CHEST.lockedWithKey : CHEST.lockedNoKey
  return { text: c.text, lines: prefs.dialogue ? c.lines : [] }
}

/** Where the brass key is, for a player who has the chest but not the key yet. */
export function keyHint(v: Voyage): string {
  if (v.course === "tavern" || v.laterCourse === "tavern") return "The key may turn up under the tavern floorboard. Three clues lift it."
  return "Roger thinks the key is somewhere in The Green Cat & Red Dragon. Once Dan’s garden has grown, Captain Otto can take you there."
}
