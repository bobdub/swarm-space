/**
 * The Raven · company in the ship log (Voyage 3).
 *
 * `CompanyNow` sits below the next task and only appears when something is
 * happening: an invitation, the ten minutes, or how one ended. `CompanyCard`
 * is where the player sets a signal and sees who is around. Neither ever
 * shows one player's goals to another, or says that somebody was missed.
 */
import { useId, useState, type FormEvent, type ReactNode } from "react"
import {
  COMPANY_MINUTES,
  INVITE_MINUTES,
  MAX_STAR_LINE,
  NIGHT_LINES,
  SIGNALS,
  STAR_LINES,
  TIME_LINE,
  TOGETHER_LINES,
  companyBook,
  companyKept,
  friendStars,
  isBlocked,
  mySignal,
  nightOutOpen,
  signalLabel,
  type InviteKind,
  type Shown,
  type Signal,
} from "../../../lib/raven/company"
import type { Aftermath } from "../../../lib/raven/companyDesk"
import { constellations, huntHint } from "../../../lib/raven/constellations"
import { usePrefs } from "../../../lib/raven/prefs"
import { progress } from "../../../lib/raven/rewards"
import type { CompanyControls } from "../../../lib/raven/useCompany"
import type { RavenPanelProps, Voyage } from "../../../lib/raven/voyage"
import { Speaker } from "./CrewLine"

interface Props {
  voyage: Voyage
  company: CompanyControls
}

/** Company opens with the first Silver Star. */
export const friendsShown = (v: Voyage) => progress(v).milestones > 0

const shownText = (s: Shown) => `${signalLabel(s.signal)}${s.noAdvice ? " · No advice, please" : ""}`

const INVITED: Record<InviteKind, (name: string) => string> = {
  offer: (name) => `${name} is offering you ten quiet minutes. You’d each get on with something of your own.`,
  ask: (name) => `${name} would like ten quiet minutes of company. You’d each get on with something of your own.`,
  stars: (name) => `${name} is going out to look at the stars, and would like you to come.`,
}

const AFTER: Record<Aftermath["how"], (name: string) => string> = {
  me: (name) => `You’ve closed the channel. ${name} only sees that it closed.`,
  them: (name) => `${name} has headed off. That’s allowed, and it’s nothing you did.`,
  lost: (name) => `The channel to ${name} went quiet. Connections do that.`,
  no: (name) => `${name} says not today. That’s a good answer too.`,
  unanswered: (name) => `No answer from ${name} this time. It doesn’t mean anything.`,
}

/** Send one free star, with a line if the player likes. */
function StarForm({ to, name, company }: { to: string; name: string; company: CompanyControls }) {
  const id = useId()
  const [line, setLine] = useState("")
  const [sent, setSent] = useState(false)
  if (sent) return <p className="raven-panel__giver">Your star is on its way to {name}. They don’t have to answer.</p>
  if (!company.desk.canSendStar(to)) return null
  const submit = (e: FormEvent) => {
    e.preventDefault()
    company.desk.sendStar(to, line)
    setSent(true)
  }
  return (
    <details className="raven-panel__more">
      <summary>Send {name} a star</summary>
      <form onSubmit={submit}>
        <div className="raven-sky__lines" role="group" aria-label="Lines to pick from">
          {STAR_LINES.map((l) => (
            <button key={l} type="button" aria-pressed={line === l} onClick={() => setLine(line === l ? "" : l)}>
              {l}
            </button>
          ))}
        </div>
        <div className="raven-panel__row">
          <label htmlFor={id}>Or your own words, or none</label>
          <input id={id} value={line} maxLength={MAX_STAR_LINE} onChange={(e) => setLine(e.target.value)} />
        </div>
        <button type="submit">Send the star</button>
      </form>
      <p className="raven-panel__giver">It’s free, and it earns nobody anything. {name} sees your line and your name.</p>
    </details>
  )
}

