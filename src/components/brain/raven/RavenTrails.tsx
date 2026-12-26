/**
 * The Raven · Voyage 2 in the self-care app: “What would you like?”, the
 * crew's trails, living sigils and the special star editions. The rules and
 * words are in intentions.ts, trails.ts, sigils.ts and starBook.ts.
 */
import { useEffect, useRef, useState } from "react"
import { INTENTIONS, type Intention, type Way } from "../../../lib/raven/intentions"
import { usePrefs } from "../../../lib/raven/prefs"
import { LIFE_AREAS, catalogueQuest, type CatalogueQuest } from "../../../lib/raven/questCatalogue"
import { SIGIL_DAYS, SIGIL_LINES, sigils } from "../../../lib/raven/sigils"
import type { Edition } from "../../../lib/raven/starBook"
import { trailStates } from "../../../lib/raven/trails"
import { MAX_GOALS, type Rank, type RavenPanelProps, type StarColour, type Voyage } from "../../../lib/raven/voyage"
import { Speaker } from "./CrewLine"
import { CrewPortrait } from "./CrewPortrait"

/** One star as it looks: its colour, its size for the rank, and the edition its giver makes. */
export function StarMark({ colour, rank, edition }: { colour: StarColour; rank?: Rank | null; edition?: Edition | null }) {
  return (
    <span className={`raven-star raven-star--${edition?.id ?? colour}${rank ? ` raven-star--rank${rank}` : ""}`} aria-hidden="true">
      {edition?.id === "paw" ? <Paw /> : edition ? `${edition.mark}\uFE0E` : "★"}
    </span>
  )
}

/** Drawn, because a paw emoji can't be made green. */
const Paw = () => (
  <svg viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 12c-3.5 0-6 3-6 5.5 0 2 1.5 3 3 3 1.2 0 2-.5 3-.5s1.8.5 3 .5c1.5 0 3-1 3-3 0-2.5-2.5-5.5-6-5.5z" />
    <ellipse cx="4.5" cy="11" rx="2" ry="2.7" />
    <ellipse cx="9" cy="6" rx="2.1" ry="2.9" />
    <ellipse cx="15" cy="6" rx="2.1" ry="2.9" />
    <ellipse cx="19.5" cy="11" rx="2" ry="2.7" />
  </svg>
)

/** What the player wants, then two ways to it. The answer is only held here, and gone when the page is left. */
export function WhereTo({ voyage, onAction, motion, onCare }: RavenPanelProps & { motion: boolean; onCare: () => void }) {
  const [want, setWant] = useState<Intention | null>(null)
  const [way, setWay] = useState<Way | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)
  // The buttons change under the finger, so keyboard and screen reader users are taken to the new ones.
  useEffect(() => {
    if (moved.current) heading.current?.focus({ preventScroll: true })
    moved.current = true
  }, [want, way])
  const quest = way?.quest ? catalogueQuest(way.quest) : undefined
  const onList = quest && voyage.goals.some((g) => g.id === quest.id)
  return (
    <section aria-labelledby="raven-where" className="raven-panel__card">
      <h3 id="raven-where" ref={heading} tabIndex={-1}>
        {way ? way.label : want ? want.label : "What would you like?"}
      </h3>
      {way ? (
        <>
          <ul className="raven-panel__lines" aria-label="What the crew says">
            {way.lines.map((l) => (
              <Speaker key={l.text} line={l} motion={motion} />
            ))}
          </ul>
          <div className="raven-panel__row">
            {quest &&
              (onList ? (
                <p>“{quest.label}” is on your list.</p>
              ) : (
                <button type="button" disabled={voyage.goals.length >= MAX_GOALS} onClick={() => onAction({ type: "acceptQuest", id: quest.id })}>
                  Add “{quest.label}” to my list
                </button>
              ))}
            {way.care && (
              <button type="button" onClick={onCare}>
                {way.care}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setWay(null)
                setWant(null)
              }}
            >
              That’s enough, thanks
            </button>
          </div>
        </>
      ) : want ? (
        <div className="raven-where" role="group" aria-label="Two ways to go">
          {want.ways.map((w) => (
            <button key={w.label} type="button" onClick={() => setWay(w)}>
              {w.label} <span className="raven-panel__giver">{w.kind === "quiet" ? "The quiet way" : "The livelier way"}</span>
            </button>
          ))}
          <button type="button" onClick={() => setWant(null)}>
            Something else
          </button>
        </div>
      ) : (
        <>
          <div className="raven-where" role="group" aria-label="What would you like?">
            {INTENTIONS.map((i) => (
              <button key={i.id} type="button" onClick={() => setWant(i)}>
                {i.label}
              </button>
            ))}
          </div>
          <p className="raven-panel__giver">Pick one, or none. What you choose isn’t kept.</p>
        </>
      )}
    </section>
  )
}

