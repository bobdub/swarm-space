/**
 * The Raven · crew dialogue, printable labels and scene cues (Voyage 1).
 *
 * Content only: who gives each quest, what they say, what changes aboard the
 * ship and which visual cue the cabin and ship log show. Dialogue and motion
 * can each be switched off by the player; every cue still carries a
 * plain-text description so nothing depends on either.
 *
 * Writing rules (from the DWMW guide, "How to write the next scene"):
 * - Each character wants something different. Roger is literal, Mike is
 *   mellow and dry, Bob asks the devastatingly obvious question, Otto takes
 *   the smallest journey seriously, Edworthy is grandly courteous about very
 *   little, Robert fixes the wrong thing with magic, Dan makes a third thing
 *   out of two, Botty announces conclusions in capitals.
 * - Nobody says "great job". The joke is in what changes aboard.
 * - Repeat days get different lines (`doneMore`), so a routine never turns
 *   into the same congratulation.
 */
import { PRACTICE_REWARD_LABEL, progress } from "./rewards"
import { catalogueQuest } from "./questCatalogue"
import {
  DEFAULT_GOALS,
  isComplete,
  isStepDone,
  labelFor,
  type Course,
  type GoalId,
  type Route,
  type Voyage,
} from "./voyage"

export interface Line {
  speaker: string
  text: string
}

/** Player preferences for presentation. Both default to on. */
export interface CrewPrefs {
  dialogue: boolean
  motion: boolean
  /** The self-care app's 3D ship. On unless switched off. */
  ship?: boolean
  /** Show star totals in words instead of rows of stars. Off unless switched on. */
  quiet?: boolean
}

export const DEFAULT_PREFS: CrewPrefs = { dialogue: true, motion: true }

/** Something the cabin or log can show. `id` is stable for renderers; `text` is the accessible description. */
export type CueId =
  | "bunkLight"
  | "slipperUnderBunk"
  | "bobSecondTowel"
  | "dampPawPrints"
  | "galleyHatchOpen"
  | "listRolledUp"
  | "slipperOnDesk"
  | "flowerInSlipper"
  | "silverStar"
  | "pawTrailToTavern"
  | "floweringPorthole"

export interface Cue {
  id: CueId
  text: string
  /** True only when motion is on and the cue has an animation. */
  animate: boolean
}

interface CueDef {
  id: CueId
  text: string
  animated: boolean
}

export interface CrewQuest {
  giver: string
  /** Before the tick: the quest as offered. */
  ask: Line[]
  /** After the parent goal completes, the first time. */
  done: Line[]
  /** Lines for later days, used in turn so the routine stays fresh. */
  doneMore: Line[][]
  /** What one step of a split goal earns. */
  step: Line
  /** Plain description of what changed aboard. */
  result: string
  /** Today's cues: the cabin starts fresh each morning. */
  cues: CueDef[]
}

