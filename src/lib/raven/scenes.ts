/**
 * The Raven · what the crew says and shows in response to the player.
 *
 * Pure functions over two voyages (before and after an action) or over one
 * voyage and a thing the player looked at. The ship log and the 3D cabin both
 * call these, so a tick in either place produces the same scene.
 */
import { asset } from "./asset"
import { TREASURES } from "./treasures"
import {
  COURSES,
  COURSE_EPILOGUE,
  COURSE_OFFER,
  DISCOVERIES,
  FIRST_REWARD_LINES,
  HARD_LINES,
  LATER_REWARD_LINES,
  MILESTONE_LINES,
  everDone,
  doneLines,
  resultFor,
  slippers,
  stepLines,
  type CrewPrefs,
  type Line,
  DEFAULT_PREFS,
} from "./crew"
import { progress } from "./rewards"
import { PACE, PACE_RISE_LINES, paceLine, paceOn, paceRoseSinceLastJob } from "./pace"
import { CHAPTERS, finaleLines, openingLines, progressText } from "./chapters"
import { catalogueQuest } from "./questCatalogue"
import { CHEST, LAST_PAGE } from "./rooms"
import { FORMING_LINES, constellations, huntHint, namedLine } from "./constellations"
import { COMPANY_DONE, COMPANY_GOAL, COMPANY_LABEL } from "./company"
import { crewmateName } from "./lights"
import { CHEST_ART } from "./chestArt"
import { chapterOpen, cluesFound, CLUES_TO_FINALE, labelFor, type Course, type GoalId, type LocalDay, type StarColour, type Voyage } from "./voyage"

export interface Scene {
  /** Short heading, e.g. "Get out of bed · logged". */
  title: string
  /** Dialogue in order. Empty when dialogue is off. */
  lines: Line[]
  /** Plain description of what changed aboard. Always present. */
  result: string
  /** Stars that landed with this action, in order. */
  stars: StarColour[]
  /** True when this action reached a Silver milestone and its practice reward. */
  reward: boolean
  /** An illustrated panel from the art pack for big moments. */
  art?: SceneArt
}

export interface SceneArt {
  /** Still image. Also the video poster, and what shows when motion is off. */
  src: string
  alt: string
  /** Optional silent looping clip, H.264 MP4, 640×360. Plays only when motion is allowed. */
  video?: string
}

export const SCENE_ART = {
  boarding: { src: asset("/raven/scenes/boarding-ramp.webp"), alt: "The Raven landed at night, her boarding ramp down, with Mike, Bob the Green Cat and Captain Otto beneath the hooked prow." },
  milestone: { src: asset("/raven/scenes/bridge-crew.webp"), alt: "Mike, Bob the Green Cat and Captain Otto at the controls of The Raven under amber stars." },
  tavern: { src: asset("/raven/scenes/tavern-hearth.webp"), alt: "Inside The Green Cat & Red Dragon: timber tables, a stone hearth with a roaring fire and a dragon skull above it." },
  flower: { src: asset("/raven/scenes/flower-song.webp"), alt: "Dan, the masked bee shaman with monarch wings, dancing in a field of roses under a flowering tree." },
  token: { src: asset("/raven/ship/mtcg.webp"), video: asset("/raven/ship/mtcg.mp4"), alt: "The Raven sailing through space with a glowing MTCG token emblem on her hull." },
  morning: { src: asset("/raven/ship/vortex-flight.webp"), video: asset("/raven/ship/vortex-flight.mp4"), alt: "The Raven flying out of a swirling golden and violet vortex among drifting rocks." },
  homecoming: { src: asset("/raven/ship/cruise.webp"), video: asset("/raven/ship/cruise.mp4"), alt: "The Raven cruising quietly through a field of stars, her windows lit amber." },
} satisfies Record<string, SceneArt>

/** Voyage 2: the scene when a chapter opens, the morning after the course is chosen. */
export function chapterOpeningScene(course: Course, prefs: CrewPrefs = DEFAULT_PREFS): Scene {
  const c = CHAPTERS[course]
  return { title: c.title, lines: openingLines(course, prefs), result: c.openingResult, stars: [], reward: false, art: SCENE_ART[course] }
}

const speak = (lines: Line[], prefs: CrewPrefs) => (prefs.dialogue ? lines : [])

