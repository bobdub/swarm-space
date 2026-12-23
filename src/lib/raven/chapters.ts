/**
 * The Raven · Voyage 2 chapters.
 *
 * Voyage 1 ends with Captain Otto's choice. Each course opens a chapter the
 * next morning: the paw prints lead to The Green Cat & Red Dragon (“Under the
 * floorboard”), the flower goes to seed in the porthole (“Flower-Song”). In
 * each, the crew offer small optional quests from the catalogue. Every quest
 * completed for the first time adds a clue or a bloom; three of them bring the
 * chapter's finale, and then Otto offers the other heading too.
 *
 * Story state is derived from completions, so nothing here can be lost,
 * farmed or become overdue. Content only; the rules live in voyage.ts.
 */
import { DEFAULT_PREFS, type CrewPrefs, type Line } from "./crew"
import { questsFor, type CatalogueQuest } from "./questCatalogue"
import { CLUES_TO_FINALE, chapterOpen, cluesFound, type Course, type LocalDay, type Voyage } from "./voyage"

export interface Chapter {
  course: Course
  /** "Voyage 2 · Under the floorboard" */
  title: string
  /** Where it happens, for the log. */
  place: string
  /** One line on what the chapter is about. */
  intro: string
  opening: Line[]
  openingResult: string
  /** "clue" or "bloom", for progress text. */
  unit: "clue" | "bloom"
  /** What the finale needs, e.g. "before the floorboard comes up". */
  goal: string
  finale: Line[]
  finaleResult: string
  /** What the player keeps from the finale. */
  keepsake: string
  /** The other heading, offered after the finale. */
  other: { label: string; lines: Line[] }
}

export const CHAPTERS: Readonly<Record<Course, Chapter>> = {
  tavern: {
    course: "tavern",
    title: "Voyage 2 · Under the floorboard",
    place: "The Green Cat & Red Dragon",
    intro: "Bob’s paw prints lead to the tavern. Mike is sure the wallet is under a floorboard. Lord Edworthy wants evidence first.",
    opening: [
      { speaker: "Bob", text: "This way. (She sets off along the corridor, down the ramp and across the village.)" },
      { speaker: "Captain Otto", text: "Follow the cat." },
      { speaker: "Roger", text: "Arriving at The Green Cat & Red Dragon. Distance travelled: one cat." },
      { speaker: "Mike", text: "Third board from the hearth. I’m telling you. It’s always a floorboard." },
      { speaker: "Lord Edworthy", text: "One does not simply lift a floorboard in a respectable establishment. One gathers evidence." },
    ],
    openingResult:
      "You follow Bob’s paw prints to The Green Cat & Red Dragon. The crew each have a small job for you. Every one you do turns up a clue, and three clues are enough evidence to lift the floorboard.",
    unit: "clue",
    goal: "before the floorboard comes up",
    finale: [
      { speaker: "Lord Edworthy", text: "That is quite enough evidence. You may lift the floorboard." },
      { speaker: "Mike", text: "(lifts the third board from the hearth)" },
      { speaker: "Mike", text: "Dude. It’s not the wallet." },
      { speaker: "Roger", text: "Contents: one small brass key and a note." },
      { speaker: "Botty", text: "WALLET MOVED FOR SAFEKEEPING. LOCATION: SAFE." },
      { speaker: "Bob", text: "Which safe?" },
      { speaker: "Captain Otto", text: "Then we find the safe." },
    ],
    finaleResult: "Under the floorboard: a small brass key and Botty’s note, “Wallet moved for safekeeping. Location: safe.” The wallet is still missing.",
    keepsake: "A small brass key from under the floorboard, and Botty’s note.",
    other: {
      label: "Ask Dan to plant the flower",
      lines: [
        { speaker: "Dan", text: "While you were digging, my flower made seeds. Seeds are flowers that haven’t decided yet." },
        { speaker: "Captain Otto", text: "Plant them. The safe can wait. Safes are good at waiting." },
      ],
    },
  },
  flower: {
    course: "flower",
    title: "Voyage 2 · Flower-Song",
    place: "The flowering porthole",
    intro: "Dan’s flower has gone to seed. Each small job the crew offer plants one, and the porthole grows a garden.",
    opening: [
      { speaker: "Dan", text: "The flower in the porthole made seeds overnight. Seeds are flowers that haven’t decided yet." },
      { speaker: "Roger", text: "The porthole is now sixty per cent flower." },
      { speaker: "Bob", text: "Are we growing a garden in a spaceship?" },
      { speaker: "Dan", text: "Every little thing you do, I plant one. Let’s see what grows." },
    ],
    openingResult:
      "Dan’s flower has gone to seed. The crew each have a small job for you. Every one you do plants a seed, and three blooms make the porthole a garden.",
    unit: "bloom",
    goal: "before the porthole becomes a garden",
    finale: [
      { speaker: "Dan", text: "Three flowers. Now they’re a garden. A garden is what flowers make when they stop counting." },
      { speaker: "Roger", text: "A petal has fallen onto the star chart." },
      { speaker: "Storyella", text: "oooooooooo" },
      { speaker: "Roger", text: "Translation: the petal landed on the tavern. The flowers think the wallet went there." },
      { speaker: "Bob", text: "Flowers can think?" },
    ],
    finaleResult: "The porthole is a garden. A petal falls onto the chart and lands on The Green Cat & Red Dragon. The wallet is still missing.",
    keepsake: "A pressed petal that points to the tavern.",
    other: {
      label: "Follow the paw prints",
      lines: [
        { speaker: "Captain Otto", text: "The petal says tavern. Bob says tavern. Helm, follow the cat." },
        { speaker: "Bob", text: "I’m right here." },
      ],
    },
  },
}

