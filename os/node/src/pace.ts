// While the computer is busy, SWARM gives files more slowly. It asks the manifold (os/files/usr/lib/swarmos/uqrcd) every ten seconds,
// as Torrents does (os/files/usr/lib/swarmos/torrents). The manifold only advises: where none answers, nothing is slowed.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { setPace } from '@/lib/p2p/backgroundSharing'

const LOOK_MS = 10_000
/** So many times in a row the gate has to allow before the full speed comes back. */
const CALM_LOOKS = 3
/** Megabytes a second. */
const SPEEDS: Record<string, number> = { throttle: 0.2, defer: 0.05 }

/** What the manifold answers, or null when it doesn't in half a second. */
export function askManifold(question: object, door = process.env.UQRC_DOOR || '/run/uqrc/manifold.sock'): Promise<{ gate?: string } | null> {
  return new Promise((resolve) => {
    let said = ''
    const socket = net.connect(door, () => socket.write(`${JSON.stringify(question)}\n`))
    socket.setTimeout(500, () => socket.destroy()).on('error', () => {}).on('close', () => resolve(null))
    socket.setEncoding('utf8').on('data', (part: string) => {
      said += part
      if (!said.endsWith('\n')) return
      try { resolve(JSON.parse(said)) } catch { resolve(null) }
      socket.destroy()
    })
  })
}

/** Whether a call with a linked computer is on. Its program holds a lock for that long (os/files/usr/lib/swarmos/uqrc-call). */
function inCall(): boolean {
  try {
    const { ino } = fs.statSync(path.join(process.env.XDG_RUNTIME_DIR ?? '', 'swarmos-uqrc-link/call'))
    return fs.readFileSync('/proc/locks', 'utf8').split('\n').some((line) => line.includes(' FLOCK ') && line.includes(`:${ino} `))
  } catch { return false }
}

export class Pace {
  slowed = false
  private calm = 0
  constructor(private gate: () => Promise<string | undefined>, private fire: (what: string) => void, private set = setPace) {}
  async look(): Promise<void> {
    const speed = SPEEDS[await this.gate() ?? '']
    if (speed) {
      this.calm = 0
      if (!this.slowed) this.fire('swarm.slow')
      this.slowed = true
      this.set(speed)
    } else if (this.slowed && ++this.calm >= CALM_LOOKS) {
      this.slowed = false
      this.set(0)
      this.fire('swarm.free')
    }
  }
}

export function keepPace() {
  const pace = new Pace(
    async () => (inCall() ? 'defer' : (await askManifold({ op: 'gate', id: 'swarm.share' }))?.gate),
    (id) => { void askManifold({ op: 'fire', id, axis: 0, amp: 0.15 }) },
  )
  const timer = setInterval(() => void pace.look(), LOOK_MS)
  return { get slowed() { return pace.slowed }, stop: () => clearInterval(timer) }
}
