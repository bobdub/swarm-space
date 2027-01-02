// SWARM's engine as SwarmOS runs it: the same code as in the browser, with the services that need no window.
// Load globals.mjs first: some of this looks at `window` as soon as it is read.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { answer, home, storage } from './globals.mjs'
import { NearbyServer } from '../../../desktop/src/nearby/server.cjs'
import { NodeAccount } from '../../../desktop/src/nodeAccount.cjs'
import { findDoors, SignalingServers } from '../../../desktop/src/signalingServers.cjs'
import { getCurrentUser } from '@/lib/auth'
import { attachAgentsToMesh } from '@/lib/agents/agentMesh'
import { startNodeAccount } from '@/lib/app/nodeAccount'
import { attachArcadeToMesh } from '@/lib/arcade/arcadeMesh'
import { attachVaultCustodyToMesh } from '@/lib/backup/vaultCustodyMesh'
import { attendDirectMessages } from '@/lib/chat/attendMessages'
import { getDirectMessenger, onDirectMessengerChange, stopDirectMessages } from '@/lib/chat/directMessages'
import { attachHotBoxToMesh } from '@/lib/hotbox/hotboxMesh'
import { chooseSharing, sharingChoice, startBackgroundSharing, type SharingChoice } from '@/lib/p2p/backgroundSharing'
import { startContentLifecycle } from '@/lib/p2p/contentLifecycle'
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone'
import { isGuestUser } from '@/lib/preview/guestAccess'
import { ensureSessionRestore, subscribeSession } from '@/lib/session/sessionStore'
import { attachSiteSyncToMesh } from '@/lib/sites/siteMesh'
import { Chats } from './chats'
import { sayWhoWrote } from './notice'
import { keepPace } from './pace'
import { personalServer } from './servers'

const MOST = 100_000
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MOST

/** As in Swarm Browser (desktop/src/keepSharing.cjs): off until the person chooses it, and then not without limits. */
class Sharing {
  private file = path.join(home, 'sharing.json')
  private choice: SharingChoice = { on: false, speed: 1, data: 50 }
  constructor() {
    try { this.take(fs.readFileSync(this.file, 'utf8')) } catch { /* nothing was chosen yet */ }
  }
  /** No window is open. While one is, files are shared as in any browser, and the choice and its limits don't count. */
  out = true
  offer() { return { ...this.choice, out: this.out, node: true } }
  take(body: string) {
    let said: Partial<SharingChoice> | null
    try { said = JSON.parse(body) } catch { return null }
    const { on = this.choice.on, speed = this.choice.speed, data = this.choice.data } = said ?? {}
    if (typeof on !== 'boolean' || !isAmount(speed) || !isAmount(data)) return null
    const next = { on, speed, data }
    fs.writeFileSync(`${this.file}.new`, JSON.stringify(next), { mode: 0o600 })
    fs.renameSync(`${this.file}.new`, this.file)
    this.choice = next
    return this.offer()
  }
}

/** The password the set-up left goes only once the account made from it is safe on the drive. */
class Account extends NodeAccount {
  end(...said: Parameters<NodeAccount['end']>) {
    storage.settle()
    return super.end(...said)
  }
}

/**
 * As in Swarm Browser: the computers on the same network, SwarmOS's own signaling, and the servers the person added in the browser are
 * asked before PeerJS Cloud (swarm://local/signaling). Only a program of this computer can use it: a website always says where it is from.
 */
