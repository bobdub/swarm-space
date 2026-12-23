/**
 * The Raven · a stand-in for the player's connections.
 *
 * Nothing leaves the browser. Another tab of the same browser opened as
 * somebody else (`?member=fern`) is a real second player, over
 * BroadcastChannel. Crewmates nobody is playing answer by themselves, so
 * company can be tried alone:
 *
 * - Fern would like company, no advice, and says yes.
 * - Moss can help, and says yes.
 * - Juniper can help, but says "not today".
 * - Wren is having a quiet day, so can't be asked.
 *
 * Replace this file with the real connections when porting.
 */
import { COMPANY_MINUTES, type InviteKind, type Shown } from "./company"
import type { CompanyLink, CompanyMessage, LinkEvent } from "./companyDesk"
import { CREWMATES } from "./lights"

const CHANNEL = "raven.sim.company"
const HERE_EVERY = 20_000
/** Browsers slow the timers of a tab in the background to one a minute, so allow a few missed beats. */
const GONE_AFTER = 200_000
export const PRETEND_ANSWERS_AFTER = 4_000
export const PRETEND_ASKS_AFTER = 8_000

interface Pretend {
  shown: Shown
  yes: boolean
  /** Comes to the player by itself when their signal is this. */
  comes?: { when: Shown["signal"]; kind: InviteKind }
}

const PRETEND: Readonly<Record<string, Pretend>> = {
  fern: { shown: { signal: "welcome", noAdvice: true }, yes: true, comes: { when: "help", kind: "ask" } },
  moss: { shown: { signal: "help", noAdvice: false }, yes: true, comes: { when: "welcome", kind: "offer" } },
  juniper: { shown: { signal: "help", noAdvice: false }, yes: false },
  wren: { shown: { signal: "quiet", noAdvice: false }, yes: false },
}

type Wire = { from: string; to: string | null; msg: CompanyMessage | { t: "here" } | { t: "bye" } }

/** One pretend crewmate, speaking to the player with the same messages a real one would. */
function pretendMate(id: string, say: (msg: CompanyMessage) => void) {
  const me = PRETEND[id]
  let waiting: ReturnType<typeof setTimeout> | undefined
  let staying: ReturnType<typeof setTimeout> | undefined
  let asked: string | null = null
  const stay = () => {
    clearTimeout(staying)
    staying = setTimeout(() => say({ t: "star", id: crypto.randomUUID(), line: "You stayed while I got started." }), COMPANY_MINUTES * 60_000 + 1000)
  }
  return {
    hear(msg: CompanyMessage) {
      switch (msg.t) {
        case "signal":
          if (!me.comes || asked) return
          clearTimeout(waiting)
          if (msg.shown?.signal !== me.comes.when) return
          waiting = setTimeout(() => {
            asked = crypto.randomUUID()
            say({ t: "invite", id: asked, kind: me.comes!.kind })
          }, PRETEND_ASKS_AFTER)
          return
        case "invite":
          clearTimeout(waiting)
          waiting = setTimeout(() => {
            say({ t: "answer", id: msg.id, yes: me.yes })
            if (me.yes) stay()
          }, PRETEND_ANSWERS_AFTER)
          return
        case "answer":
          if (msg.yes && msg.id === asked) stay()
          return
        case "withdraw":
          return clearTimeout(waiting)
        case "leave":
          return clearTimeout(staying)
      }
    },
    stop() {
      clearTimeout(waiting)
      clearTimeout(staying)
    },
  }
}

export function simulatedLink(me: string): CompanyLink {
  let channel: BroadcastChannel | null = null
  let mates = new Map<string, ReturnType<typeof pretendMate>>()
  return {
    send(to, msg) {
      const mate = mates.get(to)
      if (mate) mate.hear(msg)
      else channel?.postMessage({ from: me, to, msg } satisfies Wire)
    },
    open(onEvent: (e: LinkEvent) => void) {
      let open = true
      /** Real second players in other tabs, and when each was last heard. */
      const players = new Map<string, number>()
      const post = (to: string | null, msg: Wire["msg"]) => channel?.postMessage({ from: me, to, msg } satisfies Wire)

      const arrive = (id: string) => {
        if (id === me || mates.has(id) || !PRETEND[id]) return
        // Always a moment later, as over a real connection.
        mates.set(id, pretendMate(id, (msg) => setTimeout(() => open && mates.has(id) && onEvent({ from: id, msg }), 0)))
        onEvent({ from: id, msg: { t: "met" } })
        onEvent({ from: id, msg: { t: "signal", shown: PRETEND[id].shown } })
      }
      const depart = (id: string) => {
        mates.get(id)?.stop()
        mates.delete(id)
        players.delete(id)
        onEvent({ from: id, msg: { t: "gone" } })
      }

      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(CHANNEL)
        channel.onmessage = ({ data }: MessageEvent<Wire>) => {
          if (!data?.msg || typeof data.from !== "string" || data.from === me || (data.to !== null && data.to !== me)) return
          const { from, msg } = data
          if (msg.t === "bye") {
            if (!players.has(from)) return
            depart(from)
            return arrive(from) // the pretend one takes over again
          }
          if (!players.has(from)) {
            // A real player takes the place of the pretend one.
            if (mates.has(from)) depart(from)
            players.set(from, Date.now())
            post(from, { t: "here" })
            onEvent({ from, msg: { t: "met" } })
          }
          players.set(from, Date.now())
          if (msg.t !== "here") onEvent({ from, msg })
        }
      }

      const hello = () => post(null, { t: "here" })
      const bye = () => post(null, { t: "bye" })
      const beat = setInterval(() => {
        hello()
        for (const [id, seen] of [...players]) {
          if (Date.now() - seen < GONE_AFTER) continue
          depart(id)
          arrive(id)
        }
      }, HERE_EVERY)
      window.addEventListener("pagehide", bye)
      window.addEventListener("pageshow", hello)
      hello()
      CREWMATES.forEach((c) => arrive(c.id))

      return () => {
        open = false
        clearInterval(beat)
        window.removeEventListener("pagehide", bye)
        window.removeEventListener("pageshow", hello)
        bye()
        mates.forEach((m) => m.stop())
        mates = new Map()
        channel?.close()
        channel = null
      }
    },
  }
}
