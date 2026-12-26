/**
 * The Raven · Bob and looking after yourself, in the self-care app: Bob's
 * welcome, Bob's card (adventures and Ember), the mood check-in, breathing and
 * reflections. The rules are in care.ts and the words in careLines.ts.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import {
  EGG_DAYS,
  MAX_REFLECTION,
  PAWS_FOR_TRIP,
  bobState,
  emberState,
  isFriend,
  pawsToday,
  tripsHeard,
  type CareChange,
  type Mood,
} from "../../../lib/raven/care"
import {
  BOB_HOME,
  BREATHS,
  BREATH_ADVICE,
  BREATH_DONE,
  BREATH_WORDS,
  EMBER_BOOKS,
  EMBER_HATCHES,
  EMBER_LINES,
  FRIEND_SECRETS,
  LOW_MOOD_HELP,
  MOODS,
  PROMPTS,
  WELCOME,
  adventure,
  breathAt,
  moodLine,
} from "../../../lib/raven/careLines"
import type { Line } from "../../../lib/raven/crew"
import { SCENE_ART } from "../../../lib/raven/scenes"
import type { CrewId } from "../../../lib/raven/talk"
import type { RavenPanelProps, Voyage } from "../../../lib/raven/voyage"
import { Speaker } from "./CrewLine"
import { CrewPortrait, usePrefersReducedMotion } from "./CrewPortrait"

type CareProps = RavenPanelProps & { motion: boolean }

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
/** A new line each day, the same all day. */
const ofTheDay = <T,>(list: readonly T[], day: string): T => list[Math.floor(Date.parse(`${day}T12:00:00Z`) / 86_400_000) % list.length]

/** Bob sitting quietly by the window. Her other clips have her hissing at a storm. */
const CALM_BOB = 1

function Lines({ lines, motion, label }: { lines: readonly Line[]; motion: boolean; label: string }) {
  return (
    <ul className="raven-panel__lines" aria-label={label}>
      {lines.map((l) => (
        <Speaker key={l.text} line={l} motion={motion} clip={l.speaker === "Bob" ? CALM_BOB : undefined} />
      ))}
    </ul>
  )
}

// ── Bob's welcome ──────────────────────────────────────────────────────

