'use strict'

// The SWARM servers this person added for signaling, a friend's or a public one, by name. They are added in a window of
// this program (signalingWindow/) and never by a page: SWARM's page doesn't learn their addresses either. Such a server
// passes on how two peers can reach each other, and nothing else (`/signaling` in os/files/usr/lib/swarmos/personal-server-run).

const fs = require('node:fs')
const path = require('node:path')
const { mountedServer } = require('./mintmeBridge.cjs')
const { CLOUD } = require('./nearby/doors.cjs')

const MOST = 4
/** As in personal-server-run (SIGNALING) and swarmos-signaling.service. */
const PATH = '/signaling/'
const OS_PORT = 7776

const isPrivate = (host) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d+\.\d+(\.\d+)?$/.test(host)

/** The address as it is kept, or null for one that is not taken. Only a server in one's own home may do without encryption. */
function toServer(said) {
  if (typeof said !== 'string') return null
  let url
  try {
    const words = said.trim()
    url = new URL(/^[a-z]+:\/\//i.test(words) ? words : `wss://${words}`)
  } catch {
    return null
  }
  if (url.protocol === 'https:' || url.protocol === 'http:') url = new URL(url.href.replace(/^http/, 'ws'))
  const { protocol, hostname: host } = url
  if (url.username || url.password || url.search || url.hash) return null
  if (protocol !== 'wss:' && !(protocol === 'ws:' && isPrivate(host))) return null
  // This computer's own is found without being added.
  if (host === 'localhost' || host.endsWith('.localhost') || /^(127|0|169\.254)\./.test(host) || host.startsWith('[')) return null
  if (url.pathname === '/') url.pathname = PATH
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.href.length <= 300 ? url.href : null
}

const toName = (said) => String(said ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 40)

class SignalingServers {
  constructor(file) {
    this.file = file
  }

  /** [{ name, url }], checked again each time: the file is only a file. */
  list() {
    try {
      const said = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      return said.flatMap((each) => {
        const url = toServer(each?.url)
        return url ? [{ name: toName(each?.name) || new URL(url).hostname, url }] : []
      }).slice(0, MOST)
    } catch {
      return []
    }
  }

  /** Adds one, and gives back what is wrong, or nothing. */
  add({ name, address } = {}) {
    const url = toServer(address)
    const all = this.list()
    if (!url) return 'That is no address of a SWARM server. It looks like wss://signal.example.org. Only a server in your own home may start with ws://.'
    if (all.some((each) => each.url === url)) return 'That server is on the list already.'
    if (all.length >= MOST) return `There is room for ${MOST} servers. Remove one first.`
    return this.save([...all, { name: toName(name), url }])
  }

  remove(url) {
    return this.save(this.list().filter((each) => each.url !== url))
  }

  save(all) {
    try {
      fs.writeFileSync(`${this.file}.new`, JSON.stringify(all))
      fs.renameSync(`${this.file}.new`, this.file)
      return ''
    } catch {
      return 'The list could not be saved.'
    }
  }
}

/** The signaling of this computer's own SwarmOS: the service that starts with it, or else the mounted Personal Server's. */
function ownDoor({ run = process.env.XDG_RUNTIME_DIR, find = mountedServer } = {}) {
  if (process.platform !== 'linux') return null
  let port = null
  try {
    if (run && fs.readFileSync(path.join(run, 'swarmos-signaling'), 'utf8').trim() === String(OS_PORT)) port = OS_PORT
  } catch { /* the service does not run */ }
  port ??= find()?.port ?? null
  return port && { id: 'swarmos', url: `ws://127.0.0.1:${port}${PATH}`, local: true }
}

/** Every door after this computer and its network, in the order they are asked in. PeerJS Cloud is always there, and last. */
const findDoors = (servers, own = ownDoor) => [
  own(),
  ...servers.list().map(({ url }) => ({ id: url, url })),
  CLOUD
].filter(Boolean)

module.exports = { SignalingServers, toServer, ownDoor, findDoors }
