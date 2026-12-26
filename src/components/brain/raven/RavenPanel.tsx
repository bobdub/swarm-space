/**
 * The Raven · ship log.
 *
 * The accessible HTML panel for the whole voyage. It is drawn on its own (the
 * /raven log route, or when WebGL cannot start) and above the 3D cabin with
 * the same props, so both views stay in step and a tick in one is already
 * visible in the other.
 *
 * Rules: no canvas, no three.js, no peers, no network (the one exception is the
 * YouTube player, loaded only when someone presses play). Every game change goes
 * out through `onAction` as a `VoyageAction`; the parent owns the voyage. The
 * first goal is always the first control after the heading, so a tired player
 * can tick it in one action with no dialogue or animation in the way.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import {
  gentleOn,
  isComplete,
  isStepDone,
  labelFor,
  localDay,
  RANKS,
  rankLabel,
  type Completion,
  type Goal,
  type Rank,
  type GoalId,
  type RavenPanelProps,
  type Route,
  type Star,
  type Voyage,
} from "../../../lib/raven/voyage"
import {
  COURSES,
  COURSE_EPILOGUE,
  askLines,
  courseOffered,
  giverFor,
  sceneCues,
  slippers,
} from "../../../lib/raven/crew"
import { practiceRewards, progress, rewardFor, silverTarget } from "../../../lib/raven/rewards"
import { TREASURES, treasures } from "../../../lib/raven/treasures"
import { paceSuggestion } from "../../../lib/raven/pace"
import { PORTRAITS } from "../../../lib/raven/portraits"
import { SCENE_ART, openingScene, responseFor, welcomeScene, type Scene, type SceneArt } from "../../../lib/raven/scenes"
import { CREW_ROSTER, LOOK_TARGETS, lookAt, lookTargets, talkArt, talkLines, type CrewId, type LookTarget } from "../../../lib/raven/talk"
import { CHAPTERS, chapterStates, progressText, type ChapterState } from "../../../lib/raven/chapters"
import { LAST_PAGE, SHIP_ROOMS, keyHint, roomState, type ShipRoomState } from "../../../lib/raven/rooms"
import { colourName, editionFor, searchStarBook, sheets, starBook, starCount, type StarEntry } from "../../../lib/raven/starBook"
import { canTurnLastPage, hasBrassKey, roomOpen, type ShipRoom } from "../../../lib/raven/voyage"
import { CLUES_TO_FINALE, weekStart } from "../../../lib/raven/voyage"
import { chartStars } from "../../../lib/raven/sky"
import { unnamed } from "../../../lib/raven/constellations"
import { COMPANY_GOAL, COMPANY_LABEL } from "../../../lib/raven/company"
import type { CompanyControls } from "../../../lib/raven/useCompany"
import type { Crewmate } from "../../../lib/raven/lights"
import { friendLabel } from "../../../lib/raven/care"
import { nextTalk } from "../../../lib/raven/talkCount"
import { DWMW_CHANNEL, SCREENING_LINES, episodesPlayerUrl } from "../../../lib/raven/screenings"
import { usePrefs } from "../../../lib/raven/prefs"
import { CrewPortrait, usePrefersReducedMotion } from "./CrewPortrait"
import { Speaker } from "./CrewLine"
import { CompanyCard, CompanyNow, friendsShown } from "./CompanyPanel"
import { NameSky, SkyCard } from "./RavenSky"
import { RavenChat, startChats } from "./RavenChat"
import { BobCard, BobWelcome, Breathing, FriendNote, MoodCheckIn, Reflections } from "./RavenCare"
import { RemindersNow, SickBay } from "./RavenSickBay"
import { QuestOffers, Sigils, StarMark, Trails, WhereTo } from "./RavenTrails"
import "./RavenPanel.css"

/** Something the player looked at or a crew member they spoke to, e.g. from a click in the 3D cabin. */
export type Inspect = { kind: "look"; target: LookTarget } | { kind: "talk"; crew: CrewId }

export interface RavenLogProps extends RavenPanelProps {
  /**
   * "log" shows everything; "aboard" keeps the next task and crew scene up front and folds the rest.
   * "app" is the self-care app: four pages, no practice tokens and no mention of Swarm Space.
   */
  layout?: "log" | "aboard" | "app"
  /** Where the voyage is kept, shown plainly to the player. */
  storage?: "private" | "demo"
  /** Private "reset my voyage". Hidden when not provided. */
  onReset?: () => void | Promise<void>
  /** A look or talk request from outside the panel (the 3D cabin). `nonce` changes on every click. */
  inspect?: (Inspect & { nonce: number }) | null
  /** The people a light can go to: the player's own connections. Lights are hidden when not provided. */
  crewmates?: readonly Crewmate[]
  /** Company with people the player knows (useCompany.ts). Hidden when not provided. */
  company?: CompanyControls
  /** The player's local day, for the welcome-back line. Defaults to today. */
  today?: string
  /** Aboard with 3D: which room the view shows, and a way to walk between them. Hidden when not provided. */
  room?: Room
  onRoom?: (room: Room) => void
  /** The self-care app turned to another page. */
  onPage?: (page: Page) => void
}

/** The rooms the 3D view can show. The tavern opens with its chapter; the control room and galley with Voyage 2. */
export type Room = "cabin" | "tavern" | "bridge" | "galley"

/** The cabin screen opens the screening wall instead of a look-around scene. It is a look, not a new kind, so hosts already pass it on. */
const isScreen = (what: Inspect) => what.kind === "look" && what.target === "screen"
/** The tavern's screen plays over the whole window straight away. */
const isTavernScreen = (what: Inspect) => what.kind === "look" && what.target === "tavernScreen"

/** The self-care app's pages, in the order of the bar at the bottom. */
export type Page = "today" | "care" | "crew" | "stars" | "you"
const PAGES: ReadonlyArray<{ id: Page; label: string; icon: string }> = [
  { id: "today", label: "Today", icon: "☀" },
  { id: "care", label: "Care", icon: "♥" },
  { id: "crew", label: "Crew", icon: "☕" },
  { id: "stars", label: "Stars", icon: "★" },
  { id: "you", label: "You", icon: "⚙" },
]

const ROOM_HEADINGS: Record<Room, string> = { cabin: "Your cabin", tavern: "The tavern", bridge: "The control room", galley: "The galley" }

const SHIP_ROOM_IDS: readonly ShipRoom[] = ["bridge", "galley"]

const ROUTES: ReadonlyArray<{ route: Route; label: string }> = [
  { route: "smaller", label: "Make it smaller" },
  { route: "alt", label: "Another route" },
  { route: "stretch", label: "Give me a stretch" },
]

const STAR_NAME: Record<Star["colour"], string> = { green: "Green", silver: "Silver", gold: "Gold" }

/** Harder jobs get a bigger star. */
const rankClass = (rank: Rank | null | undefined) => (rank ? ` raven-star--rank${rank}` : "")

/** An international directory of helplines. Opened only when the player follows the link. */
const HELPLINES = "https://findahelpline.com"

/** How long after a goal is ticked further ticks are ignored, so a double tap earns one star. */
export const TAP_GUARD_MS = 600

/** Drops a second tick that lands on the goal that just moved under the finger. */
function useTapGuard(onAction: RavenPanelProps["onAction"]): RavenPanelProps["onAction"] {
  const last = useRef(-Infinity)
  const latest = useRef(onAction)
  latest.current = onAction
  return useCallback((action) => {
    if (action.type === "finish") {
      const now = performance.now()
      if (now - last.current < TAP_GUARD_MS) return
      last.current = now
    }
    latest.current(action)
  }, [])
}

