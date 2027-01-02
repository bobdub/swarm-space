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

/**
 * { address, url } of a server, or null for one that is not taken. People write and see `address`, which is
 * swarm://<name>; only this program knows the `url` behind it. It is encrypted on the internet, always. In one's own
 * home there is nobody to certify an address such as 192.168.1.4, so there it is not. An address copied from elsewhere
 * (https://, wss://) is taken too, unless it asks for less, or for more than there is.
 */
function toServer(said) {
  if (typeof said !== 'string') return null
  const [, scheme = 'swarm', rest] = /^(?:([a-z]+):\/\/)?(.*)$/is.exec(said.trim()) ?? []
  const asks = { swarm: 'any', https: 'encrypted', wss: 'encrypted', http: 'plain', ws: 'plain' }[scheme.toLowerCase()]
  if (!asks || !rest) return null
  let url
  try {
    url = new URL(`wss://${rest}`)
    // Read again, for the port each kind has when none is named.
    if (isPrivate(url.hostname)) url = new URL(`ws://${rest}`)
  } catch {
    return null
  }
  const { protocol, hostname: host } = url
  if (url.username || url.password || url.search || url.hash) return null
  if (asks === (protocol === 'wss:' ? 'plain' : 'encrypted')) return null
  // This computer's own is found without being added.
  if (host === 'localhost' || host.endsWith('.localhost') || /^(127|0|169\.254)\./.test(host) || host.startsWith('[')) return null
  if (url.pathname === '/') url.pathname = PATH
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  if (url.href.length > 300) return null
  return { address: `swarm://${url.host}${url.pathname.slice(0, -1)}`, url: url.href }
}

const toName = (said) => String(said ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 40)

class SignalingServers {
  constructor(file) {
    this.file = file
  }

  /** [{ name, address, url }], checked again each time: the file is only a file. */
  list() {
    try {
      const said = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      return said.flatMap((each) => {
        const server = toServer(each?.address)
        return server ? [{ name: toName(each?.name) || new URL(server.url).hostname, ...server }] : []
      }).slice(0, MOST)
    } catch {
      return []
    }
  }

  /** Adds one, and gives back what is wrong, or nothing. */
  add({ name, address } = {}) {
    const server = toServer(address)
    const all = this.list()
    if (!server) return 'That is no address of a SWARM server. It looks like swarm://signal.example.org.'
    if (all.some((each) => each.url === server.url)) return 'That server is on the list already.'
    if (all.length >= MOST) return `There is room for ${MOST} servers. Remove one first.`
    return this.save([...all, { name: toName(name), address: server.address }])
  }

  remove(address) {
    return this.save(this.list().filter((each) => each.address !== address))
  }

  save(all) {
    try {
      fs.writeFileSync(`${this.file}.new`, JSON.stringify(all.map(({ name, address }) => ({ name, address }))))
      fs.renameSync(`${this.file}.new`, this.file)
      return ''
    } catch {
      return 'The list could not be saved.'
    }
  }
}

/**
 * The signaling of this computer's own SwarmOS: the service that starts with it, or else the mounted Personal Server's.
 * Its `password` shows that we are this person's own program. The page is never told it.
 */
function ownDoor({ run = process.env.XDG_RUNTIME_DIR, find = mountedServer } = {}) {
  if (process.platform !== 'linux') return null
  let found = null
  try {
    const [port, password] = run ? fs.readFileSync(path.join(run, 'swarmos-signaling'), 'utf8').split('\n') : []
    if (port === String(OS_PORT) && /^[0-9a-f]{64}$/.test(password)) found = { port, password }
  } catch { /* the service does not run */ }
  found ??= find()
  return found && { id: 'swarmos', url: `ws://127.0.0.1:${found.port}${PATH}`, local: true, password: found.password }
}

/** Every door after this computer and its network, in the order they are asked in. PeerJS Cloud is always there, and last. */
const findDoors = (servers, own = ownDoor) => [
  own(),
  ...servers.list().map(({ url }) => ({ id: url, url })),
  CLOUD
].filter(Boolean)

module.exports = { SignalingServers, toServer, ownDoor, findDoors }