/** The first visit. Every step can be skipped, and one button always goes straight to the day. */
export function BobWelcome({ voyage, onAction, motion, help }: CareProps & { help: ReactNode }) {
  const [step, setStep] = useState<"hello" | "settle" | "mood" | "crew" | "round">("hello")
  const title = useRef<HTMLHeadingElement>(null)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) first.current = false
    else {
      title.current?.closest("[data-raven-log]")?.scrollTo?.(0, 0)
      title.current?.focus({ preventScroll: true })
    }
  }, [step])
  const done = () => {
    onAction({ type: "care", change: { do: "meet" } })
    window.scrollTo(0, 0)
    title.current?.closest("[data-raven-log]")?.scrollTo?.(0, 0)
  }
  return (
    <section className="raven-panel raven-panel--app" aria-labelledby="raven-welcome">
      <div className="raven-care__hello">
        <CrewPortrait who="Bob" clip={CALM_BOB} size={8} motion={motion} />
        <h2 id="raven-welcome" ref={title} tabIndex={-1}>
          {step === "hello" ? "Hello" : step === "settle" ? "Settling in" : step === "mood" ? "How are you?" : step === "crew" ? "The crew" : "What’s here"}
        </h2>
      </div>
      {step === "hello" && (
        <section className="raven-panel__card" aria-label="Bob">
          <Lines lines={WELCOME.hello} motion={motion} label="What Bob says" />
          <button type="button" className="raven-panel__primary" onClick={() => setStep("settle")}>
            Hello, Bob
          </button>
          <p className="raven-panel__giver">The Raven is a small self-care app with a crew aboard. What you tell them stays on this device.</p>
        </section>
      )}
      {step === "settle" && (
        <>
          <section className="raven-panel__card" aria-label="Bob">
            <Lines lines={WELCOME.settle} motion={motion} label="What Bob says" />
          </section>
          <Breathing onAction={onAction} motion={motion} short />
          <button type="button" className="raven-panel__primary" onClick={() => setStep("mood")}>
            Next
          </button>
        </>
      )}
      {step === "mood" && (
        <>
          <section className="raven-panel__card" aria-label="Bob">
            <Lines lines={WELCOME.mood} motion={motion} label="What Bob says" />
          </section>
          <MoodCheckIn voyage={voyage} onAction={onAction} motion={motion} />
          <button type="button" className="raven-panel__primary" onClick={() => setStep("crew")}>
            Next
          </button>
        </>
      )}
      {step === "crew" && (
        <>
          <section className="raven-panel__card" aria-label="Bob">
            <img className="raven-panel__art" src={SCENE_ART.milestone.src} alt={SCENE_ART.milestone.alt} />
            <Lines lines={WELCOME.crew} motion={motion} label="What Bob says" />
          </section>
          <button type="button" className="raven-panel__primary" onClick={() => setStep("round")}>
            Next
          </button>
        </>
      )}
      {step === "round" && (
        <section className="raven-panel__card" aria-label="Bob">
          <ul className="raven-panel__clues">
            <li>
              <strong>Today:</strong> your cabin, and one small thing at a time.
            </li>
            <li>
              <strong>Care:</strong> how you are, breathing, and somewhere to write.
            </li>
            <li>
              <strong>Crew:</strong> people to talk to, and their show to watch.
            </li>
            <li>
              <strong>Stars:</strong> everything you’ve done, kept for good.
            </li>
          </ul>
          <Lines lines={WELCOME.round} motion={motion} label="What Bob says" />
          <button type="button" className="raven-panel__primary" onClick={done}>
            Start my day
          </button>
        </section>
      )}
      {step !== "round" && (
        <p>
          <button type="button" onClick={done}>
            Straight to my day
          </button>
        </p>
      )}
      {help}
    </section>
  )
}

// ── Bob's card ─────────────────────────────────────────────────────────