export function RavenPanel({ voyage, onAction: rawAction, layout = "log", storage, onReset, inspect, today, room, onRoom, onPage, crewmates, company }: RavenLogProps) {
  const onAction = useTapGuard(rawAction)
  const [prefs] = usePrefs()
  const app = layout === "app"
  const [view, setView] = useState<"next" | "all">("next")
  const [fold, setFold] = useState<string | null>(null)
  const scene = useCrewScene(voyage, today ?? localDay(new Date()), inspect ?? null, app)

  // A new page starts at its top, without the last page's scene.
  const [page, setPage] = useState<Page>("today")
  // Half-written pages survive a look at another page.
  const [draft, setDraft] = useState("")
  // What was said to the crew: only ever here in memory, never in the save.
  const [chats, setChats] = useState(() => startChats())
  const pageTitle = useRef<HTMLHeadingElement>(null)
  const turnTo = (to: Page) => {
    if (to === page) return
    scene.clear()
    setWatch(0)
    setPage(to)
    onPage?.(to)
    window.scrollTo(0, 0)
    pageTitle.current?.closest("[data-raven-log]")?.scrollTo?.(0, 0)
    pageTitle.current?.focus({ preventScroll: true })
  }

  // The screen in the cabin was clicked: open the screening wall and bring it into view.
  const [watch, setWatch] = useState(0)
  const watchNonce = inspect && isScreen(inspect) ? inspect.nonce : 0
  useEffect(() => {
    if (!watchNonce) return
    if (app) turnTo("crew")
    setFold("screening")
    setWatch(watchNonce)
  }, [watchNonce]) // eslint-disable-line react-hooks/exhaustive-deps

  // The screen in the tavern was clicked: play over the whole window.
  const [cinema, setCinema] = useState(false)
  const cinemaNonce = inspect && isTavernScreen(inspect) ? inspect.nonce : 0
  useEffect(() => {
    if (!cinemaNonce) return
    setFold((f) => (f === "screening" ? null : f)) // never two players at once
    setCinema(true)
  }, [cinemaNonce])

  const open = voyage.goals.filter((g) => !isComplete(voyage, g.id))
  // Weekly goals never stand in the way of today: they wait below for a day that suits.
  const weekly = open.filter((g) => g.every === "week")
  const next = open.find((g) => g.every !== "week")

  const nextTask = (
    <section aria-labelledby="raven-next" className="raven-panel__card raven-panel__card--next">
      <h3 id="raven-next">{view === "next" ? "Next" : "Today’s list"}</h3>
      {view === "next" ? (
        next ? (
          <>
            <GoalControls key={next.id} voyage={voyage} goal={next} onAction={onAction} />
            <CrewAsk goal={next.id} motion={prefs.motion} />
          </>
        ) : (
          <>
            <p>That’s today logged. Nothing is owed tomorrow.</p>
            {weekly.length > 0 && (
              <>
                <h4>This week, if a day suits</h4>
                {weekly.map((g) => (
                  <GoalControls key={g.id} voyage={voyage} goal={g} onAction={onAction} />
                ))}
              </>
            )}
          </>
        )
      ) : (
        <>
          {open.length ? (
            <ol className="raven-panel__list" aria-label="Today’s tasks">
              {open.map((g, i) => (
                <li key={g.id} className="raven-panel__item">
                  <GoalControls voyage={voyage} goal={g} above={open[i - 1]} below={open[i + 1]} onAction={onAction} full />
                </li>
              ))}
            </ol>
          ) : (
            <p>That’s today logged. Nothing is owed tomorrow.</p>
          )}
          <AddGoal onAction={onAction} />
          {app && <Trails voyage={voyage} onAction={onAction} />}
        </>
      )}
      <div className="raven-panel__row raven-panel__row--views" role="group" aria-label="Show tasks">
        <button type="button" aria-pressed={view === "next"} onClick={() => setView("next")}>
          One task
        </button>
        <button type="button" aria-pressed={view === "all"} onClick={() => setView("all")}>
          Whole list
        </button>
      </div>
      {view === "all" && <DoneToday voyage={voyage} onAction={onAction} tokens={!app} />}
    </section>
  )

  const chapters = chapterStates(voyage)
  const tavernOpen = chapters.some((c) => c.open && c.chapter.course === "tavern")
  const roomsOpen = roomOpen(voyage)
  // In the self-care app the doors are open from the first visit. The jobs behind them still wait for Voyage 2.
  const doorsOpen = roomsOpen || (app && !!onRoom)
  const here: Room = room ?? "cabin"
  const ways: { to: Room; label: string }[] = [
    ...(here !== "cabin" ? [{ to: "cabin" as const, label: "Back to your cabin" }] : []),
    ...(doorsOpen ? SHIP_ROOM_IDS.filter((r) => r !== here).map((r) => ({ to: r, label: SHIP_ROOMS[r].walk })) : []),
    ...(tavernOpen && here !== "tavern" ? [{ to: "tavern" as const, label: "Follow the paw prints to the tavern" }] : []),
  ]
  const walk =
    onRoom && ways.length && (doorsOpen || tavernOpen) ? (
      <div className="raven-panel__row" role="group" aria-label="Walk">
        {ways.map((w) => (
          <button key={w.to} type="button" onClick={() => onRoom(w.to)}>
            {w.label}
          </button>
        ))}
      </div>
    ) : null

  // Walking into the control room or the galley: describe it and open its fold.
  const arrived = useRef(here)
  useEffect(() => {
    if (arrived.current === here) return
    arrived.current = here
    if (here === "bridge" || here === "galley") {
      setFold(`room-${here}`)
      scene.show({ kind: "look", target: here })
    }
  }, [here]) // eslint-disable-line react-hooks/exhaustive-deps

  const rooms = roomsOpen ? SHIP_ROOM_IDS.map((r) => roomState(voyage, r)) : []

  const waitingName = unnamed(voyage)
  const naming = waitingName && <NameSky key={waitingName.until} constellation={waitingName} onAction={onAction} />
  // Worth showing from the first Silver Star, or if somebody has sent a light.
  const sky = (progress(voyage).milestones > 0 || !!voyage.lanterns?.length) && <SkyCard voyage={voyage} onAction={onAction} crewmates={crewmates} standalone={app} />

  // From the first Silver Star, so nothing social meets a new player on their first morning.
  const friends = company && friendsShown(voyage) && <CompanyCard voyage={voyage} company={company} onAction={onAction} />

  const pages: Record<Page, ReactNode> = {
    today: (
      <>
        <WhereTo voyage={voyage} onAction={onAction} motion={prefs.motion} onCare={() => turnTo("care")} />
        <BobCard voyage={voyage} onAction={onAction} motion={prefs.motion} onCare={() => turnTo("care")} />
        {naming}
        {courseOffered(voyage) && <Milestone voyage={voyage} onAction={onAction} tokens={false} />}
        {app && <LookAround voyage={voyage} onPick={scene.show} />}
      </>
    ),
    care: (
      <>
        <MoodCheckIn voyage={voyage} onAction={onAction} motion={prefs.motion} />
        <Breathing onAction={onAction} motion={prefs.motion} />
        <Reflections voyage={voyage} onAction={onAction} motion={prefs.motion} draft={draft} onDraft={setDraft} />
        <SickBay voyage={voyage} onAction={onAction} motion={prefs.motion} />
      </>
    ),
    crew: (
      <>
        <RavenChat
          chats={chats}
          onChats={setChats}
          onTalk={(crew) => onAction({ type: "care", change: { do: "talk", crew } })}
          motion={prefs.motion}
          help={(open) => <RealHelp key={String(open)} open={open} />}
        />
        <MeetCrew
          voyage={voyage}
          onPick={(what) => {
            scene.show(what)
            if (what.kind === "talk") onAction({ type: "care", change: { do: "talk", crew: what.crew } })
          }}
        />
        <Screening reveal={watch} />
        {chapters.map((c) => (
          <ChapterCard key={c.chapter.course} state={c} voyage={voyage} onAction={onAction} />
        ))}
        {rooms.map((r) => (
          <RoomCard key={r.info.room} state={r} voyage={voyage} onAction={onAction} />
        ))}
        <Aboard voyage={voyage} />
      </>
    ),
    stars: (
      <>
        {naming}
        <Milestone voyage={voyage} onAction={onAction} tokens={false} />
        <TreasureShelf voyage={voyage} />
        <StarChart voyage={voyage} />
        <Sigils voyage={voyage} />
        {sky}
        {voyage.chestOpen && <StarBook voyage={voyage} />}
        <Pace voyage={voyage} onAction={onAction} />
      </>
    ),
    you: (
      <>
        <Settings storage={storage} voyage={voyage} onAction={onAction} ship />
        {onReset && (
          <Reset
            onReset={async () => {
              await onReset()
              setChats(startChats())
            }}
          />
        )}
      </>
    ),
  }

  const rest = (
    <>
      {naming}
      <Milestone voyage={voyage} onAction={onAction} />
      <Pace voyage={voyage} onAction={onAction} />
      {chapters.map((c) => (
        <ChapterCard key={c.chapter.course} state={c} voyage={voyage} onAction={onAction} />
      ))}
      {rooms.map((r) => (
        <RoomCard key={r.info.room} state={r} voyage={voyage} onAction={onAction} />
      ))}
      {voyage.chestOpen && <StarBook voyage={voyage} />}
      <StarChart voyage={voyage} />
      {friends}
      {sky}
      <Aboard voyage={voyage} />
      <LookAround voyage={voyage} onPick={scene.show} />
      <TalkToCrew onPick={scene.show} />
      <Screening reveal={watch} />
      <Settings storage={storage} voyage={voyage} onAction={onAction} />
      {onReset && <Reset onReset={onReset} />}
    </>
  )

  if (app && !voyage.care?.met) return <BobWelcome voyage={voyage} onAction={onAction} motion={prefs.motion} help={<RealHelp />} />

  return (
    <section className={`raven-panel raven-panel--${layout}`} aria-labelledby="raven-log-title">
      <header className="raven-panel__head">
        <h2 id="raven-log-title" ref={pageTitle} tabIndex={-1}>
          {app ? PAGES.find((p) => p.id === page)!.label : layout === "log" ? "Ship log" : ROOM_HEADINGS[here]}
        </h2>
        {(!app || page === "today") && <DayGoal voyage={voyage} onAction={onAction} />}
      </header>

      <p role="status" aria-live="polite" className="raven-panel__said">
        {scene.current?.announce ?? ""}
      </p>

      {app && page === "today" && <RemindersNow voyage={voyage} onAction={onAction} />}
      {(!app || page === "today") && nextTask}
      {app && page === "today" && walk}
      <RealHelp />
      {company && friendsShown(voyage) && <CompanyNow voyage={voyage} company={company} />}
      {scene.current && <CrewScene scene={scene.current.scene} motion={prefs.motion} onClose={scene.clear} reveal={scene.reveal} />}
      {cinema && <Cinema onClose={() => setCinema(false)} />}

      {app ? (
        <>
          {pages[page]}
          <nav className="raven-app__bar" aria-label="Pages">
            {PAGES.map((p) => (
              <button key={p.id} type="button" aria-current={p.id === page ? "page" : undefined} onClick={() => turnTo(p.id)}>
                <span aria-hidden="true">{p.icon}&#xFE0E;</span>
                {p.label}
              </button>
            ))}
          </nav>
        </>
      ) : layout === "aboard" ? (
        <>
          <p className="raven-panel__summary">
            {chartStars(voyage).length} {chartStars(voyage).length === 1 ? "star" : "stars"} on the chart
            {voyage.sky?.length ? ` · ${voyage.sky.length} ${voyage.sky.length === 1 ? "constellation" : "constellations"} in your sky` : ""} · slippers found: {slippers(voyage).found} of 2
            {courseOffered(voyage) ? " · Captain Otto is waiting for your choice" : ""}
            {voyage.lanterns?.length ? " · someone left a lantern in your cabin" : ""}
            {chapters.map((c) => (c.open ? ` · ${c.found.length} ${c.chapter.unit === "clue" ? "clue" : "bloom"}${c.found.length === 1 ? "" : "s"} found` : ""))}
          </p>
          {walk}
          {courseOffered(voyage) && <Milestone voyage={voyage} onAction={onAction} />}
          {naming}
          <div className="raven-panel__folds">
            {chapters.map((c) => (
              <Fold key={c.chapter.course} id={`chapter-${c.chapter.course}`} title={c.chapter.title} open={fold} onOpen={setFold}>
                <ChapterCard state={c} voyage={voyage} onAction={onAction} />
              </Fold>
            ))}
            {rooms.map((r) => (
              <Fold key={r.info.room} id={`room-${r.info.room}`} title={r.info.title} open={fold} onOpen={setFold}>
                <RoomCard state={r} voyage={voyage} onAction={onAction} />
              </Fold>
            ))}
            {voyage.chestOpen && (
              <Fold id="star-book" title="Star book" open={fold} onOpen={setFold}>
                <StarBook voyage={voyage} />
              </Fold>
            )}
            <Fold id="chart" title="Star chart" open={fold} onOpen={setFold}>
              {!courseOffered(voyage) && <Milestone voyage={voyage} onAction={onAction} />}
              <Pace voyage={voyage} onAction={onAction} />
              <StarChart voyage={voyage} />
            </Fold>
            {friends && (
              <Fold id="company" title="Company" open={fold} onOpen={setFold}>
                {friends}
              </Fold>
            )}
            {sky && (
              <Fold id="sky" title="Your sky" open={fold} onOpen={setFold}>
                {sky}
              </Fold>
            )}
            <Fold id="slippers" title="Slippers and clues" open={fold} onOpen={setFold}>
              <Aboard voyage={voyage} />
            </Fold>
            <Fold id="look" title="Look around" open={fold} onOpen={setFold}>
              <LookAround voyage={voyage} onPick={scene.show} />
            </Fold>
            <Fold id="crew" title="Talk to the crew" open={fold} onOpen={setFold}>
              <TalkToCrew onPick={scene.show} />
            </Fold>
            <Fold id="screening" title="Watch DWMW" open={fold} onOpen={setFold}>
              <Screening reveal={watch} />
            </Fold>
            <Fold id="settings" title="Settings" open={fold} onOpen={setFold}>
              <Settings storage={storage} voyage={voyage} onAction={onAction} />
            </Fold>
            {onReset && (
              <Fold id="reset" title="Reset" open={fold} onOpen={setFold}>
                <Reset onReset={onReset} />
              </Fold>
            )}
          </div>
        </>
      ) : (
        rest
      )}
    </section>
  )
}

