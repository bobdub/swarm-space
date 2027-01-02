// Serves the node's mesh to SWARM's page (src/lib/osNode/remoteMesh.ts). The page speaks as the node and is no peer of its own.
// Of several windows one is on the mesh at a time (`here`), and the services of SWARM that answer others run in that one. While
// there is none, the node runs them (engine.ts).
// It can do what a page does with a mesh of its own, and nothing else: every name is on a list (meshWords.ts).
import { ASK, AWAY, HEAR, NUMBERED, ONLY_HERE, READ, TELL, TRY, type MeshAnswer, type MeshAsk, type MeshState, type PeerFacts } from '@/lib/osNode/meshWords'
import { speak, type Line } from '@/lib/osNode/wire'
import type { StandaloneSwarmMesh } from '@/lib/p2p/swarmMesh.standalone'

/** What changes with no event of its own, such as what waits to go out. */
const LOOK_MS = 1_000
const CALLS = new Set<string>([...ASK, ...TELL, ...TRY, ...NUMBERED])

/**
 * `attended` is called when this page comes to be the one on the mesh, and when it is not any more. `seen` when somebody has its
 * window open, and when not any more: a page can be on the mesh with no window.
 */
export function serveMesh(line: Line, mesh: StandaloneSwarmMesh, attended: (here: boolean) => void = () => {}, seen: (on: boolean) => void = () => {}): void {
  const said = new Map<string, string>()
  let here = false
  let isSeen = false
  const channels = new Map<string, () => void>()
  const say = speak<MeshAnswer, MeshAsk>(line, (asked) => { void take(asked) }, (error, unsaid) => {
    if (unsaid?.say === 'result') say({ say: 'result', r: unsaid.r, error: (error as Error).message })
    else console.error('[mesh] The page was not understood:', error)
  })

  const facts = (): PeerFacts => {
    const ids = mesh.getConnectedPeerIds()
    const proven: PeerFacts['proven'] = {}, waiting: PeerFacts['waiting'] = {}
    for (const id of ids) {
      const user = mesh.provenUserId(id)
      if (user) proven[id] = user
      waiting[id] = mesh.getBufferedAmount(id)
    }
    return { proven, waiting, apart: mesh.getLibrary().map(({ peerId }) => peerId).filter((id) => mesh.isKeptApart(id)) }
  }
  /** Tells what is new. `all` is false for a message, where only who sent it can matter. */
  const tell = (all = true) => {
    const now: MeshState = { ...facts() }
    for (const name of all ? READ : ['getConnectedPeerIds', 'getRelayedPeerIds'] as const) now[name] = mesh[name]()
    if (!here) Object.assign(now, AWAY)
    const state: MeshState = {}
    for (const [name, value] of Object.entries(now)) {
      const text = JSON.stringify(value instanceof Map ? [...value] : value) ?? ''
      if (said.get(name) === text) continue
      said.set(name, text)
      Object.assign(state, { [name]: value })
    }
    if (Object.keys(state).length) say({ say: 'state', state })
  }

  const turn = (on: boolean) => {
    if (on === here) return
    here = on
    attended(here)
  }

  const see = (on: boolean) => {
    if (on === isSeen) return
    isSeen = on
    seen(on)
  }

  async function take(asked: MeshAsk) {
    if (asked.do === 'seen') return see(asked.on === true)
    if (asked.do === 'listen') {
      const { channel, on } = asked
      if (!on) { channels.get(channel)?.(); channels.delete(channel) }
      else if (!channels.has(channel)) {
        channels.set(channel, mesh.onMessage(channel, (peer, payload) => {
          if (!here) return
          tell(false)
          say({ say: 'message', channel, peer, payload })
        }))
      }
      return
    }
    const { r } = asked
    try {
      if (asked.do === 'here') {
        turn(asked.on)
        tell()
        return say({ say: 'result', r })
      }
      if (!here && (asked.do !== 'call' || ONLY_HERE.has(asked.name))) throw new Error('SWARM is used in another window')
      if (asked.do === 'send') {
        const value = await mesh.send(asked.channel, asked.peer, asked.payload)
        return say({ say: 'result', r, value, waiting: mesh.getBufferedAmount(asked.peer) })
      }
      if (asked.do === 'privateContent') {
        const value = await mesh.sendPrivateProjectContent(asked.kind, asked.data, (user) => asked.users.includes(user))
        return say({ say: 'result', r, value })
      }
      if (!CALLS.has(asked.name)) throw new Error(`Unknown: ${String(asked.name)}`)
      const value = await (mesh[asked.name] as (...args: unknown[]) => unknown)(...asked.args)
      tell()
      say({ say: 'result', r, value })
    } catch (error) { say({ say: 'result', r, error: error instanceof Error ? error.message : 'failed' }) }
  }

  // Some tell how it is now as soon as they are listened to. The first state says that.
  let listening = false
  const ends = HEAR.map((name) => (mesh[name] as (handler: (...args: unknown[]) => void) => () => void)((...args) => {
    if (!listening) return
    tell()
    if (!here) return
    say({ say: 'event', name, args: name === 'onPeerDeparted' || name === 'onContent' || name === 'onAlert' ? args : [] })
  }))
  listening = true
  tell()
  const looks = setInterval(tell, LOOK_MS)
  line.onEnd(() => {
    clearInterval(looks)
    turn(false)
    see(false)
    for (const end of [...ends, ...channels.values()]) end()
    channels.clear()
  })
}