/** A job from the crew for each part of life, open from the first day. */
export function Trails({ voyage, onAction }: RavenPanelProps) {
  const [open, setOpen] = useState<string | null>(null)
  const trails = trailStates(voyage)
  const chosen = trails.find((t) => t.quest.id === open)
  return (
    <details className="raven-panel__more raven-trails">
      <summary>Ideas from the crew</summary>
      <p className="raven-panel__giver">A job for each part of life. Every one can be made smaller or bigger once it’s on your list.</p>
      <div className="raven-where raven-where--small" role="group" aria-label="Parts of life">
        {trails.map(({ trail, quest, accepted }) => (
          <button key={quest.id} type="button" aria-pressed={open === quest.id} onClick={() => setOpen(open === quest.id ? null : quest.id)}>
            <span aria-hidden="true">{trail.icon}</span> {trail.title}
            {accepted && <span className="raven-panel__giver">On your list</span>}
          </button>
        ))}
      </div>
      {chosen &&
        (chosen.accepted ? (
          <p role="status">“{chosen.quest.label}” is on your list.</p>
        ) : (
          <QuestOffers offers={[chosen]} unit="keepsake" voyage={voyage} onAction={onAction} />
        ))}
    </details>
  )
}

/** One mark for each part of life, a line at a time. */
export function Sigils({ voyage }: { voyage: Voyage }) {
  const marks = sigils(voyage)
  return (
    <section aria-labelledby="raven-sigils" className="raven-panel__card">
      <h3 id="raven-sigils">Your marks</h3>
      <p className="raven-panel__giver">
        {marks.length
          ? "Each part of life draws its own mark, a line at a time, on different days. Lines never fade, and a mark with one line is as much yours as a full one."
          : "Each part of life draws its own mark here, a line at a time. The first line comes with the first thing you do."}
      </p>
      {marks.length > 0 && (
        <ul className="raven-sigils" aria-label="Your marks">
          {marks.map((m) => (
            <li key={m.chart.id} data-lines={m.lines}>
              <svg viewBox="0 0 24 24" aria-hidden="true" className={m.today ? "raven-sigils__today" : undefined}>
                {SIGIL_LINES[m.chart.id as keyof typeof SIGIL_LINES].slice(0, m.lines).map((d) => (
                  <path key={d} d={d} />
                ))}
              </svg>
              <strong>{m.chart.title}</strong>
              <span className="raven-panel__giver">
                {m.lines === SIGIL_DAYS.length ? "Finished, and still yours" : `${m.lines} ${m.lines === 1 ? "line" : "lines"}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The crew's optional jobs with a button to add each to the list. Shared by chapters and rooms. */
export function QuestOffers({ offers, unit, voyage, onAction }: { offers: { quest: CatalogueQuest; found: boolean }[]; unit: string } & RavenPanelProps) {
  const [prefs] = usePrefs()
  const full = voyage.goals.length >= MAX_GOALS
  return (
    <>
      <h4>The crew’s jobs</h4>
      <p className="raven-panel__giver">Optional. Take on one, a few or none. A job you add stays on your list until you take it off.</p>
      <ul className="raven-panel__offers" aria-label="Jobs the crew offer">
        {offers.map(({ quest, found: done }) => (
          <li key={quest.id} className="raven-panel__crew">
            <CrewPortrait who={quest.giver} size={2.5} motion={prefs.motion} />
            <div>
              <p className="raven-panel__giver">
                From {quest.giver} · {LIFE_AREAS[quest.area]}
                {done ? ` · ${unit} found` : ""}
              </p>
              {prefs.dialogue && quest.ask.map((l) => <p key={l.text} className="raven-panel__say">{l.text}</p>)}
              <button type="button" disabled={full} onClick={() => onAction({ type: "acceptQuest", id: quest.id })}>
                Add “{quest.label}” to my list
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