export const CREW: Readonly<Record<"bed" | "wash" | "galley" | "work" | "greeting", CrewQuest>> = {
  bed: {
    giver: "Roger and Mike",
    ask: [
      { speaker: "Roger", text: "Distance from bunk to floor: one bunk." },
      { speaker: "Mike", text: "Dude. The floor’s right there. It’s pretty much waiting for you." },
    ],
    done: [
      { speaker: "Roger", text: "One member of the crew has successfully left their bunk." },
      { speaker: "Mike", text: "Dude. How far did they get?" },
      { speaker: "Roger", text: "As far as the floor." },
      { speaker: "Captain Otto", text: "Log the distance." },
    ],
    doneMore: [
      [
        { speaker: "Roger", text: "Crew member upright." },
        { speaker: "Mike", text: "Both feet?" },
        { speaker: "Roger", text: "One and a half. The other half is still thinking about it." },
        { speaker: "Captain Otto", text: "Good enough for the log." },
      ],
      [
        { speaker: "Mike", text: "Dude. You’re up." },
        { speaker: "Bob", text: "Is it morning?" },
        { speaker: "Roger", text: "It is morning in at least one direction." },
      ],
      [
        { speaker: "Captain Otto", text: "Every voyage starts with a bunk and a floor." },
        { speaker: "Mike", text: "And then?" },
        { speaker: "Captain Otto", text: "And then the floor’s behind you." },
      ],
    ],
    step: { speaker: "Roger", text: "Partial ascent logged. The bunk has been notified." },
    result: "The bunk light comes on. Under the bunk there is one slipper.",
    cues: [{ id: "bunkLight", text: "The bunk light is on.", animated: false }],
  },
  wash: {
    giver: "Bob the Green Cat",
    ask: [
      { speaker: "Roger", text: "I’ve located a second towel." },
      { speaker: "Mike", text: "Cool. Where?" },
      { speaker: "Roger", text: "Under the first one." },
      { speaker: "Bob", text: "(is asleep on the first one)" },
    ],
    done: [
      { speaker: "Bob", text: "(stands, stretches for slightly too long, and settles on the other towel)" },
      { speaker: "Bob", text: "This one’s warmer anyway." },
      { speaker: "Mike", text: "That’s because it was under you." },
      { speaker: "Captain Otto", text: "Paw prints on the chart. Leave them. They’re navigational." },
    ],
    doneMore: [
      [
        { speaker: "Bob", text: "(was already on the second towel today, and moves back to the first)" },
        { speaker: "Mike", text: "She’s got a system." },
        { speaker: "Roger", text: "Towel rotation logged." },
      ],
      [
        { speaker: "Roger", text: "Water: used. Cat: displaced by one towel." },
        { speaker: "Bob", text: "I was comfortable." },
        { speaker: "Mike", text: "You’re always comfortable." },
        { speaker: "Bob", text: "Yes." },
      ],
      [
        { speaker: "Bob", text: "Why do you need a towel? You could just lick yourself." },
        { speaker: "Mike", text: "Dude." },
        { speaker: "Bob", text: "It’s a question." },
      ],
    ],
    step: { speaker: "Bob", text: "(opens one eye, approves, closes it)" },
    result: "Bob moves to the second towel. There is a trail of damp paw prints.",
    cues: [
      { id: "bobSecondTowel", text: "Bob is curled up on the second towel.", animated: true },
      { id: "dampPawPrints", text: "Damp paw prints cross the floor to the star chart.", animated: false },
    ],
  },
  galley: {
    giver: "Robert the Wizard",
    ask: [
      { speaker: "Robert", text: "The galley hatch is jammed. I could reverse time to before it jammed." },
      { speaker: "Mike", text: "Or a sponge." },
      { speaker: "Robert", text: "A sponge is just a very slow spell. One cup, one surface or the whole galley. Your choice." },
    ],
    done: [
      { speaker: "Robert", text: "Behold! The hatch opens!" },
      { speaker: "Mike", text: "Dude. Those are yesterday’s dishes." },
      { speaker: "Robert", text: "Ah. I may have reversed time slightly." },
      { speaker: "Roger", text: "Yesterday’s washing-up has returned to yesterday. The hatch remains open in today." },
    ],
    doneMore: [
      [
        { speaker: "Robert", text: "I’ve enchanted the sponge to remember this." },
        { speaker: "Mike", text: "Will it?" },
        { speaker: "Robert", text: "It’s a sponge, Mike. It absorbs." },
      ],
      [
        { speaker: "Mike", text: "I’ve got a kitchen to do." },
        { speaker: "Bob", text: "You’ve got a cup." },
        { speaker: "Mike", text: "Yeah. I thought I’d start with the kitchen and work my way down." },
      ],
      [
        { speaker: "Robert", text: "A spell for clean counters: wipe, then say nothing at all." },
        { speaker: "Roger", text: "That is a cloth." },
        { speaker: "Robert", text: "Most of the best spells are." },
      ],
    ],
    step: { speaker: "Robert", text: "One small spell, cast. The others are waiting in the sink." },
    result: "The galley hatch unjams. Yesterday’s washing-up flickers back for a moment, then vanishes.",
    cues: [{ id: "galleyHatchOpen", text: "The galley hatch is open.", animated: true }],
  },
  work: {
    giver: "Lord Edworthy",
    ask: [
      { speaker: "Lord Edworthy", text: "I have drafted a list of the things I intend to do as soon as I have finished drafting the list." },
      { speaker: "Mike", text: "How’s it going?" },
      { speaker: "Lord Edworthy", text: "Splendidly. It’s on its fourth page. Do choose the first actual job." },
    ],
    done: [
      { speaker: "Lord Edworthy", text: "Item one: begin. Good heavens, you’ve done it. The list has rolled itself up in astonishment." },
      { speaker: "Bob", text: "There’s a slipper on your desk." },
      { speaker: "Lord Edworthy", text: "I did wonder what I’d been resting my flask on." },
    ],
    doneMore: [
      [
        { speaker: "Lord Edworthy", text: "You’ve begun. I have begun a second list about it." },
        { speaker: "Roger", text: "His lists now have lists." },
      ],
      [
        { speaker: "Lord Edworthy", text: "Splendid. I shall note it in the minutes." },
        { speaker: "Mike", text: "There are minutes?" },
        { speaker: "Lord Edworthy", text: "There will be, once I’ve written a list of what goes in them." },
      ],
      [
        { speaker: "Lord Edworthy", text: "One must never underestimate the dignity of opening the correct file." },
        { speaker: "Bob", text: "You haven’t opened yours." },
        { speaker: "Lord Edworthy", text: "I am building up to it, Bob." },
      ],
    ],
    step: { speaker: "Lord Edworthy", text: "One item crossed off. I shall add it back so we may cross it off again later." },
    result: "Edworthy’s endless list rolls up. The other slipper was on the desk all along.",
    cues: [{ id: "listRolledUp", text: "Edworthy’s list is rolled up.", animated: true }],
  },
  greeting: {
    giver: "Dan",
    ask: [
      { speaker: "Dan", text: "I brought you a flower. Whose morning might it improve?" },
      { speaker: "Dan", text: "A greeting you already sent counts. So does thinking of someone kindly." },
    ],
    done: [
      { speaker: "Dan", text: "It went somewhere. Look." },
      { speaker: "Roger", text: "A flower has appeared in a slipper. I have no further information." },
    ],
    doneMore: [
      [
        { speaker: "Dan", text: "It landed. Somewhere a kettle is boiling for someone." },
        { speaker: "Bob", text: "Is that a metaphor?" },
        { speaker: "Dan", text: "It’s a kettle." },
      ],
      [
        { speaker: "Dan", text: "Quiet ones count. Flowers don’t need to be heard." },
        { speaker: "Storyella", text: "oooooooooo" },
      ],
      [
        { speaker: "Dan", text: "What did you see on the way to the kettle?" },
        { speaker: "Mike", text: "A kettle." },
        { speaker: "Dan", text: "Then that’s today’s poem." },
      ],
    ],
    step: { speaker: "Dan", text: "One petal. The rest of the flower is patient." },
    result: "A flower appears in the slipper.",
    cues: [],
  },
}