const timesDone = (v: Voyage, goal: GoalId) => v.completed.filter((c) => c.goal === goal).length

/**
 * The scene for whatever changed between `before` and `after`: a finished
 * goal or step, a milestone, a course. Null when nothing visible changed
 * (a reorder, an edit, a new rank, a double tap).
 *
 * `standalone` is for the self-care app: the same stars and stories, with
 * treasures instead of practice tokens and no mention of Swarm Space.
 */
export function responseFor(before: Voyage, after: Voyage, prefs: CrewPrefs = DEFAULT_PREFS, standalone = false): Scene | null {
  if (before === after) return null
  const newStars = after.stars.filter((s) => !before.stars.some((b) => b.source === s.source))
  const newDone = after.completed.filter((c) => !before.completed.some((b) => b.occurrence === c.occurrence))
  const lines: Line[] = []
  const results: string[] = []
  let title = ""

  if (newDone.length) {
    const c = newDone[0]
    const goal = after.goals.find((g) => g.id === c.goal)
    const company = c.goal === COMPANY_GOAL
    title = `${company ? COMPANY_LABEL : goal ? labelFor(goal) : String(c.goal)} · logged`
    if (company) lines.push(...speak([...COMPANY_DONE[(timesDone(after, c.goal) - 1) % COMPANY_DONE.length]], prefs))
    else lines.push(...doneLines(c.goal, prefs, timesDone(after, c.goal)))
    results.push(company ? "Today’s Company star lands on the chart. It’s yours whatever the answer." : resultFor(c.goal))
    if (c.rank === 3) {
      const hard = after.completed.filter((x) => x.rank === 3).length
      lines.push(...speak(HARD_LINES[(hard - 1) % HARD_LINES.length], prefs))
    }
    const pace = paceOn(after)
    const nudge = c.goal === COMPANY_GOAL ? null : paceLine(pace.tier, after.completed.length - 1)
    if (nudge) lines.push(...speak([nudge], prefs))
    if (!after.stars.some((s) => s.occurrence === c.occurrence)) {
      results.push(`Logged and counted towards your next Silver Star. At the ${PACE[pace.tier].name.toLowerCase()} pace, the smaller version earns no Green Star; the usual version or a stretch does.`)
    }
    const was = slippers(before)
    const now = slippers(after)
    if (c.goal === "bed" && !everDone(before, "bed")) lines.push(...speak(DISCOVERIES.firstSlipper, prefs))
    if (c.goal === "work" && !everDone(before, "work")) {
      lines.push(...speak(DISCOVERIES.secondSlipper, prefs))
      if (now.found === 2 && was.found < 2) results.push("Both slippers have been found.")
    }
    if (now.flower && !was.flower) {
      lines.push(...speak(DISCOVERIES.flower, prefs))
      if (c.goal !== "greeting") results.push("Dan’s flower has found its slipper.")
    }
  } else if (after.steps.length > before.steps.length) {
    const key = after.steps.find((k) => !before.steps.includes(k))!
    const goalId = key.slice(11).split(":")[0] // "YYYY-MM-DD:goal:step"
    title = `${key.slice(12 + goalId.length)} · one step`
    lines.push(...stepLines(goalId, prefs))
    results.push(
      newStars.length
        ? "One small job done. A Green Star lands on the chart."
        : "One small job done and logged. At this pace, the Green Star lands when every step is finished.",
    )
  }

  const reached = progress(after).milestones > progress(before).milestones
  if (reached) {
    const n = progress(after).milestones
    lines.push(...speak(MILESTONE_LINES, prefs))
    const treasure = standalone ? TREASURES[n - 1] : undefined
    if (treasure) lines.push(...speak([treasure.found], prefs))
    if (!standalone) lines.push(...speak(n === 1 ? FIRST_REWARD_LINES : LATER_REWARD_LINES[(n - 2) % LATER_REWARD_LINES.length], prefs))
    results.push(standalone ? `A Silver Star joins the chart.${treasure ? ` With it comes a treasure for your shelf: ${treasure.name.charAt(0).toLowerCase()}${treasure.name.slice(1)}.` : ""}` : "A Silver Star joins the chart. Practice reward · 1 demo token · no value.")
    if (after.course === null) lines.push(...speak(COURSE_OFFER, prefs))
  }

  // ── The player's own sky ──
  const sky = constellations(after)
  const formed = sky.slice(before.sky?.length ?? 0)
  if (formed.length) {
    const c = formed[formed.length - 1]
    const silvers = c.stars.filter((s) => s.colour === "silver").length
    lines.push(...speak([...FORMING_LINES[(c.number - 1) % FORMING_LINES.length]], prefs))
    results.push(`Your last ${silvers} Silver Stars have joined into a constellation of your own. It hangs in the control room window, and the cabin door starts a fresh chart. Every star is still yours, under “Your sky”.`)
  }
  const named = sky.find((c) => c.name && before.sky?.some((b) => b.until === c.until && !b.name))
  if (named) {
    title = named.title
    lines.push(...speak([namedLine(named.title), ...named.told.story, ...(standalone ? [] : [huntHint(named).line])], prefs))
    results.push(`${named.title} is in your sky.${standalone ? "" : ` Its hint for the star hunt in Swarm Space: look for ${huntHint(named).figure}.`}`)
  }
  const lit = after.sky?.find((e) => e.light && before.sky?.some((b) => b.until === e.until && !b.light))
  if (lit?.light) {
    title = "A light, passed on"
    lines.push(...speak([{ speaker: "Roger", text: "One lantern has left the ship. I have not asked where it is going. I would like that noted." }], prefs))
    results.push(`A small lantern is on its way to ${crewmateName(lit.light.to)}’s cabin with your line on it. That’s all it says.`)
  }
  const hung = after.lanterns?.find((l) => !before.lanterns?.some((b) => b.id === l.id))
  if (hung) {
    title = `A light from ${hung.from}`
    results.push(`There’s a small lantern in your cabin. The line on it reads: “${hung.line}” No reply is needed.`)
  }

  const friendly = after.company?.stars.find((s) => !before.company?.stars.some((b) => b.id === s.id))
  if (friendly) {
    title = `A star from ${friendly.name}`
    results.push(friendly.line ? `${friendly.name} sent you a star. “${friendly.line}” No reply is needed.` : `${friendly.name} sent you a star. No reply is needed.`)
  }

  if (after.course && !before.course) {
    const option = COURSES[after.course]
    title = option.label
    lines.push(...speak(option.chosen, prefs))
    results.push(option.result, COURSE_EPILOGUE)
  }

  // ── Voyage 2 ──
  const newChapters = (["tavern", "flower"] as const).filter((c) => chapterOpen(after, c) && !chapterOpen(before, c))
  const newQuests = after.goals.filter((g) => catalogueQuest(g.id) && !before.goals.some((b) => b.id === g.id))
  let chapterArt: SceneArt | undefined
  if (newChapters.length) {
    const c = newChapters[0]
    const opening = chapterOpeningScene(c, prefs)
    title = opening.title
    if (after.laterCourse === c && !before.laterCourse && before.course) lines.push(...speak(CHAPTERS[before.course].other.lines, prefs))
    lines.push(...opening.lines)
    results.push(opening.result)
    chapterArt = opening.art
  } else if (newQuests.length && !newDone.length) {
    const q = catalogueQuest(newQuests[0].id)!
    title = `${q.label} · on your list`
    lines.push(...speak(q.accept, prefs))
    results.push(`Added to the end of today’s list. ${q.giver} will be glad of it whenever you get to it.`)
  }
  for (const c of ["tavern", "flower"] as const) {
    const was = cluesFound(before, c).length
    const now = cluesFound(after, c).length
    if (now <= was) continue
    results.push(progressText(CHAPTERS[c], now))
    if (now >= CLUES_TO_FINALE && was < CLUES_TO_FINALE) {
      title = c === "tavern" ? "The floorboard" : "The porthole garden"
      lines.push(...finaleLines(c, prefs))
      results.push(CHAPTERS[c].finaleResult)
      chapterArt = SCENE_ART[c]
    }
  }

  // ── Ship rooms: Botty's chest in the control room ──
  if (after.chestOpen && !before.chestOpen) {
    title = "Botty’s chest"
    lines.push(...speak(CHEST.opening, prefs))
    results.push(CHEST.openingResult)
    chapterArt = CHEST_ART.open
  }

  if (after.lastPage && !before.lastPage) {
    title = LAST_PAGE.title
    lines.push(...speak(LAST_PAGE.lines, prefs))
    results.push(LAST_PAGE.result)
    chapterArt = SCENE_ART.milestone
  }

  if (!title && !results.length) return null
  // The first practice token gets the MTCG flight; later Silver Stars keep the bridge crew.
  const firstToken = !standalone && reached && progress(after).milestones === 1
  const art = chapterArt ?? (after.course && !before.course ? SCENE_ART[after.course] : undefined) ?? (firstToken ? SCENE_ART.token : reached ? SCENE_ART.milestone : undefined)
  return {
    title: title || "Ship’s log",
    lines,
    result: results.join(" "),
    stars: newStars.map((s) => s.colour),
    reward: reached,
    ...(art ? { art } : {}),
  }
}