interface ShownScene {
  scene: Scene
  announce: string
}

/**
 * The latest thing that happened aboard: a crew response to an action, a
 * welcome, or something the player looked at. Responses are computed by
 * comparing the voyage before and after, so actions from the cabin count too.
 */
function useCrewScene(voyage: Voyage, today: string, inspect: (Inspect & { nonce: number }) | null, standalone: boolean) {
  const [prefs] = usePrefs()
  const previous = useRef<Voyage | null>(null)
  // Bumped when the player looks at something or talks to the crew, so the
  // scene card (near the top of the log) is scrolled into view and focused.
  const [reveal, setReveal] = useState(0)
  const [current, setCurrent] = useState<ShownScene | null>(() => {
    const s = welcomeScene(voyage, today, prefs) ?? openingScene(prefs)
    // In the self-care app the player has just walked past this picture on the way in.
    if (standalone) delete s.art
    return { scene: s, announce: "" }
  })

  useEffect(() => {
    const before = previous.current
    previous.current = voyage
    if (!before || before === voyage) return
    if (!voyage.completed.length && before.completed.length) {
      setCurrent({ scene: openingScene(prefs), announce: "Your voyage has been reset. A fresh cabin is waiting." })
      return
    }
    const s = responseFor(before, voyage, prefs, standalone)
    if (s) setCurrent({ scene: s, announce: s.result })
  }, [voyage]) // eslint-disable-line react-hooks/exhaustive-deps

  const show = (what: Inspect) => {
    if (isScreen(what) || isTavernScreen(what)) return
    setReveal((r) => r + 1)
    if (what.kind === "look") {
      const found = lookAt(what.target, voyage, prefs)
      const label = LOOK_TARGETS.find((t) => t.id === what.target)?.label ?? "Look around"
      setCurrent({ scene: { title: label, lines: found.lines, result: found.text, stars: [], reward: false, ...(found.art ? { art: found.art } : {}) }, announce: found.text })
    } else {
      // Counted across visits, so the crew never says the same thing twice.
      const n = nextTalk(what.crew)
      const member = CREW_ROSTER.find((c) => c.id === what.crew)!
      const lines = talkLines(what.crew, voyage, n, prefs)
      const art = talkArt(what.crew, n)
      const result = what.crew === "death" ? "Death came because you invited him. He’ll leave whenever you like." : `You spoke with ${member.name}.`
      setCurrent({ scene: { title: member.aboard ? `Talking with ${member.name}` : `Tea with ${member.name}`, lines, result, stars: [], reward: false, ...(art ? { art } : {}) }, announce: result })
    }
  }

  const nonce = inspect?.nonce
  useEffect(() => {
    if (inspect) show(inspect)
  }, [nonce]) // eslint-disable-line react-hooks/exhaustive-deps

  return { current, show, reveal, clear: () => setCurrent(null) }
}

