/**
 * The Raven · the Sick Bay, in the self-care app: the player's own health
 * notes, reminders, and a summary they can choose to take with them. The rules
 * are in sickBay.ts and the review behind them in docs/sick-bay-privacy.md.
 *
 * It opens folded shut on every visit, so nothing shows to someone glancing at
 * the page. Fields switch autocomplete off, so the browser doesn't keep a copy
 * of what was typed.
 */
import { useEffect, useId, useState, type FormEvent } from "react"
import {
  BOTHER,
  MAX_NOTE,
  READINGS,
  clockDate,
  clockTime,
  dueReminders,
  entryText,
  headingOf,
  headings,
  history,
  readingValue,
  reminderWhen,
  summary,
  type HealthEntry,
  type ReadingId,
  type Repeat,
  type SickBayBook,
  type SickBayChange,
} from "../../../lib/raven/sickBay"
import type { RavenPanelProps } from "../../../lib/raven/voyage"
import { Speaker } from "./CrewLine"

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const SHOWN = 20

type Send = (change: SickBayChange) => void

export function SickBay({ voyage, onAction, motion }: RavenPanelProps & { motion: boolean }) {
  const book = voyage.sickBay
  const send: Send = (change) => onAction({ type: "sickBay", change })
  return (
    <details className="raven-panel__more raven-sick">
      <summary>The Sick Bay</summary>
      {book ? (
        <>
          <p className="raven-panel__giver">
            Somewhere to write things down, not a doctor. It never says what a number means. If you’re worried about how you feel, ask a doctor or pharmacist, and in an emergency call your local emergency number.
          </p>
          <AddEntry send={send} />
          <Reminders book={book} send={send} />
          <History book={book} send={send} />
          <Summary book={book} />
          <Empty send={send} />
        </>
      ) : (
        <>
          <ul className="raven-panel__lines" aria-label="What Roger says">
            <Speaker line={{ speaker: "Roger", text: "This is the Sick Bay. I keep the door. I do not read the notes, and I have asked Robert to stay out." }} motion={motion} />
          </ul>
          <p>A private place for symptoms, readings and appointments, with reminders in your own words and a summary you could take to a doctor.</p>
          <ul className="raven-panel__clues">
            <li>It never tells you what a number means, and it earns no stars. Nothing you write changes anything else here.</li>
            <li>It’s saved on this device only. Someone who can use this device and open this app could read it.</li>
            <li>There’s no copy anywhere else. If this browser’s data is cleared, your notes go too. Some browsers clear sites that haven’t been opened for a while.</li>
          </ul>
          <button
            type="button"
            onClick={() => {
              send({ do: "open" })
              // Ask the browser not to clear this site by itself when space runs low. It may say no.
              void navigator.storage?.persist?.().catch(() => false)
            }}
          >
            Open the Sick Bay
          </button>
        </>
      )}
    </details>
  )
}