const speak = (lines: Line[], prefs: CrewPrefs) => (prefs.dialogue ? lines : [])

export interface QuestOffer {
  quest: CatalogueQuest
  /** On the player's list right now. */
  accepted: boolean
  /** Its clue or bloom has been found. */
  found: boolean
}

export interface ChapterState {
  chapter: Chapter
  /** The course is set but the chapter opens next morning. */
  waiting: boolean
  open: boolean
  /** Clues or blooms found, in the order they were found. */
  found: CatalogueQuest[]
  finale: boolean
  offers: QuestOffer[]
}

/** The chapters this voyage has begun or is waiting for, first course first. */
export function chapterStates(v: Voyage, day: LocalDay = v.day): ChapterState[] {
  const courses = [v.course, v.laterCourse].filter((c): c is Course => !!c)
  return courses.map((course) => {
    const open = chapterOpen(v, course, day)
    const quests = questsFor(course)
    const foundIds = cluesFound(v, course)
    return {
      chapter: CHAPTERS[course],
      waiting: !open,
      open,
      found: foundIds.map((id) => quests.find((q) => q.id === id)!),
      finale: foundIds.length >= CLUES_TO_FINALE,
      offers: quests.map((quest) => ({ quest, accepted: v.goals.some((g) => g.id === quest.id), found: foundIds.includes(quest.id) })),
    }
  })
}

/** "Clue 2 of 3 before the floorboard comes up." or "Clue 5 found." */
export function progressText(chapter: Chapter, n: number): string {
  const unit = chapter.unit === "clue" ? "Clue" : "Bloom"
  return n <= CLUES_TO_FINALE ? `${unit} ${n} of ${CLUES_TO_FINALE} ${chapter.goal}.` : `${unit} ${n} found.`
}

export const openingLines = (course: Course, prefs: CrewPrefs = DEFAULT_PREFS): Line[] => speak(CHAPTERS[course].opening, prefs)
export const finaleLines = (course: Course, prefs: CrewPrefs = DEFAULT_PREFS): Line[] => speak(CHAPTERS[course].finale, prefs)
