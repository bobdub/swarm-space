/**
 * The Raven · writing to the crew. Type anything to a crew member and they
 * answer in their own voice. The answers come from chat.ts, on this device.
 * The conversation is held in memory by the panel, so it survives a look at
 * another page and is forgotten when the app closes.
 */
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react"
import { CHAT_CREW, MAX_MESSAGE, newChat, openingLines, replyTo, soundsLikeDanger, type ChatId, type ChatState } from "../../../lib/raven/chat"
import { CRISIS_SPEAKER, VOICES } from "../../../lib/raven/chatLines"
import type { Line } from "../../../lib/raven/crew"
import type { CrewId } from "../../../lib/raven/talk"
import { Speaker } from "./CrewLine"
import { CrewPortrait } from "./CrewPortrait"
import "./RavenChat.css"

type Said = { id: number; from: "you" | "crew"; line: Line }

export interface Chats {
  to: ChatId
  state: ChatState
  /** Each character's conversation, oldest first. */
  said: Partial<Record<ChatId, Said[]>>
  draft: string
}

export const startChats = (seed = Math.floor(Math.random() * 60)): Chats => ({ to: "mike", state: newChat(seed), said: {}, draft: "" })

/** Long enough to read as somebody answering, short enough not to be a wait. */
const PAUSE_MS = 700
/** Lines kept per character. */
const KEEP = 200

/** The picture that shows each face best when it is this small. */
const FACE: Record<string, number> = { Mike: 4, Bob: 1, "Bob the Green Cat": 1, Roger: 0, "Lord Edworthy": 0, Dan: 1 }

let ids = 0
const asSaid = (from: Said["from"], lines: readonly Line[]): Said[] => lines.map((line) => ({ id: ++ids, from, line }))

export function RavenChat({
  chats,
  onChats,
  onTalk,
  motion,
  help,
}: {
  chats: Chats
  onChats: Dispatch<SetStateAction<Chats>>
  /** The player wrote to somebody they can be friends with. */
  onTalk: (crew: CrewId) => void
  motion: boolean
  /** The way to real people: closed, or already open. */
  help: (open: boolean) => ReactNode
}) {
  const { to, state, draft } = chats
  const [waiting, setWaiting] = useState<{ to: ChatId; text: string } | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const who = CHAT_CREW.find((c) => c.id === to)!
  const [opening] = useState(() => state.seed)
  const said = chats.said[to] ?? []

  const answer = (msg: { to: ChatId; text: string }) =>
    onChats((c) => {
      const reply = replyTo(msg.to, msg.text, c.state)
      return { ...c, state: reply.state, said: { ...c.said, [msg.to]: [...(c.said[msg.to] ?? []), ...asSaid("crew", reply.lines)].slice(-KEEP) } }
    })
  const answerRef = useRef(answer)
  answerRef.current = answer

  // Answered on the way out too, so turning the page never loses a reply.
  useEffect(() => {
    if (!waiting) return
    let done = false
    const go = () => {
      if (done) return
      done = true
      answerRef.current(waiting)
    }
    const t = setTimeout(() => {
      go()
      setWaiting(null)
    }, PAUSE_MS)
    return () => {
      clearTimeout(t)
      go()
    }
  }, [waiting])

  // Only the conversation scrolls, never the page.
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [to, said.length, waiting])

  const send = () => {
    const text = draft.trim()
    if (!text || waiting) return
    onChats((c) => ({ ...c, draft: "", said: { ...c.said, [to]: [...(c.said[to] ?? []), ...asSaid("you", [{ speaker: "You", text }])].slice(-KEEP) } }))
    // Nobody in trouble waits for somebody to finish typing.
    if (soundsLikeDanger(text, to)) answer({ to, text })
    else setWaiting({ to, text })
    if (to !== "botty") onTalk(to)
    field.current?.focus({ preventScroll: true })
  }

  return (
    <section aria-labelledby="raven-chat" className="raven-panel__card raven-chat">
      <h3 id="raven-chat">Write to the crew</h3>
      <div className="raven-chat__who" role="group" aria-label="Who to write to">
        {CHAT_CREW.map((c) => (
          <button key={c.id} type="button" aria-pressed={c.id === to} aria-label={c.name} onClick={() => onChats((x) => ({ ...x, to: c.id }))}>
            <span aria-hidden="true">
              <CrewPortrait who={c.name} size={2.75} clip={FACE[c.name]} motion={false} />
            </span>
            <span aria-hidden="true">{c.short}</span>
          </button>
        ))}
      </div>
      <div ref={log} className="raven-chat__log" role="log" aria-label={`Your chat with ${who.name}`} tabIndex={0}>
        <ul className="raven-panel__lines">
          {openingLines(to, opening).map((l) => (
            <Speaker key={l.speaker} line={l} clip={FACE[l.speaker]} motion={false} />
          ))}
          {said.map((s) =>
            s.from === "you" ? (
              <li key={s.id} className="raven-chat__you">
                <p>
                  <span className="raven-visually-hidden">You: </span>
                  {s.line.text}
                </p>
              </li>
            ) : s.line.speaker === CRISIS_SPEAKER ? (
              <li key={s.id} className="raven-chat__app">
                <p>{s.line.text}</p>
              </li>
            ) : (
              <Speaker key={s.id} line={s.line} clip={FACE[s.line.speaker]} motion={false} />
            ),
          )}
        </ul>
        {waiting?.to === to && <p className={`raven-panel__giver${motion ? " raven-chat__typing" : ""}`}>{VOICES[to].typing}…</p>}
      </div>
      {state.help > 0 && <div className="raven-chat__help">{help(state.help === 2)}</div>}
      <form
        className="raven-panel__row"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <input
          ref={field}
          type="text"
          aria-label={`Write to ${who.name}`}
          placeholder={`Say something to ${who.short}`}
          maxLength={MAX_MESSAGE}
          autoComplete="off"
          enterKeyHint="send"
          value={draft}
          onChange={(e) => {
            const text = e.target.value
            onChats((c) => ({ ...c, draft: text }))
          }}
        />
        <button type="submit" disabled={!draft.trim() || !!waiting}>
          Send
        </button>
      </form>
      <p className="raven-panel__giver raven-chat__note">
        The crew are made up, and their replies were written in advance. What you type stays on this device, isn’t saved, and is forgotten when you close the app.
      </p>
    </section>
  )
}