/** A scene's illustration: its silent clip when motion is allowed, else the still. A still that can't load is left out. */
function SceneArtMedia({ art, motion }: { art: SceneArt; motion: boolean }) {
  const reduced = usePrefersReducedMotion()
  const [failed, setFailed] = useState(false)
  const [missing, setMissing] = useState(false)
  if (missing) return null
  if (art.video && motion && !reduced && !failed) {
    return (
      <video
        className="raven-panel__art"
        src={art.video}
        poster={art.src}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        role="img"
        aria-label={art.alt}
        onError={() => setFailed(true)}
      />
    )
  }
  return <img className="raven-panel__art" src={art.src} alt={art.alt} decoding="async" onError={() => setMissing(true)} />
}

function CrewScene({ scene, motion, onClose, reveal = 0 }: { scene: Scene; motion: boolean; onClose: () => void; reveal?: number }) {
  const card = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  // The look-around buttons sit at the bottom of the log, the scene near the
  // top: without this, a click changes a card the player cannot see.
  useEffect(() => {
    if (!reveal) return
    card.current?.scrollIntoView?.({ block: "nearest", behavior: motion ? "smooth" : "auto" })
    heading.current?.focus({ preventScroll: true })
  }, [reveal]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section ref={card} aria-labelledby="raven-scene" className={`raven-panel__card raven-panel__card--scene${scene.reward ? " raven-panel__card--reward" : ""}`}>
      <div className="raven-panel__row raven-panel__row--split">
        <h3 id="raven-scene" ref={heading} tabIndex={-1}>
          {scene.title}
        </h3>
        <button type="button" onClick={onClose} aria-label="Close this scene">
          Close
        </button>
      </div>
      {scene.art && <SceneArtMedia key={scene.art.src} art={scene.art} motion={motion} />}
      {scene.stars.length > 0 && (
        <p className="raven-panel__landed">
          {scene.stars.map((c, i) => (
            <span key={i} className={`raven-star raven-star--${c}`} aria-hidden="true">
              ★
            </span>
          ))}{" "}
          {scene.stars.map((c) => `${STAR_NAME[c]} Star`).join(" and ")} on your chart
        </p>
      )}
      {scene.lines.length > 0 && (
        <ul className="raven-panel__lines" aria-label="What the crew says">
          {scene.lines.map((l, i) => (
            <Speaker key={`${i}-${l.text}`} line={l} motion={motion} />
          ))}
        </ul>
      )}
      <p className="raven-panel__result">{scene.result}</p>
    </section>
  )
}

/** The quest giver's portrait, name and what they say about the next task. */
function CrewAsk({ goal, motion }: { goal: GoalId; motion: boolean }) {
  const [prefs] = usePrefs()
  const giver = giverFor(goal)
  const lines = askLines(goal, prefs)
  return (
    <div className="raven-panel__crew">
      <CrewPortrait who={giver} clipKey={goal} motion={motion} />
      <div>
        <p className="raven-panel__giver">From {giver}</p>
        {lines.map((l) => (
          <p key={l.text} className="raven-panel__say">
            <strong>{l.speaker}</strong> · {l.text}
          </p>
        ))}
      </div>
    </div>
  )
}

/** The player-facing word is "goal" (bobdub's choice); voyage.ts stores it as `mainGoal`. */
function DayGoal({ voyage, onAction }: RavenPanelProps) {
  const [editing, setEditing] = useState(false)
  const id = useId()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const text = new FormData(e.currentTarget).get("goal")
    onAction({ type: "setMainGoal", text: String(text ?? "") })
    setEditing(false)
  }
  if (!editing) {
    return (
      <p className="raven-panel__row">
        <span>
          Goal: <strong>{voyage.mainGoal}</strong>
        </span>
        <button type="button" onClick={() => setEditing(true)}>
          Change goal
        </button>
      </p>
    )
  }
  return (
    <form onSubmit={submit} className="raven-panel__row">
      <label htmlFor={id}>Goal</label>
      <input id={id} name="goal" defaultValue={voyage.mainGoal} maxLength={80} autoFocus />
      <button type="submit">Save goal</button>
      <button type="button" onClick={() => setEditing(false)}>
        Cancel
      </button>
    </form>
  )
}