/** An invitation, the ten minutes, or how one ended. Nothing at all the rest of the time. */
export function CompanyNow({ voyage, company }: Props) {
  const [prefs] = usePrefs()
  const { live, desk, nameOf } = company
  const { sent, got, together, after } = live
  const book = companyBook(voyage)

  let body: ReactNode = null
  let news = ""
  if (together) {
    const name = nameOf(together.who)
    const night = together.kind === "stars"
    const set = night ? NIGHT_LINES : TOGETHER_LINES
    const nth = book.log.filter((e) => e.outcome === "joined" && (e.kind === "stars") === night).length
    const lines = together.timeUp ? [TIME_LINE] : set[Math.max(0, nth - 1) % set.length]
    const theirs = live.people[together.who]
    const title = night ? `Out under the stars with ${name}` : `Quiet company with ${name}`
    news = together.timeUp ? `${title}. The ten minutes are up.` : title
    body = (
      <>
        <h3>{title}</h3>
        {prefs.dialogue && (
          <ul className="raven-panel__lines" aria-label="What the crew says">
            {lines.map((l) => (
              <Speaker key={l.text} line={l} motion={prefs.motion} />
            ))}
          </ul>
        )}
        <p>
          {night
            ? "The real sky is in Swarm Space, above the village after dark. The Cat, the Dragon, the Pirate Ship and the Flask only count once you’ve spotted them there yourself."
            : together.timeUp
              ? "The ten minutes are up. The channel stays open until one of you closes it."
              : `You’re each doing something of your own for ${COMPANY_MINUTES} minutes. ${name} can’t see what, and can’t see your list.`}
        </p>
        {theirs?.noAdvice && <p>{name} has asked for no advice.</p>}
        {together.timeUp && <StarForm to={together.who} name={name} company={company} />}
        <div className="raven-panel__row">
          <button type="button" onClick={desk.leave}>
            {night ? "Head back in" : "Close the channel"}
          </button>
          <button type="button" onClick={() => desk.block(together.who)}>
            Leave and block {name}
          </button>
        </div>
        <p className="raven-panel__giver">
          Either of you can go at any time, without saying why. You’re company for each other, not carers. If things are too much for either of you, “Talk to a real
          person” is just above.
        </p>
      </>
    )
  } else if (got.length) {
    news = got.map((i) => INVITED[i.kind](nameOf(i.who))).join(" ")
    body = (
      <>
        <h3>Someone’s at the door</h3>
        {got.map((i) => {
          const name = nameOf(i.who)
          return (
            <div key={i.id} role="group" aria-label={`Invitation from ${name}`}>
              <p>{INVITED[i.kind](name)}</p>
              {live.people[i.who]?.noAdvice && <p>{name} has asked for no advice.</p>}
              <div className="raven-panel__row">
                <button type="button" onClick={() => desk.answer(i.id, true)}>
                  Yes, come in
                </button>
                <button type="button" onClick={() => desk.answer(i.id, false)}>
                  Not today
                </button>
                <button type="button" onClick={() => desk.block(i.who)}>
                  Block {name}
                </button>
              </div>
            </div>
          )
        })}
        <p className="raven-panel__giver">Yes and “not today” count the same. If you leave it, it goes away by itself in {INVITE_MINUTES} minutes, and they can’t ask again today.</p>
      </>
    )
  } else if (sent) {
    const name = nameOf(sent.who)
    news = `Waiting for ${name}`
    body = (
      <>
        <h3>Waiting for {name}</h3>
        <p>They can say yes, not today, or nothing. If there’s no answer in {INVITE_MINUTES} minutes, it goes away by itself.</p>
        <button type="button" onClick={desk.withdraw}>
          Never mind
        </button>
      </>
    )
  } else if (after) {
    const name = nameOf(after.who)
    news = AFTER[after.how](name)
    body = (
      <>
        <h3>Company</h3>
        <p>{AFTER[after.how](name)}</p>
        {after.how !== "no" && after.how !== "unanswered" && <StarForm to={after.who} name={name} company={company} />}
        <button type="button" onClick={desk.dismiss}>
          Okay
        </button>
      </>
    )
  }

  return (
    <>
      <p role="status" aria-live="polite" className="raven-visually-hidden">
        {news}
      </p>
      {body && (
        <section aria-label="Company now" className="raven-panel__card raven-panel__card--company">
          {body}
        </section>
      )}
    </>
  )
}