/** Story lines that play once, the first time something is discovered. */
export const DISCOVERIES = {
  firstSlipper: [
    { speaker: "Bob", text: "There’s a slipper under the bunk." },
    { speaker: "Mike", text: "Just the one?" },
    { speaker: "Bob", text: "Slippers usually come in twos, Mike." },
    { speaker: "Roger", text: "Adding the other slipper to the search. It’s below the wallet on the list." },
  ],
  secondSlipper: [
    { speaker: "Mike", text: "Dude. That’s the other slipper." },
    { speaker: "Roger", text: "Both slippers located. The wallet remains at large." },
  ],
  flower: [
    { speaker: "Dan", text: "A slipper and a flower. Now it’s a third thing neither of them expected." },
    { speaker: "Bob", text: "It’s a vase." },
  ],
} satisfies Record<string, Line[]>

/** Lines for a player's own goals, used in turn. */
export const OWN_GOAL_LINES: Line[][] = [
  [{ speaker: "Roger", text: "Logged. I have filed it under Things That Happened." }],
  [
    { speaker: "Captain Otto", text: "Write it in the log." },
    { speaker: "Roger", text: "In ink?" },
    { speaker: "Captain Otto", text: "In ink." },
  ],
  [
    { speaker: "Mike", text: "Nice. What was it?" },
    { speaker: "Roger", text: "That’s private, Mike." },
    { speaker: "Mike", text: "Cool." },
  ],
  [{ speaker: "Bob", text: "(watches you do it, then looks at the star, then back at you)" }],
]

/** Said after a goal the player ranked "Hard for me now". Used in turn. */
export const HARD_LINES: Line[][] = [
  [{ speaker: "Captain Otto", text: "You marked that one hard. The log says so, next to the word “done”." }],
  [
    { speaker: "Roger", text: "Three stars of difficulty. I have used the heavier pen." },
    { speaker: "Mike", text: "He’s been saving that pen, dude." },
  ],
  [{ speaker: "Dan", text: "Some flowers open in a second. Some push through a road first. That was a road one." }],
  [{ speaker: "Lord Edworthy", text: "A difficult item, dealt with. I shall hold the next one off for a minute. Sit down." }],
]

/** A default goal's quest, or a Voyage 2 catalogue quest the player accepted. */
const questFor = (id: GoalId): CrewQuest | undefined => {
  const own = (CREW as Record<string, CrewQuest>)[id]
  if (own) return own
  const q = catalogueQuest(id)
  return q && { giver: q.giver, ask: q.ask, done: q.done, doneMore: q.doneMore, step: q.step, result: q.result, cues: [] }
}