function Milestone({ voyage, onAction, tokens = true }: { tokens?: boolean } & RavenPanelProps) {
  const rewards = practiceRewards(voyage)
  const { remainder, goals } = progress(voyage)
  const target = silverTarget(voyage)
  if (!rewards.length) {
    return (
      <section aria-labelledby="raven-progress" className="raven-panel__card">
        <h3 id="raven-progress">Towards a Silver Star</h3>
        <p>
          {remainder} of {target} goals logged. Every goal counts once, whichever day you log it.
        </p>
        <Meter value={remainder} max={target} label={`${remainder} of ${target} goals towards the next Silver Star`} />
        {goals === 0 && <p className="raven-panel__giver">Small steps earn their own stars too. Nothing is lost by stopping.</p>}
        {remainder > 0 && target - remainder === 1 && <p className="raven-panel__giver">One more goal brings it.</p>}
      </section>
    )
  }
  return (
    <section aria-labelledby="raven-milestone" className="raven-panel__card raven-panel__card--milestone">
      <h3 id="raven-milestone">{tokens ? "Silver Stars and practice rewards" : "Silver Stars"}</h3>
      {tokens ? (
        <>
          <ul className="raven-panel__rewards">
            {rewards.map((r) => (
              <li key={r.source}>{r.label}</li>
            ))}
          </ul>
          <p className="raven-panel__giver">Simulated for this playtest. Not connected to any wallet, token or balance.</p>
        </>
      ) : (
        <p>
          {rewards.length} {rewards.length === 1 ? "Silver Star" : "Silver Stars"} so far.
        </p>
      )}
      <p>
        Next Silver Star: {remainder} of {target} goals.
      </p>
      {voyage.course ? (
        <p>
          <strong>Course set: {COURSES[voyage.course].label.toLowerCase()}.</strong> {COURSES[voyage.course].result} {COURSE_EPILOGUE}
        </p>
      ) : (
        <>
          <div className="raven-panel__crew">
            <CrewPortrait who="Captain Otto" clipKey="course" />
            <p>Captain Otto offers a choice. Neither costs a thing.</p>
          </div>
          <div className="raven-panel__row">
            {(["tavern", "flower"] as const).map((c) => (
              <button key={c} type="button" className="raven-panel__choice" onClick={() => onAction({ type: "chooseCourse", course: c })}>
                {COURSES[c].label} <span className="raven-panel__giver">{COURSES[c].detail}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

/** The crew's pace: what earns a star now and what they suggest today. Hidden at the starting pace until a goal is logged. */
function Pace({ voyage, onAction }: RavenPanelProps) {
  const p = paceSuggestion(voyage)
  const gentle = gentleOn(voyage)
  if (p.rules.tier === 1 && !gentle && !voyage.completed.length) return null
  const goal = (id: GoalId) => voyage.goals.find((g) => g.id === id)
  return (
    <section aria-labelledby="raven-pace" className="raven-panel__card">
      <h3 id="raven-pace">The crew’s pace: {p.rules.name}</h3>
      <p>{p.rules.summary}</p>
      {gentle ? (
        <p className="raven-panel__giver">
          You’ve asked the crew to keep it gentle, so this pace stays for as long as you like. You can change it in Settings.
        </p>
      ) : p.rules.tier === 1 ? (
        <p className="raven-panel__giver">
          When your log shows a steady rise over a couple of weeks, the crew will raise the pace: more suggestions, more asked of you, and stars that take more earning. If things get harder, it eases by itself. To stay at this pace, choose Keep it gentle in Settings.
        </p>
      ) : (
        <p className="raven-panel__giver">
          {p.eased ? "The crew have eased the pace for now. " : ""}Stars already earned never change. If a week gets harder, the pace eases by itself. Keep it gentle in Settings brings back the easiest pace today.
        </p>
      )}
      {p.target !== null && (
        <p>
          Crew’s suggestion for today: {p.target} jobs{p.rules.stretches ? `, with ${p.rules.stretches === 1 ? "one stretch" : `${p.rules.stretches} stretches`}` : ""}. {p.doneToday} logged so far.
        </p>
      )}
      {p.stretch.length > 0 && (
        <ul className="raven-panel__rewards">
          {p.stretch.map((id) => {
            const g = goal(id)
            if (!g) return null
            return (
              <li key={id}>
                You’ve logged “{labelFor(g)}” most days this week.{" "}
                <button type="button" onClick={() => onAction({ type: "replace", id, route: "stretch" })}>
                  Try the stretch
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {p.addOne && <p>Your list is shorter than the crew’s suggestion. Add a job of your own or take one from the crew.</p>}
    </section>
  )
}

/** The self-care app's treasures, newest first. */
function TreasureShelf({ voyage }: { voyage: Voyage }) {
  const found = [...treasures(voyage)].reverse()
  return (
    <section aria-labelledby="raven-treasures" className="raven-panel__card">
      <h3 id="raven-treasures">Your treasure shelf</h3>
      {found.length === 0 ? (
        <p>An empty shelf, dusted by nobody. A treasure turns up with your first Silver Star.</p>
      ) : (
        <ul className="raven-treasures" aria-label="Treasures">
          {found.map((x) => (
            <li key={x.id}>
              <span className="raven-treasures__icon" aria-hidden="true">
                {x.icon}
              </span>
              <span>
                <strong>{x.name}</strong>
                <span className="raven-panel__giver"> {x.about}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {found.length === TREASURES.length && <p className="raven-panel__giver">The shelf is full. Silver Stars carry on without it.</p>}
    </section>
  )
}

function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <div className="raven-meter" role="img" aria-label={label}>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={i < value ? "raven-meter__on" : undefined} />
      ))}
    </div>
  )
}

function StarChart({ voyage }: { voyage: Voyage }) {
  const [prefs, setPrefs] = usePrefs()
  const stars = chartStars(voyage)
  const count = (c: Star["colour"]) => stars.filter((s) => s.colour === c).length
  const summary = `${stars.length} ${stars.length === 1 ? "star" : "stars"}: ${count("green")} Green, ${count("silver")} Silver${count("gold") ? `, ${count("gold")} Gold` : ""}`
  return (
    <section aria-labelledby="raven-chart" className="raven-panel__card">
      <h3 id="raven-chart">Cabin door star chart</h3>
      <p>{summary}</p>
      {!!voyage.sky?.length && <p className="raven-panel__giver">A fresh chart. Your earlier stars are in your sky, and every one is still yours.</p>}
      {stars.length > 0 && (
        <button type="button" aria-pressed={!!prefs.quiet} onClick={() => setPrefs({ quiet: !prefs.quiet })}>
          Quieter chart {prefs.quiet ? "on" : "off"}
        </button>
      )}
      {stars.length > 0 && !prefs.quiet && (
        <ul className="raven-panel__stars" aria-label="Stars on the chart">
          {stars.map((s) => (
            <li key={s.source} title={starTitle(s, voyage)}>
              <StarMark colour={s.colour} rank={s.rank} edition={s.colour === "green" && s.occurrence ? editionFor(s.occurrence.slice(11)) : null} />
              <span className="raven-visually-hidden">
                {STAR_NAME[s.colour]} Star, {starTitle(s, voyage)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** What a star was for and when, so a star tapped a year later finds its day. */
function starTitle(s: Star, v: Voyage): string {
  if (!s.occurrence) return `milestone ${s.source.split(":")[1]}`
  const [day, goalId] = [s.occurrence.slice(0, 10), s.occurrence.slice(11)]
  const goal = v.goals.find((g) => g.id === goalId)
  const step = s.source.length > s.occurrence.length ? ` (${s.source.slice(s.occurrence.length + 1)})` : ""
  const rank = s.rank
  return `${goalId === COMPANY_GOAL ? COMPANY_LABEL : goal ? labelFor(goal) : "a goal"}${step}, ${day}${rank ? `, ${rankLabel(rank).toLowerCase()}` : ""}`
}

function Aboard({ voyage }: { voyage: Voyage }) {
  const [prefs] = usePrefs()
  const cues = sceneCues(voyage, prefs)
  const story = slippers(voyage)
  return (
    <section aria-labelledby="raven-aboard" className="raven-panel__card">
      <h3 id="raven-aboard">Aboard The Raven</h3>
      <p>
        <strong>Dude, Where’s My Other Slipper?</strong> Slippers found: {story.found} of 2.
        {story.found === 2 ? " The wallet is still missing." : ""}
      </p>
      <ul className="raven-panel__clues">
        {cues.length === 0 ? <li>Bob the Green Cat is asleep on the only clean towel. The bunk is very comfortable.</li> : cues.map((c) => <li key={c.id}>{c.text}</li>)}
      </ul>
    </section>
  )
}

/**
 * Voyage 2: the chapter the course opened. Before its morning it waits (with
 * "Set off now"); once open, the crew's quests can be added to the list one by
 * one, and the clues or blooms they turned up are kept here for good.
 */
function ChapterCard({ state, voyage, onAction }: { state: ChapterState } & RavenPanelProps) {
  const { chapter, found, finale, offers } = state
  const id = `raven-chapter-${chapter.course}`
  const other = chapter.course === "tavern" ? "flower" : "tavern"
  if (state.waiting) {
    return (
      <section aria-labelledby={id} className="raven-panel__card raven-panel__card--chapter">
        <h3 id={id}>{chapter.title}</h3>
        <p>{chapter.intro}</p>
        <p>The Raven sets off in the morning. Nothing is lost by waiting, and nothing is owed by going early.</p>
        <button type="button" className="raven-panel__choice" onClick={() => onAction({ type: "setOff" })}>
          Set off now <span className="raven-panel__giver">to {chapter.place}</span>
        </button>
      </section>
    )
  }
  const n = found.length
  const left = offers.filter((o) => !o.accepted)
  return (
    <section aria-labelledby={id} className="raven-panel__card raven-panel__card--chapter">
      <h3 id={id}>{chapter.title}</h3>
      <p>{chapter.intro}</p>
      {finale ? (
        <p>
          <strong>{chapter.unit === "clue" ? "The floorboard is up." : "The porthole is a garden."}</strong> You keep: {chapter.keepsake}
        </p>
      ) : (
        <>
          <p>{n ? progressText(chapter, n) : `No ${chapter.unit}s yet. Any ${CLUES_TO_FINALE} of the crew’s jobs will do, on any days you like.`}</p>
          <Meter value={n} max={CLUES_TO_FINALE} label={`${n} of ${CLUES_TO_FINALE} ${chapter.unit}s ${chapter.goal}`} />
        </>
      )}
      {n > 0 && (
        <ul className="raven-panel__clues" aria-label={chapter.unit === "clue" ? "Clues found" : "Blooms in the porthole"}>
          {found.map((q) => (
            <li key={q.id}>{q.clue}</li>
          ))}
        </ul>
      )}
      {left.length > 0 && <QuestOffers offers={left} unit={chapter.unit} voyage={voyage} onAction={onAction} />}
      {finale && !voyage.laterCourse && voyage.course === chapter.course && (
        <button type="button" className="raven-panel__choice" onClick={() => onAction({ type: "chooseLaterCourse", course: other })}>
          {chapter.other.label} <span className="raven-panel__giver">{CHAPTERS[other].title}</span>
        </button>
      )}
      {finale && voyage.laterCourse && chapterStates(voyage).every((c) => c.finale) && (
        <p className="raven-panel__giver">
          Both chapters are done. {voyage.lastPage ? LAST_PAGE.done : voyage.chestOpen ? LAST_PAGE.ready : "Botty’s chest, marked SAFE, is waiting in the control room."}{voyage.lastPage ? "" : " The wallet is still missing."}
        </p>
      )}
    </section>
  )
}

/**
 * Voyage 2: the control room or the galley. Their jobs, what each has changed
 * in the room, and in the control room, Botty's chest and the brass key.
 */
function RoomCard({ state, voyage, onAction }: { state: ShipRoomState } & RavenPanelProps) {
  const { info, found, offers } = state
  const id = `raven-room-${info.room}`
  const left = offers.filter((o) => !o.accepted)
  return (
    <section aria-labelledby={id} className="raven-panel__card raven-panel__card--chapter">
      <h3 id={id}>{info.title}</h3>
      <p>{info.intro}</p>
      {info.room === "bridge" && (
        <div className="raven-panel__chest">
          {voyage.chestOpen ? (
            <>
              <p>
                <strong>Botty’s chest is open.</strong> The star book is inside, with every star you’ve earned.{voyage.lastPage ? "" : " Botty’s second note says the wallet has moved somewhere safer."}
              </p>
              <p>{voyage.lastPage ? LAST_PAGE.done : canTurnLastPage(voyage) ? LAST_PAGE.ready : LAST_PAGE.stuck}</p>
              {canTurnLastPage(voyage) && (
                <button type="button" className="raven-panel__choice" onClick={() => onAction({ type: "turnLastPage" })}>
                  Turn the last page <span className="raven-panel__giver">with Dan’s pressed petal</span>
                </button>
              )}
            </>
          ) : hasBrassKey(voyage) ? (
            <>
              <p>The brass key from under the tavern floorboard looks exactly the right size for the chest marked SAFE.</p>
              <button type="button" className="raven-panel__choice" onClick={() => onAction({ type: "openChest" })}>
                Open the chest with the brass key <span className="raven-panel__giver">Botty’s chest, marked SAFE</span>
              </button>
            </>
          ) : (
            <p>The chest marked SAFE is locked. Its keyhole is small and brass-shaped. {keyHint(voyage)}</p>
          )}
        </div>
      )}
      {found.length > 0 && (
        <ul className="raven-panel__clues" aria-label={info.room === "bridge" ? "Lamps lit on the console" : "On the galley shelf"}>
          {found.map((q) => (
            <li key={q.id}>{q.clue}</li>
          ))}
        </ul>
      )}
      {left.length > 0 && <QuestOffers offers={left} unit={info.unit} voyage={voyage} onAction={onAction} />}
      {!left.length && !found.length && <p className="raven-panel__giver">Every job here is on your list.</p>}
    </section>
  )
}

/** The star book from Botty's chest: every star on its chart, searchable. */
function StarBook({ voyage }: { voyage: Voyage }) {
  const [query, setQuery] = useState("")
  const inputId = useId()
  const pages = starBook(voyage)
  const shown = searchStarBook(pages, query)
  const searching = !!query.trim()
  const total = shown.reduce((n, p) => n + p.entries.length, 0)
  return (
    <section aria-labelledby="raven-star-book" className="raven-panel__card raven-panel__card--book">
      <h3 id="raven-star-book">The star book</h3>
      <p className="raven-panel__giver">
        From Botty’s chest. Every star you’ve earned, on its own chart. Private to you; pages never run out and nothing in here can be lost.
      </p>
      <div className="raven-panel__row">
        <label htmlFor={inputId}>Search the star book</label>
        <input id={inputId} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A job, a date, a crew member or a colour" autoComplete="off" />
      </div>
      <p role="status" aria-live="polite">
        {searching ? `${starCount(total)} found.` : `${starCount(total)} on ${pages.length} ${pages.length === 1 ? "chart" : "charts"}.`}
      </p>
      {shown.map((p) => (
        <section key={p.chart.id} className="raven-book__page" aria-label={`${p.chart.title}: ${starCount(p.entries.length).toLowerCase()}`}>
          <h4>
            {p.chart.title} <span className="raven-panel__giver">· {p.chart.about} · {starCount(p.entries.length).toLowerCase()}</span>
          </h4>
          {searching ? <BookEntries entries={p.entries} /> : sheets(p).map((sheet, i) =>
            i === 0 ? (
              <BookEntries key={sheet.number} entries={sheet.entries} />
            ) : (
              <details key={sheet.number} className="raven-panel__more">
                <summary>
                  Finished sheet {sheet.number}
                  {sheet.entries[0].day ? `, ${sheet.entries.at(-1)!.day} to ${sheet.entries[0].day}` : ""}
                </summary>
                <BookEntries entries={sheet.entries} />
              </details>
            ),
          )}
        </section>
      ))}
      {!pages.length && <p>The book is empty for now. The first star goes in as soon as it lands.</p>}
      {pages.length > 0 && !shown.length && <p>Nothing in the book matches that. Try a job, a date like 2026-12, a crew member or a colour.</p>}
    </section>
  )
}

function BookEntries({ entries }: { entries: StarEntry[] }) {
  return (
    <ul className="raven-book__entries">
      {entries.map((e) => (
        <li key={e.source}>
          <StarMark colour={e.colour} rank={e.rank} edition={e.edition} />{" "}
          <span className="raven-visually-hidden">{colourName(e.colour)} Star: </span>
          {e.label}
          {e.step ? ` (${e.step})` : ""}
          <span className="raven-panel__giver">
            {e.day ? ` · ${e.day}` : ""}
            {e.giver ? ` · ${e.giver}` : ""}
            {e.edition ? ` · ${e.edition.name}` : ""}
            {e.rank ? ` · ${rankLabel(e.rank)}` : ""}
          </span>
        </li>
      ))}
    </ul>
  )
}

function LookAround({ voyage, onPick }: { voyage: Voyage; onPick: (what: Inspect) => void }) {
  return (
    <section aria-labelledby="raven-look" className="raven-panel__card">
      <h3 id="raven-look">Look around</h3>
      <p className="raven-panel__giver">Optional. Nothing here is needed for a star.</p>
      <div className="raven-panel__row" role="group" aria-label="Look around the cabin">
        {lookTargets(voyage).map((t) => (
          <button key={t.id} type="button" onClick={() => onPick({ kind: "look", target: t.id })}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="raven-panel__giver">{voyage.course ? COURSE_EPILOGUE : "The wallet is still missing. It usually is."}</p>
    </section>
  )
}

/** Which of each person's pictures introduces them best. The rest turn up as you talk. */
const FACE: Partial<Record<CrewId, number>> = { mike: 4, bob: 1 }

/** The self-care app's crew, each in their own picture, with your friendships. */
function MeetCrew({ onPick, voyage }: { onPick: (what: Inspect) => void; voyage: Voyage }) {
  return (
    <section aria-labelledby="raven-talk" className="raven-panel__card">
      <h3 id="raven-talk">Meet the crew</h3>
      <img className="raven-panel__art" src={SCENE_ART.milestone.src} alt={SCENE_ART.milestone.alt} decoding="async" />
      <p className="raven-panel__giver">Talk to anyone, as often as you like. Nothing here is needed for a star.</p>
      <ul className="raven-crew" aria-label="Crew">
        {CREW_ROSTER.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onPick({ kind: "talk", crew: c.id })}>
              <CrewPicture crew={c.id} />
              <strong>{c.aboard ? `Talk to ${c.name}` : `Invite ${c.name} for tea`}</strong>
            </button>
            <p className="raven-panel__giver">
              {friendLabel(voyage, c.id) && <strong className="raven-care__friend">{friendLabel(voyage, c.id)}. </strong>}
              {c.role}
            </p>
            <FriendNote voyage={voyage} crew={c.id} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** One crew member's whole picture. The button beside it names them, so it needs no text of its own. */
function CrewPicture({ crew }: { crew: CrewId }) {
  const clip = PORTRAITS.find((p) => p.id === crew)?.clips[FACE[crew] ?? 0]
  return clip ? <img src={clip.still} alt="" loading="lazy" decoding="async" style={{ objectPosition: clip.focus }} /> : null
}

function TalkToCrew({ onPick }: { onPick: (what: Inspect) => void }) {
  return (
    <section aria-labelledby="raven-talk" className="raven-panel__card">
      <h3 id="raven-talk">Talk to the crew</h3>
      <p className="raven-panel__giver">Optional. Nothing here is needed for a star.</p>
      <ul className="raven-panel__roster" aria-label="Crew">
        {CREW_ROSTER.map((c) => (
          <li key={c.id}>
            <CrewPortrait who={c.name} size={2.5} />
            <div>
              <button type="button" onClick={() => onPick({ kind: "talk", crew: c.id })}>
                {c.aboard ? `Talk to ${c.name}` : `Invite ${c.name} for tea`}
              </button>
              <p className="raven-panel__giver">{c.role}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function EpisodesPlayer({ className, autoplay = false }: { className: string; autoplay?: boolean }) {
  return (
    <iframe
      className={className}
      src={episodesPlayerUrl(DWMW_CHANNEL, autoplay)}
      title={`${DWMW_CHANNEL.name} episodes on YouTube`}
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
    />
  )
}

/**
 * The tavern's screen, filling the window. A modal dialog, so it covers the 3D
 * view and the ship log in any host. Escape or the button closes it and stops
 * the episode. Keys stay in here, so Escape does not also leave the ship.
 */
function Cinema({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="raven-cinema"
      aria-label={`${DWMW_CHANNEL.name} on the tavern screen`}
      onClose={onClose}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="raven-cinema__bar">
        <strong>{DWMW_CHANNEL.name}</strong>
        <button type="button" onClick={() => dialog.current?.close()}>
          Back to the tavern
        </button>
      </div>
      <EpisodesPlayer className="raven-cinema__player" autoplay />
      <p>Plays from YouTube, so it sees that you’re watching. It never sees your goals or stars. Watching earns no stars.</p>
    </dialog>
  )
}

/**
 * The screening wall: DWMW episodes in YouTube's own player, and the channel.
 * Nothing is requested from YouTube until the player presses the button, and
 * closing the wall (or its fold) stops the episode.
 */
function Screening({ reveal = 0 }: { reveal?: number }) {
  const [prefs] = usePrefs()
  const [playing, setPlaying] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!reveal) return
    heading.current?.scrollIntoView?.({ block: "start", behavior: prefs.motion ? "smooth" : "auto" })
    heading.current?.focus({ preventScroll: true })
  }, [reveal]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section aria-labelledby="raven-screening" className="raven-panel__card">
      <h3 id="raven-screening" ref={heading} tabIndex={-1}>
        The screening wall
      </h3>
      {playing ? (
        <>
          <EpisodesPlayer className="raven-panel__player" />
          <p className="raven-panel__giver">All {DWMW_CHANNEL.episodes.length} episodes, oldest first. The list button in the player jumps to any of them. If nothing plays, you may be offline.</p>
        </>
      ) : (
        <>
          <p>Episodes from {DWMW_CHANNEL.name}, the show this ship sailed out of.</p>
          {prefs.dialogue && (
            <ul className="raven-panel__lines" aria-label="What the crew says about the show">
              {SCREENING_LINES.map((l) => (
                <Speaker key={l.text} line={l} motion={prefs.motion} />
              ))}
            </ul>
          )}
        </>
      )}
      <div className="raven-panel__row">
        <button type="button" onClick={() => setPlaying(!playing)}>
          {playing ? "Close the screen" : "Watch episodes here"}
        </button>
        <a className="raven-panel__link" href={DWMW_CHANNEL.url} target="_blank" rel="noopener noreferrer">
          Open the channel on YouTube
        </a>
      </div>
      <p className="raven-panel__giver">
        Just for fun: watching earns no stars. Episodes play from YouTube, so it sees that you’re watching. It never sees your goals or stars.
      </p>
    </section>
  )
}

/**
 * One part of the cabin's extras (star chart, crew, settings, reset) that the
 * player opens on its own. Opening one closes the others, so only one thing
 * is ever unfolded at a time.
 */
function Fold({ id, title, open, onOpen, children }: { id: string; title: string; open: string | null; onOpen: (id: string | null) => void; children: ReactNode }) {
  return (
    <details
      className="raven-panel__more"
      open={open === id}
      onToggle={(e) => {
        const now = e.currentTarget.open
        if (now && open !== id) onOpen(id)
        else if (!now && open === id) onOpen(null)
      }}
    >
      <summary>{title}</summary>
      {open === id && children}
    </details>
  )
}

function Settings({ storage, voyage, onAction, ship = false }: { storage?: "private" | "demo"; ship?: boolean } & RavenPanelProps) {
  const [prefs, setPrefs] = usePrefs()
  const gentle = gentleOn(voyage)
  return (
    <section aria-labelledby="raven-settings" className="raven-panel__card">
      <h3 id="raven-settings">Settings</h3>
      <div className="raven-panel__row" role="group" aria-label="Presentation">
        <button type="button" aria-pressed={prefs.dialogue} onClick={() => setPrefs({ dialogue: !prefs.dialogue })}>
          Crew dialogue {prefs.dialogue ? "on" : "off"}
        </button>
        <button type="button" aria-pressed={prefs.motion} onClick={() => setPrefs({ motion: !prefs.motion })}>
          Motion {prefs.motion ? "on" : "off"}
        </button>
        {ship && (
          <button type="button" aria-pressed={prefs.ship !== false} onClick={() => setPrefs({ ship: prefs.ship === false })}>
            3D ship {prefs.ship !== false ? "on" : "off"}
          </button>
        )}
      </div>
      <div className="raven-panel__row">
        <button type="button" aria-pressed={gentle} onClick={() => onAction({ type: "keepGentle", on: !gentle })}>
          Keep it gentle {gentle ? "on" : "off"}
        </button>
      </div>
      <p className="raven-panel__giver">
        {gentle
          ? "The crew never ask for more, and every job and small step earns its star. If you turn this off, the change starts tomorrow."
          : "Holds the crew at their easiest pace: they never ask for more, and every job and small step earns its star. It starts today."}
      </p>
      {storage && (
        <p className="raven-panel__giver">
          {storage === "private"
            ? "Saved privately on this device only, encrypted. Your goals are never sent to anyone."
            : "Demo storage: this voyage is not saved and resets when you close the page. Use fictional goals."}
        </p>
      )}
    </section>
  )
}

/**
 * The way to real people, outside the story. Always in the same place, and
 * never opened, suggested or hidden because of anything in the player's log.
 * The one exception is the chat, which shows it beside a heavy message and
 * opens it when what somebody types sounds like danger.
 */
export function RealHelp({ open = false }: { open?: boolean }) {
  return (
    <details className="raven-panel__more raven-panel__help" open={open || undefined}>
      <summary>Talk to a real person</summary>
      <p>The crew are good company, but they’re made up. If things are too much, someone real can help.</p>
      <ul>
        <li>If you or someone else is in danger right now, call your local emergency number.</li>
        <li>
          <a href={HELPLINES} target="_blank" rel="noopener noreferrer">
            Find a Helpline
          </a>{" "}
          lists free helplines by country, to call, text or chat.
        </li>
        <li>A doctor or someone you trust is a good place to start too.</li>
      </ul>
      <p className="raven-panel__giver">The link opens a separate website. Nothing from your voyage goes with it.</p>
    </details>
  )
}

function Reset({ onReset }: { onReset: () => void | Promise<void> }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <section aria-labelledby="raven-reset" className="raven-panel__card">
      <h3 id="raven-reset">Start again</h3>
      <p className="raven-panel__giver">Private to you. Starting again is always allowed and costs nothing.</p>
      {confirming ? (
        <div className="raven-panel__row" role="group" aria-label="Confirm reset">
          <p>Erase every star and start a fresh voyage on this device? This cannot be undone.</p>
          <button
            type="button"
            className="raven-panel__danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onReset()
              } finally {
                setBusy(false)
                setConfirming(false)
              }
            }}
          >
            Yes, reset my voyage
          </button>
          <button type="button" onClick={() => setConfirming(false)}>
            Keep my voyage
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)}>
          Reset my voyage
        </button>
      )}
    </section>
  )
}

function AddGoal({ onAction }: Pick<RavenPanelProps, "onAction">) {
  const id = useId()
  const [open, setOpen] = useState(false)
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Add my own goal
      </button>
    )
  return (
    <form
      className="raven-panel__row"
      onSubmit={(e) => {
        e.preventDefault()
        const form = e.currentTarget
        const data = new FormData(form)
        onAction({ type: "add", label: String(data.get("label") ?? ""), ...(data.get("weekly") ? { every: "week" as const } : {}) })
        form.reset()
        setOpen(false)
      }}
    >
      <label htmlFor={id}>New goal</label>
      <input id={id} name="label" maxLength={80} placeholder="Water the plant" autoFocus />
      <label className="raven-panel__check">
        <input type="checkbox" name="weekly" /> Once a week
      </label>
      <button type="submit">Add goal</button>
      <button type="button" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  )
}

/** Finished goals, as small footnotes under the list in the order they were logged. */
function DoneToday({ voyage, onAction, tokens = true }: { tokens?: boolean } & RavenPanelProps) {
  const week = weekStart(voyage.day)
  const notes = voyage.completed.flatMap((done) => {
    const goal = voyage.goals.find((g) => g.id === done.goal)
    if (!goal || (done.day !== voyage.day && !(goal.every === "week" && weekStart(done.day) === week))) return []
    return [{ done, goal }]
  })
  const groups = [
    { id: "raven-done", title: "Done today", notes: notes.filter((n) => n.done.day === voyage.day) },
    { id: "raven-done-week", title: "Done earlier this week", notes: notes.filter((n) => n.done.day !== voyage.day) },
  ].filter((g) => g.notes.length)
  if (!groups.length) return null
  return (
    <div className="raven-panel__done">
      {groups.map((g) => (
        <div key={g.id}>
          <h4 id={g.id}>{g.title}</h4>
          <ul aria-labelledby={g.id}>
            {g.notes.map(({ done, goal }) => (
              <Footnote tokens={tokens} key={done.occurrence} voyage={voyage} goal={goal} done={done} onAction={onAction} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/** One finished goal and its reward on a single line. Tapping it shows its star rank and "Take off the list". */
function Footnote({ voyage, goal, done, onAction, tokens }: RavenPanelProps & { goal: Goal; done: Completion; tokens: boolean }) {
  const [open, setOpen] = useState(false)
  const label = labelFor(goal)
  const { stars, silver } = rewardFor(voyage, done.occurrence)
  const colour = done.gold ? "gold" : "green"
  return (
    <li>
      <button type="button" className="raven-panel__note" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <span aria-hidden="true">✓ </span>
          {label}
        </span>{" "}
        <span className="raven-panel__earned">
          {stars.length > 0 ? (
            <span>
              <span className={`raven-star raven-star--${colour}${rankClass(done.rank)}`} aria-hidden="true">
                ★
              </span>{" "}
              {stars.length === 1 ? `${STAR_NAME[colour]} Star` : `${stars.length} ${STAR_NAME[colour]} Stars`}
            </span>
          ) : (
            <span>{done.gold ? "Logged · Gold" : "Logged"}</span>
          )}{" "}
          {done.rank && <span>{rankLabel(done.rank)} </span>}
          {silver && (
            <span>
              <span className="raven-star raven-star--silver" aria-hidden="true">
                ★
              </span>{" "}
              Silver Star{tokens && " · 1 demo token, no value"}
            </span>
          )}
        </span>
      </button>
      {open && (
        <div className="raven-panel__row" role="group" aria-label={`Arrange ${label}`}>
          <RankPicker goal={goal} onAction={onAction} />
          <button type="button" onClick={() => onAction({ type: "remove", id: goal.id })}>
            Take off the list
          </button>
        </div>
      )}
    </li>
  )
}

/** Three stars, filled up to the rank. Decorative: the words beside it carry the meaning. */
function RankStars({ rank }: { rank: Rank | null }) {
  return (
    <span className="raven-rank" aria-hidden="true">
      {RANKS.map((r) => (
        <span key={r.rank} className={rank && r.rank <= rank ? "raven-rank__on" : undefined}>
          {rank && r.rank <= rank ? "★" : "☆"}
        </span>
      ))}
    </span>
  )
}

/**
 * A goal's star rank, and the little popup that says how and why to set it.
 * It only opens when the player asks, so it never sits between them and a tick.
 */
function RankPicker({ goal, onAction }: { goal: Goal } & Pick<RavenPanelProps, "onAction">) {
  const [open, setOpen] = useState(false)
  const rank = goal.rank ?? null
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Rank: <RankStars rank={rank} /> <span className={rank ? undefined : "raven-visually-hidden"}>{rank ? rankLabel(rank) : "not set"}</span>
      </button>
      {open && <RankPopup goal={goal} rank={rank} onAction={onAction} onClose={() => setOpen(false)} />}
    </>
  )
}

function RankPopup({ goal, rank, onAction, onClose }: { goal: Goal; rank: Rank | null; onClose: () => void } & Pick<RavenPanelProps, "onAction">) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal()
  }, [])
  // Closing the element itself first hands focus back to the Rank button.
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  const pick = (next: Rank | null) => {
    onAction({ type: "rank", id: goal.id, rank: next })
    close()
  }
  return (
    <dialog
      ref={dialog}
      className="raven-rank__popup"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-why`}
      onClose={onClose}
      // Escape closes the popup only; aboard, the same key would leave the ship.
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="raven-rank__body">
        <h3 id={`${id}-title`}>How hard is this for you?</h3>
        <p>
          <strong>{labelFor(goal)}</strong>
        </p>
        <div id={`${id}-why`}>
          <p>
            <strong>How:</strong> pick the stars that fit today. Change them whenever you like, before or after you’ve done it.
          </p>
          <p>
            <strong>Why:</strong> only you know what a job takes. Harder ones shine bigger on your chart, and you can look back and see what got easier. A rank never changes how many stars you earn.
          </p>
        </div>
        <div className="raven-rank__choices" role="group" aria-label="Star rank">
          {RANKS.map((r) => (
            <button key={r.rank} type="button" aria-pressed={rank === r.rank} onClick={() => pick(r.rank)}>
              <RankStars rank={r.rank} /> {r.label}
            </button>
          ))}
        </div>
        <div className="raven-panel__row">
          {rank && (
            <button type="button" onClick={() => pick(null)}>
              Clear rank
            </button>
          )}
          <button type="button" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  )
}

interface GoalControlsProps extends RavenPanelProps {
  goal: Goal
  /** The open goals either side on the whole list. Moving steps past any finished goals in between. */
  above?: Goal
  below?: Goal
  full?: boolean
}

function GoalControls({ voyage, goal, above, below, full, onAction }: GoalControlsProps) {
  const [mode, setMode] = useState<"idle" | "edit" | "split">("idle")
  const label = labelFor(goal)
  const steps = goal.steps ?? []
  const inputId = useId()

  const submitEdit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    onAction({ type: "edit", id: goal.id, label: String(new FormData(e.currentTarget).get("label") ?? "") })
    setMode("idle")
  }
  const submitSplit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const list = String(new FormData(e.currentTarget).get("steps") ?? "")
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (list.length) onAction({ type: "split", id: goal.id, steps: list })
    setMode("idle")
  }

  const toggle = (m: "edit" | "split"): ReactNode => (
    <button type="button" aria-expanded={mode === m} onClick={() => setMode(mode === m ? "idle" : m)}>
      {m === "edit" ? "Rename" : "Split into small jobs"}
    </button>
  )

  return (
    <div className="raven-panel__goal">
      {goal.every === "week" && <p className="raven-panel__giver">Once this week, any day you like</p>}
      {steps.length ? (
        <fieldset className="raven-panel__steps">
          <legend>{label}</legend>
          {steps.map((s) =>
            isStepDone(voyage, goal, s) ? (
              <p key={s}>
                <span aria-hidden="true">✓ </span>
                {s} <span className="raven-visually-hidden">done</span>
              </p>
            ) : (
              <button key={s} type="button" className="raven-panel__primary" onClick={() => onAction({ type: "finish", id: s })}>
                {s}
              </button>
            ),
          )}
        </fieldset>
      ) : (
        <button type="button" className="raven-panel__primary" onClick={() => onAction({ type: "finish", id: goal.id })}>
          {label}
        </button>
      )}

      <div className="raven-panel__row" role="group" aria-label={`Change ${label}`}>
        {ROUTES.filter((r) => r.route !== goal.route).map((r) => (
          <button key={r.route} type="button" onClick={() => onAction({ type: "replace", id: goal.id, route: r.route })}>
            {r.label}
          </button>
        ))}
        {goal.route && (
          <button type="button" onClick={() => onAction({ type: "replace", id: goal.id, route: null })}>
            Back to the usual
          </button>
        )}
        <button type="button" onClick={() => onAction({ type: "defer", id: goal.id })}>
          Later
        </button>
        <RankPicker goal={goal} onAction={onAction} />
        {!full && !steps.length && toggle("split")}
      </div>

      {full && (
        <div className="raven-panel__row" role="group" aria-label={`Arrange ${label}`}>
          <button type="button" disabled={!above} onClick={() => above && onAction({ type: "reorder", id: goal.id, to: voyage.goals.indexOf(above) })}>
            Move up
          </button>
          <button
            type="button"
            disabled={!below}
            onClick={() => below && onAction({ type: "reorder", id: goal.id, to: voyage.goals.indexOf(below) })}
          >
            Move down
          </button>
          <button type="button" onClick={() => onAction({ type: "repeat", id: goal.id, every: goal.every === "week" ? "day" : "week" })}>
            {goal.every === "week" ? "Make it daily" : "Make it weekly"}
          </button>
          {toggle("edit")}
          {!steps.length && toggle("split")}
          <button type="button" onClick={() => onAction({ type: "remove", id: goal.id })}>
            Take off the list
          </button>
        </div>
      )}

      {mode === "edit" && (
        <form onSubmit={submitEdit} className="raven-panel__row">
          <label htmlFor={inputId}>New wording</label>
          <input id={inputId} name="label" defaultValue={goal.label ?? ""} placeholder={label} autoFocus />
          <button type="submit">Save wording</button>
        </form>
      )}
      {mode === "split" && (
        <form onSubmit={submitSplit} className="raven-panel__row">
          <label htmlFor={inputId}>Small jobs, separated by commas</label>
          <input id={inputId} name="steps" placeholder="Wash one cup, Wipe the bench" autoFocus />
          <button type="submit">Save small jobs</button>
        </form>
      )}
    </div>
  )
}