/** Set a signal for today, and see who is around. */
export function CompanyCard({ voyage, company, onAction }: Props & Pick<RavenPanelProps, "onAction">) {
  const [prefs] = usePrefs()
  const { live, desk, nameOf } = company
  const mine = mySignal(voyage)
  const set = (shown: Shown | null) => onAction({ type: "company", change: { do: "signal", shown } })
  const pick = (signal: Signal) => set(mine?.signal === signal ? null : { signal, noAdvice: signal !== "quiet" && !!mine?.noAdvice })
  const people = Object.keys(live.people).filter((who) => !isBlocked(voyage, who)).sort()
  const kept = companyKept(voyage)
  const stars = friendStars(voyage)
  const { blocked } = companyBook(voyage)
  return (
    <section aria-labelledby="raven-company" className="raven-panel__card raven-panel__card--company">
      <h3 id="raven-company">Company</h3>
      {prefs.dialogue && (
        <ul className="raven-panel__lines" aria-label="What Mike says">
          <Speaker line={{ speaker: "Mike", text: "Some things are easier with someone else in the room. They don’t have to do anything. That’s, like, the whole trick." }} motion={prefs.motion} />
        </ul>
      )}

      <h4>Your signal for today</h4>
      <div className="raven-panel__row" role="group" aria-label="Your signal for today">
        {SIGNALS.map((s) => (
          <button key={s.signal} type="button" aria-pressed={mine?.signal === s.signal} onClick={() => pick(s.signal)}>
            {s.label}
          </button>
        ))}
        {mine && mine.signal !== "quiet" && (
          <button type="button" aria-pressed={mine.noAdvice} onClick={() => set({ ...mine, noAdvice: !mine.noAdvice })}>
            No advice
          </button>
        )}
      </div>
      <p className="raven-panel__giver">
        {mine ? SIGNALS.find((s) => s.signal === mine.signal)!.about : "You have no signal on, so nobody can ask you anything."} People you know see your signal and your name,
        and never your list. It switches off by itself when the day ends.
      </p>

      <h4>Who’s around</h4>
      {people.length === 0 && <p>Nobody you know is here just now.</p>}
      <ul className="raven-company__people">
        {people.map((who) => {
          const shown = live.people[who]
          const name = nameOf(who)
          return (
            <li key={who}>
              <p>
                <strong>{name}</strong> <span className="raven-panel__giver">{shown ? shownText(shown) : "No signal"}</span>
              </p>
              <div className="raven-panel__row" role="group" aria-label={name}>
                {desk.canInvite(who, "offer") && (
                  <button type="button" onClick={() => desk.invite(who, "offer")}>
                    Offer company
                  </button>
                )}
                {desk.canInvite(who, "ask") && (
                  <button type="button" onClick={() => desk.invite(who, "ask")}>
                    Ask for company
                  </button>
                )}
                {desk.canInvite(who, "stars") && (
                  <button type="button" onClick={() => desk.invite(who, "stars")}>
                    Ask out to see the stars
                  </button>
                )}
                <button type="button" onClick={() => desk.block(who)} aria-label={`Block ${name}`}>
                  Block
                </button>
              </div>
              <StarForm to={who} name={name} company={company} />
            </li>
          )
        })}
      </ul>
      <p className="raven-panel__giver">
        Asking, offering, saying yes and saying “not today” each bring the same star, one a day. After a no or no answer, the same person can’t be asked again until tomorrow.
      </p>
      {company.simulated && (
        <p className="raven-panel__giver">
          For now these are pretend crewmates who answer by themselves, and nothing leaves this browser. To play both sides, open the ship log in a second tab and add
          ?member=fern to its address.
        </p>
      )}

      {nightOutOpen(voyage) && <NightOut voyage={voyage} />}

      {stars.length > 0 && (
        <>
          <h4>Stars from friends</h4>
          <ul className="raven-sky__list" aria-label="Stars from friends">
            {stars.map((s) => (
              <li key={s.id} className="raven-panel__row raven-panel__row--split">
                <span>
                  <span className="raven-star raven-star--friend" aria-hidden="true">
                    ★
                  </span>{" "}
                  {s.line && `“${s.line}” `}
                  <span className="raven-panel__giver">
                    {s.name}, {s.day}
                  </span>
                </span>
                <button type="button" onClick={() => onAction({ type: "company", change: { do: "putAwayStar", id: s.id } })} aria-label={`Put away the star from ${s.name}`}>
                  Put away
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {kept.length > 0 && (
        <details className="raven-panel__more">
          <summary>Company you’ve kept</summary>
          <ul>
            {kept.map((e) => (
              <li key={e.id}>
                {nameOf(e.who)}, {e.day}
                {e.kind === "stars" ? ", out under the stars" : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
      {blocked.length > 0 && (
        <details className="raven-panel__more">
          <summary>People you’ve blocked</summary>
          <p className="raven-panel__giver">They can’t reach you or send you anything, and they aren’t told.</p>
          <ul className="raven-company__people">
            {blocked.map((who) => (
              <li key={who} className="raven-panel__row raven-panel__row--split">
                <span>{nameOf(who)}</span>
                <button type="button" onClick={() => desk.unblock(who)} aria-label={`Unblock ${nameOf(who)}`}>
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

/** Go out with the crew instead of a friend, or before asking one. */
function NightOut({ voyage }: { voyage: Voyage }) {
  const [prefs] = usePrefs()
  const [out, setOut] = useState(false)
  const sky = constellations(voyage)
  const hint = huntHint(sky[sky.length - 1])
  return (
    <>
      <h4>A night out under the stars</h4>
      <p>
        You’ve filled a chart, so there’s a night out going, whenever you like. Take the crew, or ask someone above whose signal is on. They’re only told that you’re going out to
        look at the stars.
      </p>
      {out ? (
        <>
          {prefs.dialogue && (
            <ul className="raven-panel__lines" aria-label="What the crew says outside">
              {[...NIGHT_LINES[(sky.length - 1) % NIGHT_LINES.length], hint.line].map((l) => (
                <Speaker key={l.text} line={l} motion={prefs.motion} />
              ))}
            </ul>
          )}
          <p>
            Look for {hint.figure}, above the village in Swarm Space after dark. It only counts there, once you’ve spotted it yourself.
          </p>
          <button type="button" onClick={() => setOut(false)}>
            Head back in
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setOut(true)}>
          Go out with the crew
        </button>
      )}
    </>
  )
}
