/**
 * The Raven · boarding rules and cabin scenery (Voyage 1, task 4).
 *
 * Pure and framework-free, like voyage.ts. Boarding is a private, local view:
 * it never changes sailing state, room membership, the call or the player's
 * public body. Ports to swarm-space at src/lib/raven/boarding.ts.
 */
import { constellations } from "./constellations"
import { chartStars } from "./sky"
import { CLUES_TO_FINALE, cluesFound, hasBrassKey, isComplete, roomFinds, roomOpen, type Course, type Rank, type StarColour, type Voyage } from "./voyage"

/** What the Brain scene knows about the player when they ask to board. */
export interface BoardingContext {
  /** In the shared lobby/village, not inside a project room. */
  lobby: boolean
  /** Within range of the dock beacon. */
  atDock: boolean
  /** Sailing a village boat. Boarding never takes control from a boat. */
  onBoat: boolean
  /** Placing or moving a build. Boarding never interrupts an active build. */
  placing: boolean
  /** Typing in chat or any text field, so a key press is not a boarding request. */
  chatFocus?: boolean
}

export type BoardingBlock = "room" | "boat" | "placing" | "chat" | "range"

/** Plain-language reasons, in the order they are checked. */
export const BLOCK_REASONS: Record<BoardingBlock, string> = {
  room: "The Raven docks in the village. Leave this room to board.",
  boat: "Step off the boat first, then board The Raven.",
  placing: "Finish or cancel your build first, then board The Raven.",
  chat: "Finish typing first, then board The Raven.",
  range: "Walk up to the beacon on the dock to board The Raven.",
}

/** Why the player cannot board right now, or null when they can. */
export function boardingBlock(s: BoardingContext): BoardingBlock | null {
  if (!s.lobby) return "room"
  if (s.onBoat) return "boat"
  if (s.placing) return "placing"
  if (s.chatFocus) return "chat"
  if (!s.atDock) return "range"
  return null
}

export function canBoard(s: BoardingContext): boolean {
  return boardingBlock(s) === null
}

/** Message to show next to the dock, or null when boarding is available. */
export function boardingReason(s: BoardingContext): string | null {
  const b = boardingBlock(s)
  return b ? BLOCK_REASONS[b] : null
}

/** Local-space anchor of the dock, shared by the beacon art and the proximity check. */
export type Anchor = readonly [x: number, z: number]

/** Default boarding radius in world units around the dock anchor. */
export const DOCK_RADIUS = 2.5

/** Ground-plane distance check against the same anchor the art is drawn at. */
export function inRange(player: Anchor, anchor: Anchor, radius = DOCK_RADIUS): boolean {
  const dx = player[0] - anchor[0]
  const dz = player[1] - anchor[1]
  return dx * dx + dz * dz <= radius * radius
}

/** Local boarding session. Not shared with peers. */
export interface BoardingSession {
  aboard: boolean
  /** Times the player has boarded this session, for QA of repeated enter/exit. */
  boardings: number
  /** Reason from the last refused request, shown to the player. */
  refused: string | null
}

export type BoardingEvent =
  /** An explicit tap or key press on the dock. Nothing boards automatically. */
  | { type: "board"; context: BoardingContext }
  /** Leave button, Escape, unmount or an error in the cabin. */
  | { type: "leave" }

export const INITIAL_BOARDING: BoardingSession = { aboard: false, boardings: 0, refused: null }

/**
 * Reducer for boarding. Repeated board or leave events are no-ops and return
 * the same object, so double taps and duplicate handlers cannot stack.
 */
export function boardingReducer(s: BoardingSession, e: BoardingEvent): BoardingSession {
  switch (e.type) {
    case "board": {
      if (s.aboard) return s
      const refused = boardingReason(e.context)
      if (refused) return s.refused === refused ? s : { ...s, refused }
      return { aboard: true, boardings: s.boardings + 1, refused: null }
    }
    case "leave":
      return s.aboard ? { ...s, aboard: false, refused: null } : s
  }
}

/** What the porthole shows: the village far below while in orbit, or the chosen course. */
export type PortholeView = "orbit" | Course