/** On Today: what the player asked to be told about. Nothing here is ever late. */
export function RemindersNow({ voyage, onAction }: RavenPanelProps) {
  const [now, setNow] = useState(() => new Date())
  const any = !!voyage.sickBay?.reminders.length
  useEffect(() => {
    if (!any) return
    setNow(new Date())
    const t = setInterval(() => setNow(new Date()), 20_000)
    return () => clearInterval(t)
  }, [any])
  const due = dueReminders(voyage, now)
  if (!due.length) return null
  return (
    <section aria-labelledby="raven-reminders" className="raven-panel__card">
      <h3 id="raven-reminders">You asked to be reminded</h3>
      <ul className="raven-panel__list">
        {due.map(({ reminder, when }) => (
          <li key={reminder.id} className="raven-panel__item raven-panel__row raven-panel__row--split">
            <span>
              <strong>{reminder.text}</strong> <span className="raven-panel__giver">{when === "tomorrow" ? `tomorrow at ${reminder.time}` : reminder.time}</span>
            </span>
            {when === "now" && (
              <button type="button" aria-label={`Put away “${reminder.text}”`} onClick={() => onAction({ type: "sickBay", change: { do: "seen", id: reminder.id, date: clockDate(now) } })}>
                Put away
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Date and time, set to now until changed. */
function When({ label = "When", now }: { label?: string; now: Date }) {
  const id = useId()
  return (
    <div className="raven-panel__row" role="group" aria-label={label}>
      <label htmlFor={`${id}-d`}>Date</label>
      <input id={`${id}-d`} name="date" type="date" required defaultValue={clockDate(now)} autoComplete="off" />
      <label htmlFor={`${id}-t`}>Time</label>
      <input id={`${id}-t`} name="time" type="time" required defaultValue={clockTime(now)} autoComplete="off" />
    </div>
  )
}

function AddEntry({ send }: { send: Send }) {
  const [mode, setMode] = useState<"note" | "reading" | null>(null)
  const [what, setWhat] = useState<ReadingId>("temperature")
  const [said, setSaid] = useState("")
  const id = useId()
  const kind = READINGS.find((r) => r.id === what)!
  const open = (m: "note" | "reading") => {
    setMode(mode === m ? null : m)
    setSaid("")
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const get = (name: string) => String(data.get(name) ?? "")
    const base = { id: newId(), date: get("date"), time: get("time") }
    let entry: HealthEntry
    if (mode === "note") {
      if (!get("text").trim()) return setSaid("Write a word or two first.")
      const bother = get("bother")
      entry = { ...base, kind: "note", text: get("text"), ...(bother ? { bother: Number(bother) } : {}) }
    } else {
      const value = kind.pair ? readingValue(`${get("value")}/${get("second")}`, true) : readingValue(get("value"))
      if (!value) return setSaid(kind.pair ? "Both boxes need a number, such as 120 and 80." : "That box needs a number, such as 36.8.")
      const name = what === "other" ? get("name").trim() : kind.label
      if (!name) return setSaid("Give it a name first.")
      entry = { ...base, kind: "reading", what: name, value, unit: get("unit") }
    }
    send({ do: "add", entry })
    setMode(null)
    setSaid("Written down.")
  }
  return (
    <section aria-label="Write something down">
      <div className="raven-panel__row">
        <button type="button" aria-expanded={mode === "note"} onClick={() => open("note")}>
          Add a symptom or note
        </button>
        <button type="button" aria-expanded={mode === "reading"} onClick={() => open("reading")}>
          Add a reading
        </button>
      </div>
      {mode && (
        <form key={mode} onSubmit={submit} autoComplete="off" noValidate>
          {mode === "note" ? (
            <>
              <label htmlFor={`${id}-text`}>What do you want to note?</label>
              <textarea id={`${id}-text`} name="text" className="raven-care__page" rows={3} maxLength={MAX_NOTE} autoComplete="off" />
              <div className="raven-panel__row">
                <label htmlFor={`${id}-bother`}>How much it bothers you</label>
                <select id={`${id}-bother`} name="bother" defaultValue="">
                  <option value="">Not saying</option>
                  {BOTHER.map((b, i) => (
                    <option key={b} value={i}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="raven-panel__row">
                <label htmlFor={`${id}-what`}>What was measured</label>
                <select id={`${id}-what`} value={what} onChange={(e) => setWhat(e.target.value as ReadingId)}>
                  {READINGS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
              {what === "other" && (
                <div className="raven-panel__row">
                  <label htmlFor={`${id}-name`}>Name</label>
                  <input id={`${id}-name`} name="name" maxLength={60} autoComplete="off" />
                </div>
              )}
              <div className="raven-panel__row raven-sick__reading" key={what}>
                <label htmlFor={`${id}-value`}>{kind.pair ? "Upper number" : "Number"}</label>
                <input id={`${id}-value`} name="value" inputMode="decimal" autoComplete="off" />
                {kind.pair && (
                  <>
                    <label htmlFor={`${id}-second`}>Lower number</label>
                    <input id={`${id}-second`} name="second" inputMode="decimal" autoComplete="off" />
                  </>
                )}
                <label htmlFor={`${id}-unit`}>Unit</label>
                {kind.units.length ? (
                  <select id={`${id}-unit`} name="unit">
                    {kind.units.map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                ) : (
                  <input id={`${id}-unit`} name="unit" maxLength={30} autoComplete="off" />
                )}
              </div>
            </>
          )}
          <When now={new Date()} />
          <button type="submit">Write it down</button>
        </form>
      )}
      <p role="status" className="raven-panel__giver">
        {said}
      </p>
    </section>
  )
}

function Reminders({ book, send }: { book: SickBayBook; send: Send }) {
  const [adding, setAdding] = useState(false)
  const id = useId()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const get = (name: string) => String(data.get(name) ?? "")
    if (!get("text").trim() || !get("date") || !get("time")) return
    send({ do: "remind", reminder: { id: newId(), text: get("text"), date: get("date"), time: get("time"), repeat: get("repeat") as Repeat } })
    setAdding(false)
  }
  return (
    <section aria-labelledby={`${id}-h`}>
      <h4 id={`${id}-h`}>Reminders</h4>
      <p className="raven-panel__giver">
        They show on your Today page while the app is open. They can’t ring or wake your phone, so for anything you mustn’t miss, set an alarm as well.
      </p>
      {book.reminders.length > 0 && (
        <ul className="raven-panel__list" aria-label="Your reminders">
          {book.reminders.map((r) => (
            <li key={r.id} className="raven-panel__item raven-panel__row raven-panel__row--split">
              <span>
                <strong>{r.text}</strong> <span className="raven-panel__giver">{reminderWhen(r)}</span>
              </span>
              <SureButton label="Delete" name={r.text} onSure={() => send({ do: "forget", id: r.id })} />
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <form onSubmit={submit} autoComplete="off">
          <div className="raven-panel__row">
            <label htmlFor={`${id}-text`}>Remind me about</label>
            <input id={`${id}-text`} name="text" required maxLength={120} placeholder="Appointment, medicine, anything" autoComplete="off" />
          </div>
          <p className="raven-panel__giver">These words show on Today, so pick ones you don’t mind on the screen.</p>
          <When now={new Date()} label="From" />
          <div className="raven-panel__row">
            <label htmlFor={`${id}-repeat`}>How often</label>
            <select id={`${id}-repeat`} name="repeat" defaultValue="once">
              <option value="once">Once</option>
              <option value="day">Every day</option>
              <option value="week">Every week on that day</option>
            </select>
          </div>
          <div className="raven-panel__row">
            <button type="submit">Save reminder</button>
            <button type="button" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setAdding(true)}>
          Add a reminder
        </button>
      )}
    </section>
  )
}

function History({ book, send }: { book: SickBayBook; send: Send }) {
  const [only, setOnly] = useState("")
  const [all, setAll] = useState(false)
  const id = useId()
  const names = headings(book)
  const filter = names.includes(only) ? only : ""
  const list = history(book).filter((e) => !filter || headingOf(e) === filter)
  return (
    <section aria-labelledby={`${id}-h`}>
      <h4 id={`${id}-h`}>What you’ve written</h4>
      {!book.entries.length && <p>Nothing yet. It can stay that way.</p>}
      {names.length > 1 && (
        <div className="raven-panel__row">
          <label htmlFor={`${id}-only`}>Show</label>
          <select id={`${id}-only`} value={filter} onChange={(e) => setOnly(e.target.value)}>
            <option value="">Everything</option>
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </div>
      )}
      <ul className="raven-panel__list" aria-label="Your health notes">
        {list.slice(0, all ? undefined : SHOWN).map((e) => (
          <li key={e.id} className="raven-panel__item raven-panel__row raven-panel__row--split">
            <span>
              <span className="raven-panel__giver">
                {e.date} {e.time} · {headingOf(e)}
              </span>
              <br />
              <span className="raven-care__text">{entryText(e)}</span>
            </span>
            <SureButton label="Delete" name={`${headingOf(e)}, ${e.date} ${e.time}`} onSure={() => send({ do: "remove", id: e.id })} />
          </li>
        ))}
      </ul>
      {!all && list.length > SHOWN && (
        <button type="button" onClick={() => setAll(true)}>
          Show all {list.length}
        </button>
      )}
    </section>
  )
}

function Summary({ book }: { book: SickBayBook }) {
  const id = useId()
  const [picked, setPicked] = useState<string[]>([])
  const [reminders, setReminders] = useState(false)
  const [from, setFrom] = useState(() => {
    const d = new Date()
    return clockDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 30))
  })
  const [to, setTo] = useState(() => clockDate(new Date()))
  const [said, setSaid] = useState("")
  if (!book.entries.length && !book.reminders.length) return null
  const chosen = picked.length > 0 || reminders
  const text = chosen && from && to ? summary(book, { headings: picked, reminders, from, to }) : null
  const copy = () => navigator.clipboard.writeText(text!).then(() => setSaid("Copied."), () => setSaid("This browser wouldn’t copy it. Save it as a file instead."))
  const save = () => {
    const url = URL.createObjectURL(new Blob([text!], { type: "text/plain" }))
    const a = document.createElement("a")
    a.href = url
    a.download = "health-notes.txt"
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setSaid("Saved as health-notes.txt.")
  }
  return (
    <details className="raven-panel__more">
      <summary>Make a summary to take with you</summary>
      <p className="raven-panel__giver">For a doctor, or anyone you choose. Nothing goes in unless you tick it, and you see it all first.</p>
      <div className="raven-panel__row" role="group" aria-label="What to include">
        {headings(book).map((h) => (
          <label key={h} className="raven-panel__check raven-sick__pick">
            <input type="checkbox" checked={picked.includes(h)} onChange={() => setPicked(picked.includes(h) ? picked.filter((x) => x !== h) : [...picked, h])} /> {h}
          </label>
        ))}
        {book.reminders.length > 0 && (
          <label className="raven-panel__check">
            <input type="checkbox" checked={reminders} onChange={() => setReminders(!reminders)} /> Reminders
          </label>
        )}
      </div>
      <div className="raven-panel__row">
        <label htmlFor={`${id}-from`}>From</label>
        <input id={`${id}-from`} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
      </div>
      <div className="raven-panel__row">
        <label htmlFor={`${id}-to`}>To</label>
        <input id={`${id}-to`} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
      </div>
      {text ? (
        <>
          <pre className="raven-sick__summary" tabIndex={0} aria-label="Your summary">
            {text}
          </pre>
          <p>Once it’s copied or saved it’s an ordinary piece of text. This app can’t protect it or take it back.</p>
          <div className="raven-panel__row">
            <button type="button" onClick={copy}>
              Copy it
            </button>
            <button type="button" onClick={save}>
              Save it as a file
            </button>
          </div>
        </>
      ) : (
        <p>{chosen ? "There’s nothing of that kind between those dates." : "Nothing ticked yet."}</p>
      )}
      <p role="status" className="raven-panel__giver">
        {said}
      </p>
    </details>
  )
}

function Empty({ send }: { send: Send }) {
  return (
    <p className="raven-sick__empty">
      <SureButton label="Empty the Sick Bay" sure="Yes, delete every note and reminder" onSure={() => send({ do: "empty" })} />
    </p>
  )
}

/** Asks once more in place before anything is deleted. */
function SureButton({ label, name, sure = "Yes, delete it", onSure }: { label: string; name?: string; sure?: string; onSure: () => void }) {
  const [asked, setAsked] = useState(false)
  return (
    <button
      type="button"
      className={asked ? "raven-panel__danger" : undefined}
      aria-label={name ? `${asked ? sure : label}: ${name}` : undefined}
      onBlur={() => setAsked(false)}
      onClick={() => (asked ? onSure() : setAsked(true))}
    >
      {asked ? sure : label}
    </button>
  )
}