/** The first thing a new crew member sees: no questionnaire, just the cabin. */
export function openingScene(prefs: CrewPrefs = DEFAULT_PREFS): Scene {
  return {
    title: "Your cabin aboard The Raven",
    lines: speak(
      [
        { speaker: "Roger", text: "Good morning. You are in your bunk. I have checked." },
        { speaker: "Mike", text: "Dude. No rush. Whenever you’re ready." },
      ],
      prefs,
    ),
    result: "The ship is in orbit. Bob the Green Cat is asleep on the only clean towel. The bunk is very comfortable.",
    stars: [],
    reward: false,
    art: SCENE_ART.boarding,
  }
}

const daysBetween = (a: LocalDay, b: LocalDay) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000)

/**
 * What Roger says when a player comes back. Nothing is ever overdue, and a
 * long absence earns a welcome, never a summary of what was missed.
 * Null on a first visit.
 */
export function welcomeScene(v: Voyage, today: LocalDay, prefs: CrewPrefs = DEFAULT_PREFS): Scene | null {
  if (!v.completed.length) return null
  // Day 2: the first visit after Voyage 2 opens begins with its chapter, until a quest is taken on.
  const day = today > v.day ? today : v.day
  for (const c of [v.course, v.laterCourse]) {
    if (c && chapterOpen(v, c, day) && !v.goals.some((g) => catalogueQuest(g.id)?.chapter === c) && !cluesFound(v, c).length) {
      return chapterOpeningScene(c, prefs)
    }
  }
  const last = v.completed.reduce((d, c) => (c.day > d ? c.day : d), v.completed[0].day)
  const away = Math.max(0, daysBetween(last, today))
  const stars = v.stars.length
  const result = `Your ${stars} ${stars === 1 ? "star is" : "stars are"} still ${v.sky?.length ? "here" : "on the chart"}.`
  const rose = paceRoseSinceLastJob(v, today)
  if (rose && rose > 1) {
    const rules = PACE[rose]
    return {
      title: `New pace: ${rules.name}`,
      lines: speak([...PACE_RISE_LINES[rose as Exclude<typeof rose, 1>]], prefs),
      result: `${result} The crew have raised the pace because your log shows a steady rise. ${rules.summary} If things get harder, the pace eases by itself.`,
      stars: [],
      reward: false,
      art: SCENE_ART.milestone,
    }
  }
  if (away === 0) {
    return {
      title: "Back aboard",
      lines: speak([{ speaker: "Roger", text: "Welcome back aboard. Everything is where you left it, including Bob." }], prefs),
      result,
      stars: [],
      reward: false,
    }
  }
  if (away < 7) {
    return {
      title: "A new morning",
      lines: speak(
        [
          { speaker: "Roger", text: "Good morning. Nothing is overdue. I checked twice." },
          { speaker: "Mike", text: "He did. It was weird." },
        ],
        prefs,
      ),
      result: `${result} Today’s list is fresh.`,
      stars: [],
      reward: false,
      art: SCENE_ART.morning,
    }
  }
  return {
    title: "Welcome back",
    lines: speak(
      [
        { speaker: "Roger", text: `Welcome back. You were away ${away} days. The ship carried on, and your bunk is exactly where you left it.` },
        { speaker: "Captain Otto", text: "Good to have you aboard. Same as always." },
      ],
      prefs,
    ),
    result: `${result} Nothing was lost while you were away. Today’s list is fresh.`,
    stars: [],
    reward: false,
    art: SCENE_ART.homecoming,
  }
}
