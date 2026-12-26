/**
 * The Raven · the player's own sky in the ship log: naming a constellation
 * with Captain Otto, the legends, the stars in each, and the one light each
 * can pass on. Nothing here is ever needed, and nothing asks twice.
 */
import { useId, useState, type FormEvent } from "react"
import { areaAbout, constellations, huntHint, type Constellation } from "../../../lib/raven/constellations"
import type { Legend } from "../../../lib/raven/legends"
import { LIGHT_LINES, crewmateName, type Crewmate } from "../../../lib/raven/lights"
import { usePrefs } from "../../../lib/raven/prefs"
import { DAYS_PER_CONSTELLATION, MAX_LIGHT_LINE, MAX_SKY_NAME, SILVERS_PER_CONSTELLATION, canReceiveLight, skyProgress } from "../../../lib/raven/sky"
import { starBook, starCount } from "../../../lib/raven/starBook"
import type { RavenPanelProps, Voyage } from "../../../lib/raven/voyage"
import { Speaker } from "./CrewLine"

type OnAction = RavenPanelProps["onAction"]

/** A constellation's seven stars, joined up. Decoration: its name is always beside it. */
function SkyShape({ legend }: { legend: Legend }) {
  const at = ([x, y]: readonly [number, number]) => `${x},${10 - y}`
  return (
    <svg className="raven-sky__shape" viewBox="-1 -1 12 12" aria-hidden="true">
      {legend.lines.map((path, i) => (
        <polyline key={i} points={path.map((p) => at(legend.points[p])).join(" ")} />
      ))}
      {legend.points.map(([x, y], i) => (
        <circle key={i} cx={x} cy={10 - y} r={0.42} />
      ))}
    </svg>
  )
}

function NameForm({ label, button, initial = "", onName }: { label: string; button: string; initial?: string; onName: (name: string) => void }) {
  const id = useId()
  const [text, setText] = useState(initial)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) onName(text)
  }
  return (
    <form className="raven-panel__row" onSubmit={submit}>
      <label htmlFor={id}>{label}</label>
      <input id={id} value={text} maxLength={MAX_SKY_NAME} onChange={(e) => setText(e.target.value)} />
      <button type="submit" disabled={!text.trim() || text.trim() === initial}>
        {button}
      </button>
    </form>
  )
}

/** A new constellation waits here for a name, for as long as it takes. */
export function NameSky({ constellation: c, onAction }: { constellation: Constellation; onAction: OnAction }) {
  const [prefs] = usePrefs()
  const name = (text: string, legend: Legend) => onAction({ type: "nameConstellation", until: c.until, name: text, legend: legend.id })
  return (
    <section aria-labelledby="raven-name-sky" className="raven-panel__card raven-panel__card--sky">
      <h3 id="raven-name-sky">A constellation of your own</h3>
      <p>Most of its stars came from {areaAbout(c.area)}. What shall we call it?</p>
      {prefs.dialogue && (
        <ul className="raven-panel__lines" aria-label="What Captain Otto says">
          <Speaker line={{ speaker: "Captain Otto", text: "Here’s what I can see in it. Squint with me." }} motion={prefs.motion} />
        </ul>
      )}
      <div className="raven-sky__ideas" role="group" aria-label="Captain Otto’s ideas">
        {c.ideas.map((idea) => (
          <button key={idea.legend.id} type="button" onClick={() => name(idea.name, idea.legend)}>
            <SkyShape legend={idea.legend} />
            {idea.name}
          </button>
        ))}
      </div>
      <NameForm label="Or a name of your own" button="Call it that" onName={(text) => name(text, c.ideas[0].legend)} />
      <p className="raven-panel__giver">No hurry. You can change the name later, and only you ever see it.</p>
    </section>
  )
}

/** The stars a constellation is made of, by day. */
function ItsStars({ c, voyage }: { c: Constellation; voyage: Voyage }) {
  const byDay = new Map<string, string[]>()
  for (const e of starBook({ ...voyage, stars: c.stars }).flatMap((p) => p.entries)) {
    if (!e.day) continue
    byDay.set(e.day, [...(byDay.get(e.day) ?? []), e.step ? `${e.label} (${e.step})` : e.label])
  }
  return (
    <ul className="raven-book__entries">
      {[...byDay.keys()].sort().map((day) => (
        <li key={day}>
          <strong>{day}</strong> <span className="raven-panel__giver">{byDay.get(day)!.join(", ")}</span>
        </li>
      ))}
    </ul>
  )
}