export function BobCard({ voyage, onAction, motion, onCare }: CareProps & { onCare: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  const [told, setTold] = useState<number | null>(null)
  const state = bobState(voyage, now)
  useEffect(() => {
    if (state !== "out") return
    const t = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(t)
  }, [state])
  const care = (change: CareChange) => onAction({ type: "care", change })
  const paws = Math.min(PAWS_FOR_TRIP, pawsToday(voyage))
  const outToday = voyage.care?.trips?.at(-1)?.day === voyage.day
  const story = told === null ? null : adventure(told)
  return (
    <>
      <section aria-labelledby="raven-bob" className="raven-panel__card">
        <h3 id="raven-bob">Bob</h3>
        <div role="status">
          {story ? (
            <>
              <h4 className="raven-care__story">{story.title}</h4>
              <Lines lines={story.lines} motion={motion} label="Bob’s story" />
            </>
          ) : state === "out" ? (
            <p>Bob is out on a small adventure. She’ll be home in a while, with a story. No need to wait up.</p>
          ) : state === "back" ? (
            <Lines lines={[{ speaker: "Bob", text: "I’m back. I went somewhere. Do you want to hear?" }]} motion={motion} label="What Bob says" />
          ) : state === "ready" ? (
            <Lines lines={[{ speaker: "Bob", text: "You did some things. Now I feel like doing a thing. Can I go out?" }]} motion={motion} label="What Bob says" />
          ) : (
            <Lines lines={[{ speaker: "Bob", text: ofTheDay(BOB_HOME, voyage.day) }]} motion={motion} label="What Bob says" />
          )}
        </div>
        {!story && state === "home" && !outToday && (
          <p className="raven-panel__giver">
            <span role="img" aria-label={`${paws} of ${PAWS_FOR_TRIP} small things today`}>
              {"🐾".repeat(paws)}
              {"·".repeat(PAWS_FOR_TRIP - paws)}
            </span>{" "}
            {PAWS_FOR_TRIP} small things in a day and Bob fancies an adventure. A goal, a check-in, a breath or a page all count.
          </p>
        )}
        <div className="raven-panel__row">
          {state === "ready" && (
            <button
              type="button"
              onClick={() => {
                const t = Date.now()
                setNow(t)
                setTold(null)
                care({ do: "sendBob", now: t })
              }}
            >
              Off you go, Bob
            </button>
          )}
          {state === "back" && (
            <button
              type="button"
              onClick={() => {
                setTold(tripsHeard(voyage))
                care({ do: "hearBob", now: Date.now() })
              }}
            >
              Tell me
            </button>
          )}
          <button type="button" onClick={onCare}>
            {voyage.care?.moods?.some((m) => m.day === voyage.day) ? "Breathe or write" : "Tell Bob how I am"}
          </button>
        </div>
      </section>
      <EmberCard voyage={voyage} onAction={onAction} motion={motion} />
    </>
  )
}

function EmberCard({ voyage, onAction, motion }: CareProps) {
  const ember = emberState(voyage)
  if (ember.stage === "none") return null
  const hatching = ember.stage === "hatched" && !voyage.care?.emberMet
  return (
    <section aria-labelledby="raven-ember" className="raven-panel__card raven-care__ember">
      <h3 id="raven-ember">{ember.stage === "egg" ? "The warm egg" : hatching ? "The egg is hatching" : "Ember"}</h3>
      {ember.stage === "egg" ? (
        <div className="raven-care__pet">
          <span aria-hidden="true">🥚</span>
          <p>
            It glows a little on days you look after yourself. {ember.days} of {EGG_DAYS} days so far. They don’t need to be in a row, and it never goes cold.
          </p>
        </div>
      ) : hatching ? (
        <>
          <Lines lines={EMBER_HATCHES} motion={motion} label="What happens" />
          <button type="button" onClick={() => onAction({ type: "care", change: { do: "meetEmber" } })}>
            Hello, Ember
          </button>
        </>
      ) : (
        <>
          <div className="raven-care__pet">
            <span aria-hidden="true">🐉</span>
            <p className="raven-line__action">Ember {ofTheDay(EMBER_LINES, voyage.day).slice(1, -1)}.</p>
          </div>
          <details className="raven-panel__more raven-care__books">
            <summary>Ember’s stories</summary>
            <p>Ember comes from the Embers saga, by {EMBER_BOOKS.author}.</p>
            <ul className="raven-panel__clues">
              {EMBER_BOOKS.books.map((b) => (
                <li key={b.url}>
                  <a className="raven-panel__link" href={b.url} target="_blank" rel="noopener noreferrer">
                    {b.title}
                  </a>
                  : {b.about}
                </li>
              ))}
            </ul>
            <p className="raven-panel__giver">These open on Wattpad, a separate website. Nothing from here goes with you.</p>
          </details>
        </>
      )}
    </section>
  )
}

/** What a friend tells you that they don't tell everyone. */
export function FriendNote({ voyage, crew }: { voyage: Voyage; crew: CrewId }) {
  if (!isFriend(voyage, crew)) return null
  return (
    <details className="raven-panel__more">
      <summary>Something they told you</summary>
      <p>{FRIEND_SECRETS[crew].text}</p>
    </details>
  )
}

// ── Mood ───────────────────────────────────────────────────────────────

export function MoodCheckIn({ voyage, onAction, motion }: CareProps) {
  const moods = voyage.care?.moods ?? []
  const last = moods.at(-1)
  const [answered, setAnswered] = useState<Mood | null>(null)
  const [sure, setSure] = useState(false)
  const icon = (m: Mood) => MOODS[m - 1]
  return (
    <section aria-labelledby="raven-mood" className="raven-panel__card">
      <h3 id="raven-mood">What’s your weather?</h3>
      <div className="raven-care__moods" role="group" aria-label="Your weather right now">
        {MOODS.map((m) => (
          <button
            key={m.mood}
            type="button"
            aria-pressed={answered === m.mood}
            onClick={() => {
              if (answered === m.mood) return
              setAnswered(m.mood)
              onAction({ type: "care", change: { do: "mood", id: newId(), mood: m.mood } })
            }}
          >
            <span aria-hidden="true">{m.icon}</span>
            {m.label}
          </button>
        ))}
      </div>
      <div role="status">
        {answered && (
          <>
            <Lines lines={[moodLine(answered, moods.length)]} motion={motion} label="What Bob says" />
            {answered <= 2 && <p>{LOW_MOOD_HELP}</p>}
          </>
        )}
      </div>
      {!answered && <p className="raven-panel__giver">Every weather counts the same. Check in as often as you like, or not at all.</p>}
      {last && (
        <details className="raven-panel__more" onToggle={() => setSure(false)}>
          <summary>Your weather lately</summary>
          <ul className="raven-panel__clues">
            {moods
              .slice(-14)
              .reverse()
              .map((m) => (
                <li key={m.id}>
                  <span aria-hidden="true">{icon(m.mood).icon}</span> {icon(m.mood).label}, {m.day}
                </li>
              ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              if (!sure) return setSure(true)
              setAnswered(null)
              onAction({ type: "care", change: { do: "forgetMoods" } })
            }}
          >
            {sure ? "Yes, forget them all" : "Forget my check-ins"}
          </button>
        </details>
      )}
    </section>
  )
}

// ── Breathing ──────────────────────────────────────────────────────────

const MINUTES = [1, 3, 5] as const
/** Long enough to have breathed, so stopping early still counts. */
const COUNTS_AFTER = 10

export function Breathing({ onAction, motion, short = false }: Pick<CareProps, "onAction" | "motion"> & { short?: boolean }) {
  const [pick, setPick] = useState(BREATHS[0])
  const [minutes, setMinutes] = useState<number>(1)
  const [start, setStart] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [ended, setEnded] = useState(0)
  const reduced = usePrefersReducedMotion()
  const moves = motion && !reduced
  const round = pick.phases.reduce((n, p) => n + p.seconds, 0)
  // Whole rounds, so it always ends on a finished breath.
  const total = Math.ceil((minutes * 60) / round) * round

  const finish = (seconds: number) => {
    setStart(null)
    setElapsed(0)
    if (seconds < COUNTS_AFTER) return
    setEnded((n) => n + 1)
    onAction({ type: "care", change: { do: "breathe" } })
  }
  const finishRef = useRef(finish)
  finishRef.current = finish
  useEffect(() => {
    if (start === null) return
    const t = setInterval(() => {
      const s = Math.floor((Date.now() - start) / 1000)
      if (s >= total) finishRef.current(total)
      else setElapsed(s)
    }, 200)
    return () => clearInterval(t)
  }, [start, total])

  const now = breathAt(pick, elapsed)
  // Holding keeps the size of the breath before it.
  const before = pick.phases[(now.index + pick.phases.length - 1) % pick.phases.length].phase
  const big = now.phase === "in" || (now.phase === "hold" && before === "in")

  return (
    <section aria-labelledby="raven-breathe" className="raven-panel__card">
      <h3 id="raven-breathe">Breathe with Bob</h3>
      {start === null ? (
        <>
          <div role="status">{ended > 0 && <Lines lines={[BREATH_DONE[(ended - 1) % BREATH_DONE.length]]} motion={motion} label="What Bob says" />}</div>
          {!short && (
            <>
              <div className="raven-care__breaths" role="group" aria-label="Exercise">
                {BREATHS.map((b) => (
                  <button key={b.id} type="button" aria-pressed={pick.id === b.id} onClick={() => setPick(b)}>
                    <strong>{b.name}</strong>
                    <span className="raven-panel__giver">{b.about}</span>
                  </button>
                ))}
              </div>
              <div className="raven-panel__row" role="group" aria-label="How long">
                {MINUTES.map((m) => (
                  <button key={m} type="button" aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                    {m} {m === 1 ? "minute" : "minutes"}
                  </button>
                ))}
              </div>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setElapsed(0)
              setStart(Date.now())
            }}
          >
            {short ? "Breathe for a minute" : "Start"}
          </button>
          <p className="raven-panel__giver raven-care__advice">{BREATH_ADVICE}</p>
        </>
      ) : (
        <div className="raven-care__breath">
          <div className="raven-care__ring">
            <div
              className="raven-care__orb"
              data-testid="breath-orb"
              style={moves ? { transform: `scale(${big ? 1 : 0.45})`, transition: `transform ${now.phase === "hold" ? 0 : now.seconds}s ease-in-out` } : undefined}
            />
            <p className="raven-care__word">
              <span aria-live="polite">{BREATH_WORDS[now.phase]}</span>
              <span aria-hidden="true">{now.left}</span>
            </p>
          </div>
          <p className="raven-panel__giver">
            In through your nose if that’s easy. About {Math.max(1, Math.ceil((total - elapsed) / 60))} {Math.ceil((total - elapsed) / 60) <= 1 ? "minute" : "minutes"} left.
          </p>
          <button type="button" onClick={() => finish(elapsed)}>
            Stop here
          </button>
        </div>
      )}
    </section>
  )
}

// ── Reflections ────────────────────────────────────────────────────────

export function Reflections({ voyage, onAction, motion, draft, onDraft }: CareProps & { draft: string; onDraft: (text: string) => void }) {
  const pages = voyage.care?.reflections ?? []
  const [turn, setTurn] = useState(() => Math.floor(Date.parse(`${voyage.day}T12:00:00Z`) / 86_400_000) % PROMPTS.length)
  const [saved, setSaved] = useState(false)
  const [sure, setSure] = useState<string | null>(null)
  const prompt = PROMPTS[turn % PROMPTS.length]
  return (
    <section aria-labelledby="raven-write" className="raven-panel__card">
      <h3 id="raven-write">Write it down</h3>
      <Lines lines={[prompt]} motion={motion} label="A question, if you’d like one" />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!draft.trim()) return
          onAction({ type: "care", change: { do: "reflect", id: newId(), prompt: `${prompt.speaker}: ${prompt.text}`, text: draft } })
          onDraft("")
          setSaved(true)
        }}
      >
        <textarea
          className="raven-care__page"
          aria-label="Your page"
          rows={5}
          maxLength={MAX_REFLECTION}
          value={draft}
          placeholder="A word is enough. So is a list of complaints."
          onChange={(e) => {
            setSaved(false)
            onDraft(e.target.value)
          }}
        />
        <div className="raven-panel__row">
          <button type="submit" disabled={!draft.trim()}>
            Keep this page
          </button>
          <button type="button" onClick={() => setTurn(turn + 1)}>
            Another question
          </button>
        </div>
      </form>
      <p role="status" className="raven-panel__giver">
        {saved ? "Kept. Only you can read it here, and nobody aboard has peeked." : "Your pages stay on this device. The crew don’t read them."}
      </p>
      {pages.length > 0 && (
        <details className="raven-panel__more">
          <summary>
            Your pages ({pages.length})
          </summary>
          <ul className="raven-panel__list">
            {[...pages].reverse().map((r) => (
              <li key={r.id} className="raven-panel__item">
                <p className="raven-panel__giver">
                  {r.day} · {r.prompt}
                </p>
                <p className="raven-care__text">{r.text}</p>
                <button
                  type="button"
                  onClick={() => {
                    if (sure !== r.id) return setSure(r.id)
                    setSure(null)
                    onAction({ type: "care", change: { do: "throwAway", id: r.id } })
                  }}
                >
                  {sure === r.id ? "Yes, throw it away for good" : "Throw this page away"}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