async function startNearby() {
  const servers = new SignalingServers(path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Swarm Browser/signaling-servers.json'))
  const near = new (NearbyServer as unknown as new (said: object) => NearbyServer)({ origin: undefined, findDoors: () => findDoors(servers) })
  try {
    Object.assign(globalThis, { swarmNearbyPort: await near.start() })
    answer('signaling', near)
    return near
  } catch (error) {
    console.warn('[node] Nearby computers are off:', error)
    return null
  }
}

/** Starts all of it. SWARM is joined once there is an account, and never as a guest. */
export async function startEngine() {
  answer('account', new Account())
  const sharing = new Sharing()
  answer('sharing', sharing)
  const near = await startNearby()
  await startBackgroundSharing()
  const pace = keepPace()
  const mesh = getSwarmMeshStandalone()
  const chats = new Chats(mesh, () => getCurrentUser()?.id)
  const changed = () => { chats.turn++ }
  mesh.onPeersChange(changed)
  onDirectMessengerChange(() => { changed(); getDirectMessenger()?.subscribe(({ type }) => { if (type !== 'typing') changed() }) })

  let on = false
  const join = () => {
    const user = getCurrentUser()
    const member = Boolean(user && !isGuestUser(user))
    if (member === on) return
    on = member
    if (member) void mesh.start()
    else mesh.stop()
  }
  await ensureSessionRestore()
  startNodeAccount()

  startContentLifecycle()

  // What answers others for this account runs once: in the window that is on the mesh (meshDoor.ts), and here while there is none.
  let letGo: (() => void)[] = []
  let windows = 0
  let open = 0
  const serve = () => {
    if (windows) for (const stop of letGo.splice(0)) stop()
    else if (!letGo.length) letGo = [attachVaultCustodyToMesh(), attachSiteSyncToMesh(), attachHotBoxToMesh(), attachAgentsToMesh(), attachArcadeToMesh(), messages()]
  }
  /** Private messages are for one person, so they are let go of when somebody else signs in. */
  const messages = () => {
    const user = getCurrentUser()
    if (!user || isGuestUser(user)) return () => {}
    const stop = attendDirectMessages(mesh, {
      userId: user.id, displayName: user.username, identityKey: user.publicKey,
      onLine: ({ peerUserId }, name) => { if (!chats.sees(peerUserId)) sayWhoWrote(name ?? '', peerUserId) },
    })
    return () => { stop(); stopDirectMessages() }
  }
  let who: string | undefined
  const follow = () => {
    join()
    const now = getCurrentUser()?.id
    if (now !== who) for (const stop of letGo.splice(0)) stop()
    who = now
    serve()
  }
  subscribeSession(follow)
  follow()

  return {
    mesh,
    chats,
    /** A page came to be on the mesh, or left it. */
    attended(here: boolean) {
      windows += here ? 1 : -1
      serve()
    },
    /** Somebody opened a window of the browser, or closed it. Its page alone says nothing: it can go on without a window. */
    seen(on: boolean) {
      open += on ? 1 : -1
      sharing.out = open === 0
      window.dispatchEvent(new CustomEvent('swarm:sharing', { detail: sharing.offer() }))
    },
    /** Asks again whether the set-up left an account to make. */
    account: () => window.dispatchEvent(new Event('swarm:account')),
    share: (choice: Partial<SharingChoice>) => chooseSharing(choice),
    /** A Personal Server of this computer: whether SWARM keeps the account's files on it, and with `link` from now on. */
    server: (name: string, link: boolean) => personalServer(name, link),
    status() {
      const user = getCurrentUser()
      return {
        account: user && !isGuestUser(user) ? { id: user.id, name: user.username } : null,
        phase: mesh.getPhase(),
        peer: mesh.getPeerId(),
        peers: mesh.getConnectedPeerIds().length,
        sharing: sharingChoice(),
        /** It gives files more slowly, as the computer is busy. */
        slowed: pace.slowed,
        /** It can be copied while it runs (main.ts, hold). */
        holds: true,
        /** A page of the browser has SWARM's services. */
        attended: windows > 0,
        memory: process.memoryUsage.rss(),
        /** Another number when something is new in the messages (chats.ts). */
        turn: chats.turn,
      }
    },
    /** Leaves SWARM, and closes the storage with everything in it. */
    stop() {
      pace.stop()
      mesh.stop()
      near?.stop()
      storage.close()
    },
  }
}