/** Who gives a goal. Player-added goals fall back to the Captain. */
export const giverFor = (id: GoalId): string => questFor(id)?.giver ?? "Captain Otto"

const speak = (lines: Line[], prefs: CrewPrefs): Line[] => (prefs.dialogue ? lines : [])

/** What the crew says before the tick. Empty when dialogue is off. */
export function askLines(id: GoalId, prefs: CrewPrefs = DEFAULT_PREFS): Line[] {
  const q = questFor(id)
  if (q) return speak(q.ask, prefs)
  return speak([{ speaker: "Captain Otto", text: "Your own heading. The ship will follow it." }], prefs)
}

/**
 * What the crew says when a goal completes. `times` is how many times the
 * goal has now been completed (1 for the first time), so later days rotate
 * through fresh lines. Empty when dialogue is off.
 */
export function doneLines(id: GoalId, prefs: CrewPrefs = DEFAULT_PREFS, times = 1): Line[] {
  const q = questFor(id)
  if (!q) return speak(OWN_GOAL_LINES[(Math.max(1, times) - 1) % OWN_GOAL_LINES.length], prefs)
  if (times <= 1) return speak(q.done, prefs)
  return speak(q.doneMore[(times - 2) % q.doneMore.length], prefs)
}

/** What a step of a split goal earns. Empty when dialogue is off. */
export function stepLines(id: GoalId, prefs: CrewPrefs = DEFAULT_PREFS): Line[] {
  return speak([questFor(id)?.step ?? { speaker: "Roger", text: "Step logged. The rest can wait or come now." }], prefs)
}

/** Plain description of what changed aboard. Always available, whatever the preferences. */
export const resultFor = (id: GoalId): string => questFor(id)?.result ?? "Logged. A Green Star lands on the chart."

/** Labels for the five choices every task offers. */
export const ROUTE_CHOICES: ReadonlyArray<{ action: Route | "later" | "done"; label: string }> = [
  { action: "smaller", label: "Make it smaller" },
  { action: "alt", label: "Another route" },
  { action: "stretch", label: "Give me a stretch" },
  { action: "later", label: "Later" },
  { action: "done", label: "Done" },
]

/** The smaller, alternative and stretch wording for a default goal, if it has one. */
export function routeOptions(id: GoalId): Record<Route, string> | null {
  const d = DEFAULT_GOALS.find((g) => g.id === id) ?? catalogueQuest(id)
  return d ? { smaller: d.smaller, alt: d.alt, stretch: d.stretch } : null
}

/** A printable morning list: one line per goal in the player's order, steps indented. */
export function printableList(v: Voyage): string[] {
  const out = [v.mainGoal]
  for (const g of v.goals) {
    const tick = isComplete(v, g.id) ? "[x]" : "[ ]"
    out.push(`${tick} ${labelFor(g)} · ${giverFor(g.id)}`)
    for (const s of g.steps ?? []) {
      const done = isComplete(v, g.id) || isStepDone(v, g, s)
      out.push(`    ${done ? "[x]" : "[ ]"} ${s}`)
    }
  }
  return out
}

/** Otto's line when a Silver Star joins the chart. */
export const MILESTONE_LINES: Line[] = [
  { speaker: "Captain Otto", text: "Another full run of goals in the log. A Silver Star for the chart." },
]

/** The first practice reward, with Botty doing the accounts. */
export const FIRST_REWARD_LINES: Line[] = [
  { speaker: "Botty", text: "GREETINGS, CREW. I HAVE ISSUED ONE PRACTICE REWARD. IT IS WORTH PRECISELY NOTHING. I HAVE CHECKED TWICE." },
  { speaker: "Lord Edworthy", text: "At last. A financial instrument I understand." },
]

/** Later milestones, so Botty's accounts stay consistent but not identical. */
export const LATER_REWARD_LINES: Line[][] = [
  [
    { speaker: "Botty", text: "PRACTICE REWARD ISSUED. VALUE UNCHANGED. STILL NOTHING." },
    { speaker: "Mike", text: "Consistent, though." },
  ],
  [
    { speaker: "Botty", text: "I HAVE ADDED ANOTHER PRACTICE TOKEN TO THE PILE. THE PILE NOW WEIGHS NOTHING, TWICE." },
    { speaker: "Bob", text: "Can I sit on it?" },
  ],
]

