// SWARM's engine as SwarmOS runs it: the same code as in the browser, with the services that need no window.
// Load globals.mjs first: some of this looks at `window` as soon as it is read.
import fs from 'node:fs'
import path from 'node:path'
import { answer, home, storage } from './globals.mjs'
import { NodeAccount } from '../../../desktop/src/nodeAccount.cjs'
import { getCurrentUser } from '@/lib/auth'
import { startNodeAccount } from '@/lib/app/nodeAccount'
import { attachVaultCustodyToMesh } from '@/lib/backup/vaultCustodyMesh'
import { chooseSharing, sharingChoice, startBackgroundSharing, type SharingChoice } from '@/lib/p2p/backgroundSharing'
import { startContentLifecycle } from '@/lib/p2p/contentLifecycle'
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone'
import { isGuestUser } from '@/lib/preview/guestAccess'
import { ensureSessionRestore, subscribeSession } from '@/lib/session/sessionStore'
import { attachSiteSyncToMesh } from '@/lib/sites/siteMesh'

const MOST = 100_000
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MOST

/** As in Swarm Browser (desktop/src/keepSharing.cjs): off until the person chooses it, and then not without limits. */
class Sharing {
  private file = path.join(home, 'sharing.json')
  private choice: SharingChoice = { on: false, speed: 1, data: 50 }
  constructor() {
    try { this.take(fs.readFileSync(this.file, 'utf8')) } catch { /* nothing was chosen yet */ }
  }
  /** `out`: there is no window here, so the limits always count. */
  offer() { return { ...this.choice, out: true, node: true } }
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

/** Starts all of it. SWARM is joined once there is an account, and never as a guest. */
export async function startEngine() {
  answer('account', new Account())
  answer('sharing', new Sharing())
  await startBackgroundSharing()
  const mesh = getSwarmMeshStandalone()

  let on = false
  const join = () => {
    const user = getCurrentUser()
    const member = Boolean(user && !isGuestUser(user))
    if (member === on) return
    on = member
    if (member) void mesh.start()
    else mesh.stop()
  }
  subscribeSession(join)
  await ensureSessionRestore()
  join()
  startNodeAccount()

  startContentLifecycle()
  attachVaultCustodyToMesh()
  attachSiteSyncToMesh()

  return {
    mesh,
    /** Asks again whether the set-up left an account to make. */
    account: () => window.dispatchEvent(new Event('swarm:account')),
    share: (choice: Partial<SharingChoice>) => chooseSharing(choice),
    status() {
      const user = getCurrentUser()
      return {
        account: user && !isGuestUser(user) ? { id: user.id, name: user.username } : null,
        phase: mesh.getPhase(),
        peer: mesh.getPeerId(),
        peers: mesh.getConnectedPeerIds().length,
        sharing: sharingChoice(),
        memory: process.memoryUsage.rss(),
      }
    },
    /** Leaves SWARM, and closes the storage with everything in it. */
    stop() {
      mesh.stop()
      storage.close()
    },
  }
}