/** Pass this constellation's one light to one person. Folded away: it is an offer, not a request. */
function PassLight({ c, voyage, crewmates, onAction }: { c: Constellation; voyage: Voyage; crewmates: readonly Crewmate[]; onAction: OnAction }) {
  const id = useId()
  const [to, setTo] = useState<string | null>(null)
  const [line, setLine] = useState("")
  if (c.light) {
    return (
      <p className="raven-panel__giver">
        Its light went to {crewmateName(c.light.to)} on {c.light.day}: “{c.light.line}”
      </p>
    )
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (to && line.trim()) onAction({ type: "sendLight", until: c.until, to, line })
  }
  return (
    <details className="raven-panel__more">
      <summary>Pass on a light</summary>
      <p className="raven-panel__giver">
        If you’d like to. A small lantern appears in one person’s cabin with your line on it. They see the line and your name, and nothing about your goals or your
        sky. They don’t have to answer.
      </p>
      <form onSubmit={submit}>
        <div className="raven-panel__row" role="group" aria-label="Who is it for?">
          {crewmates.map((m) => {
            const free = canReceiveLight(voyage, m.id)
            return (
              <button key={m.id} type="button" disabled={!free} aria-pressed={to === m.id} onClick={() => setTo(m.id)}>
                {m.name}
                {free ? "" : " has one from you this week"}
              </button>
            )
          })}
        </div>
        <div className="raven-sky__lines" role="group" aria-label="Lines to pick from">
          {LIGHT_LINES.map((l) => (
            <button key={l} type="button" aria-pressed={line === l} onClick={() => setLine(l)}>
              {l}
            </button>
          ))}
        </div>
        <div className="raven-panel__row">
          <label htmlFor={id}>Or write your own</label>
          <input id={id} value={line} maxLength={MAX_LIGHT_LINE} onChange={(e) => setLine(e.target.value)} />
        </div>
        <button type="submit" disabled={!to || !line.trim()}>
          Pass it on
        </button>
      </form>
      <p className="raven-panel__giver">For now these are pretend crewmates, and the light stays in this browser.</p>
    </details>
  )
}

function OneConstellation({ c, voyage, crewmates, onAction, standalone }: { standalone?: boolean; c: Constellation; voyage: Voyage; crewmates?: readonly Crewmate[]; onAction: OnAction }) {
  const [prefs] = usePrefs()
  const [open, setOpen] = useState(false)
  const hint = huntHint(c)
  return (
    <li>
      <details className="raven-panel__more" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <SkyShape legend={c.told} />
          <span>
            {c.title}
            {!c.name && " (not named yet)"}
            <span className="raven-panel__giver"> · {c.day}</span>
          </span>
        </summary>
        {open && (
          <>
            {prefs.dialogue && (
              <ul className="raven-panel__lines" aria-label={`The story of ${c.title}`}>
                {[...c.told.story, ...(standalone ? [] : [hint.line])].map((l) => (
                  <Speaker key={l.text} line={l} motion={prefs.motion} />
                ))}
              </ul>
            )}
            <p>
              {starCount(c.stars.length)}, mostly from {areaAbout(c.area)}.{standalone ? "" : ` Its hint for the star hunt in Swarm Space: look for ${hint.figure}.`}
            </p>
            <details className="raven-panel__more">
              <summary>The stars in it</summary>
              <ItsStars c={c} voyage={voyage} />
            </details>
            {c.name && <NameForm key={c.name} label="Change its name" button="Rename" initial={c.name} onName={(name) => onAction({ type: "nameConstellation", until: c.until, name })} />}
            {crewmates && crewmates.length > 0 && <PassLight c={c} voyage={voyage} crewmates={crewmates} onAction={onAction} />}
          </>
        )}
      </details>
    </li>
  )
}

/** Where the next one has got to. Says what is there, never what is missing. */
function gathering(v: Voyage): string {
  const { silvers, days } = skyProgress(v)
  const rule = `${SILVERS_PER_CONSTELLATION} Silver Stars from ${DAYS_PER_CONSTELLATION} different days join up into a constellation. The days don’t need to be in a row, and it waits as long as it takes.`
  if (!silvers) return rule
  return `${silvers} Silver ${silvers === 1 ? "Star" : "Stars"} from ${days} different ${days === 1 ? "day" : "days"} so far. ${rule}`
}

export function SkyCard({ voyage, onAction, crewmates, standalone }: {
  /** The self-care app: no hints for the star hunt in Swarm Space. */
  standalone?: boolean
  voyage: Voyage; onAction: OnAction; crewmates?: readonly Crewmate[] }) {
  const sky = constellations(voyage)
  const lanterns = voyage.lanterns ?? []
  return (
    <section aria-labelledby="raven-sky" className="raven-panel__card raven-panel__card--sky">
      <h3 id="raven-sky">Your sky</h3>
      {sky.length > 0 && (
        <ul className="raven-sky__list" aria-label="Your constellations">
          {[...sky].reverse().map((c) => (
            <OneConstellation key={c.until} c={c} voyage={voyage} crewmates={crewmates} onAction={onAction} standalone={standalone} />
          ))}
        </ul>
      )}
      <p className="raven-panel__giver">{gathering(voyage)}</p>
      {lanterns.length > 0 && (
        <>
          <h4>Lanterns in your cabin</h4>
          <ul className="raven-sky__list" aria-label="Lanterns in your cabin">
            {[...lanterns].reverse().map((l) => (
              <li key={l.id} className="raven-panel__row raven-panel__row--split">
                <span>
                  “{l.line}” <span className="raven-panel__giver">{l.from}</span>
                </span>
                <button type="button" onClick={() => onAction({ type: "stowLantern", id: l.id })} aria-label={`Put away the lantern from ${l.from}`}>
                  Put away
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