export const COURSE_OFFER: Line[] = [
  { speaker: "Captain Otto", text: "Two ways on from here. Follow the paw prints to the tavern, or ask Dan to plant the flower. Neither costs a thing." },
]

export interface CourseOption {
  course: Course
  label: string
  detail: string
  chosen: Line[]
  result: string
  cue: CueDef
}

export const COURSES: Readonly<Record<Course, CourseOption>> = {
  tavern: {
    course: "tavern",
    label: "Follow the paw prints",
    detail: "to The Green Cat & Red Dragon",
    chosen: [
      { speaker: "Captain Otto", text: "Paw prints it is. Helm, follow the cat." },
      { speaker: "Bob", text: "I’m right here." },
      { speaker: "Captain Otto", text: "Then lead." },
      { speaker: "Mike", text: "If the wallet’s anywhere, it’s under a floorboard. It’s always under a floorboard." },
    ],
    result: "A trail of green paw prints now leads out of your cabin towards the tavern.",
    cue: { id: "pawTrailToTavern", text: "Green paw prints lead out of the cabin towards the tavern.", animated: false },
  },
  flower: {
    course: "flower",
    label: "Ask Dan to plant the flower",
    detail: "in the porthole",
    chosen: [
      { speaker: "Captain Otto", text: "Dan, plant it. Gently." },
      { speaker: "Dan", text: "There. Now the stars have something to look at." },
      { speaker: "Roger", text: "The porthole is now forty per cent flower. Visibility unaffected. Mostly." },
    ],
    result: "The porthole bursts into flower.",
    cue: { id: "floweringPorthole", text: "Flowers ring the porthole.", animated: true },
  },
}

/** Shown once the course is set. The mystery carries on into the next voyage. */
export const COURSE_EPILOGUE = "This sets the heading for Voyage 2, which begins next morning. The wallet is still missing."

/** Lines for choosing a course. Empty when dialogue is off. */
export function courseLines(course: Course, prefs: CrewPrefs = DEFAULT_PREFS): Line[] {
  return speak(COURSES[course].chosen, prefs)
}

/** The course choice is open: a milestone is reached and no course is set yet. */
export const courseOffered = (v: Voyage): boolean => v.course === null && progress(v).milestones >= 1

export { PRACTICE_REWARD_LABEL }

const toCue = (d: CueDef, prefs: CrewPrefs): Cue => ({ id: d.id, text: d.text, animate: prefs.motion && d.animated })

/** True once the goal has ever been completed, on any day. */
export const everDone = (v: Voyage, goal: GoalId): boolean => v.completed.some((c) => c.goal === goal)

/**
 * The slipper story. Discoveries are permanent: once a slipper is found it
 * stays found on every later day, whatever order the player chose.
 */
export function slippers(v: Voyage): { found: 0 | 1 | 2; flower: boolean } {
  const first = everDone(v, "bed")
  const second = everDone(v, "work")
  const found = ((first ? 1 : 0) + (second ? 1 : 0)) as 0 | 1 | 2
  return { found, flower: everDone(v, "greeting") && found > 0 }
}

/**
 * Everything the cabin should show right now, in a stable order. Today's
 * routine cues (bunk light, towels, hatch, list) start fresh each morning with
 * no mess or penalty for yesterday. Story discoveries (slippers, the flower),
 * Silver Stars and the chosen course persist.
 */
export function sceneCues(v: Voyage, prefs: CrewPrefs = DEFAULT_PREFS): Cue[] {
  const cues: Cue[] = []
  const story = slippers(v)
  if (isComplete(v, "bed")) cues.push(...CREW.bed.cues.map((d) => toCue(d, prefs)))
  if (everDone(v, "bed")) cues.push(toCue({ id: "slipperUnderBunk", text: "One slipper lies under the bunk.", animated: true }, prefs))
  for (const id of ["wash", "galley", "work"] as const) {
    if (isComplete(v, id)) cues.push(...CREW[id].cues.map((d) => toCue(d, prefs)))
  }
  if (everDone(v, "work")) cues.push(toCue({ id: "slipperOnDesk", text: "The other slipper sits on the desk.", animated: false }, prefs))
  if (story.flower) cues.push(toCue({ id: "flowerInSlipper", text: "A flower grows in a slipper.", animated: true }, prefs))
  if (progress(v).milestones > 0) cues.push(toCue({ id: "silverStar", text: "A Silver Star shines on the cabin chart.", animated: true }, prefs))
  if (v.course) cues.push(toCue(COURSES[v.course].cue, prefs))
  return cues
}
