// The Personal Servers of this computer (os/files/usr/lib/swarmos/personal-server), linked to SWARM as a person does it by hand on its
// settings page. That happens when the person makes one, or asks for it there. SWARM's page then copies to it while it is open.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getCurrentUser } from '@/lib/auth'
import { isGuestUser } from '@/lib/preview/guestAccess'
import { httpsBlobHealth } from '@/lib/storage/providers/adapters/httpsBlob'
import { probePersonalServer } from '@/lib/storage/providers/personalServerProvider'
import { DEFAULT_SERVER_CAP_BYTES, listPersonalServers, newServerId, sealServerCredentials, unsealServerCredentials, upsertPersonalServer } from '@/lib/storage/providers/personalServerStore'

/** Its password and its port, as that program keeps them. */
function keys(name: string) {
  if (path.basename(name) !== name || name.startsWith('.')) return null
  try {
    const at = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'swarmos-personal-server/servers', name)
    const [token, port] = fs.readFileSync(at, 'utf8').split('\n')
    return token && /^\d+$/.test(port) ? { token, url: `http://localhost:${port}` } : null
  } catch { return null }
}

export async function personalServer(name: string, link: boolean): Promise<{ linked: boolean } | { error: string }> {
  const user = getCurrentUser()
  if (!user || isGuestUser(user)) return { error: 'account' }
  const its = keys(name)
  if (!its) return { error: 'name' }
  // Two servers can have had the same address, one after the other, so it is the password too that says which one it is.
  for (const { id, url } of listPersonalServers()) {
    if (url.replace(/\/$/, '') === its.url && (await unsealServerCredentials(id, user.id))?.token === its.token) return { linked: true }
  }
  if (!link) return { linked: false }
  const { ok, used = 0, cap = DEFAULT_SERVER_CAP_BYTES } = await httpsBlobHealth(its.url, { token: its.token }).catch(() => ({ ok: false, used: 0, cap: 0 }))
  if (!ok) return { error: 'silent' }
  const id = newServerId()
  await sealServerCredentials(id, { token: its.token }, user.id)
  upsertPersonalServer({ id, name, kind: 'https-blob', url: its.url, scope: 'private', capBytes: cap, usedBytes: used, paused: false, createdAt: Date.now() })
  await probePersonalServer(id, user.id)
  return { linked: true }
}