/**
 * Cabin props derived only from the voyage. Today's routine (bunk light,
 * towels, hatch, Edworthy's list) starts fresh each morning with no mess left
 * over; story discoveries (slippers, flower) and the course persist.
 */
export interface CabinScene {
  /** bed today: the bunk light is on and the blanket is thrown back. */
  bunkLight: boolean
  /** wash today: Bob has moved to the second towel. */
  bobMoved: boolean
  /** wash today: damp paw prints cross the floor to the chart. */
  pawPrints: boolean
  /** galley today: the galley hatch is open. */
  galleyOpen: boolean
  /** work today: Edworthy's list is rolled up. Otherwise it unrolls across the floor. */
  listRolled: boolean
  /** bed, ever: the first slipper is under the bunk. */
  slipperUnderBunk: boolean
  /** work, ever: the other slipper is on the desk. */
  slipperOnDesk: boolean
  /** Where Dan's flower grows, once there is a slipper to grow in. */
  flower: "bunk" | "desk" | null
  /** Star colours on the chart being filled now, oldest first, at most CHART_SLOTS. A new constellation starts a fresh one. */
  chart: StarColour[]
  /** The star rank of each star on the chart, in the same order. Harder ones are drawn bigger. */
  chartRanks: (Rank | null)[]
  porthole: PortholeView
  /** Tavern course: green paw prints lead out of the cabin door. */
  pawTrail: boolean
  /** Voyage 2, flower chapter: one bloom per quest done, in the order they opened. */
  blooms: string[]
  /** Voyage 2, tavern chapter: clues pointing at the third board from the hearth. */
  tavernClues: number
  /** Voyage 2, tavern finale: the floorboard is up and the brass key found. */
  floorboardLifted: boolean
  /** Voyage 2: the control room and galley are open. */
  roomsOpen: boolean
  /** Control room: console lamps lit, one per job done there for the first time. */
  bridgeLamps: number
  /** Galley: the jobs done there for the first time, in order (stove, mug, list jar). */
  galleyFinds: string[]
  /** Control room: the brass key has opened Botty's chest. */
  chestOpen: boolean
  /** The player has the brass key (the tavern finale). */
  brassKey: boolean
  /** Control room window: the player's newest constellations, oldest first, at most SKY_SLOTS. */
  sky: { id: string; points: readonly (readonly [number, number])[]; lines: readonly (readonly number[])[] }[]
  /** A light someone sent is hanging in the cabin. */
  lantern: boolean
}

export const CHART_SLOTS = 15
export const SKY_SLOTS = 5

const ever = (v: Voyage, goal: string) => v.completed.some((c) => c.goal === goal)

export function cabinScene(v: Voyage): CabinScene {
  const today = (id: string) => isComplete(v, id)
  const bunk = ever(v, "bed")
  const desk = ever(v, "work")
  return {
    bunkLight: today("bed"),
    bobMoved: today("wash"),
    pawPrints: today("wash"),
    galleyOpen: today("galley"),
    listRolled: today("work"),
    slipperUnderBunk: bunk,
    slipperOnDesk: desk,
    flower: ever(v, "greeting") ? (bunk ? "bunk" : desk ? "desk" : null) : null,
    chart: chartStars(v).slice(-CHART_SLOTS).map((s) => s.colour),
    chartRanks: chartStars(v).slice(-CHART_SLOTS).map((s) => s.rank ?? null),
    porthole: v.course === "flower" || v.laterCourse === "flower" ? "flower" : v.course ?? "orbit",
    pawTrail: v.course === "tavern" || v.laterCourse === "tavern",
    blooms: cluesFound(v, "flower"),
    tavernClues: cluesFound(v, "tavern").length,
    floorboardLifted: cluesFound(v, "tavern").length >= CLUES_TO_FINALE,
    roomsOpen: roomOpen(v),
    bridgeLamps: roomFinds(v, "bridge").length,
    galleyFinds: roomFinds(v, "galley"),
    chestOpen: !!v.chestOpen,
    brassKey: hasBrassKey(v),
    sky: constellations(v).slice(-SKY_SLOTS).map((c) => ({ id: c.until, points: c.told.points, lines: c.told.lines })),
    lantern: !!v.lanterns?.length,
  }
}
