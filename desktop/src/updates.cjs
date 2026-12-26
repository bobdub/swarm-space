'use strict'

const { verify } = require('node:crypto')
const { promisify } = require('node:util')
const gunzip = promisify(require('node:zlib').gunzip)

/** Where every release of the site is published (.github/workflows/app-release.yml). */
const UPDATES = 'https://github.com/bobdub/swarm-space/releases/download/swarm-site'
const SIGNED_LIST = 'swarm-site.json'
const LARGEST_PACK = 256 * 1024 * 1024

/**
 * The public half of the key in the secret ANDROID_SIGNING_KEY. An update that
 * it did not sign is never saved, whoever serves it. Keep it equal to Updates.java.
 */
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAzKPspm/5YAl639NMhgk9
cH4xfWRQ+9KbHG9RcxtYEqx+W7+LczKPnCoItmL9t5oK0WxxZjX7lyVHph38KTbi
Z8f83nDOV6x49wniRNo5rvbFLIN6RNnyfPx9hONVspPMRvtMXmYNwV/F0rY7+U1n
KXbJegzzy9uQ/Aay/oV+hv+nFXqXyYftw/I9jX41H/yW/K0a/wakvlIuMKjWZQ77
C57eHN+mr5kAmR9MDcZd4G/wBJVBuDFSYdg+qf1dALV1YBVfoVHoofikO5IvTviT
w0V/l13FqQXUBQbDlQuD0D6AUqvXhOjaszKW8dgTt0dGb96LkCQhSfds6mEIVHae
B8G2o9B8CkceaLy/hDXGfYG2SltOcdkbFvF7LChpAuhUKiggZJhE+EwgxR4EBSmG
F7VWNzc2sRXNX0a+BQM1LtFUYLSlntWKQHwv61oHKhjAurg8YsgiaKeGqE5/ejG1
jYmrJ4/JhpzHLgW3O+PTDbk6SkUdwTCPU10b9UV1MQ8NAgMBAAE=
-----END PUBLIC KEY-----`

/** The text of a file list, once its signature is proven. Throws otherwise. */
function openSigned(raw, publicKey) {
  const { list, signature } = JSON.parse(raw)
  if (typeof list !== 'string' || typeof signature !== 'string'
    || !verify('sha256', Buffer.from(list), publicKey, Buffer.from(signature, 'base64'))) {
    throw new Error('The update is not signed by Swarm Space')
  }
  return list
}

/** The files in a pack, as [name, bytes]. The caller checks each against the signed list. */
function* readPack(bytes) {
  let at = 0
  const take = (length) => {
    if (at + length > bytes.length) throw new Error('The update is cut short')
    at += length
    return bytes.subarray(at - length, at)
  }
  const next = () => take(take(4).readUInt32BE())
  while (at < bytes.length) yield [next().toString('utf8'), next()]
}

/** Where updates come from. `fetch` is the app's own; the rest differs only in tests. */
class Updates {
  constructor(fetch, { address = UPDATES, publicKey = PUBLIC_KEY } = {}) {
    this.fetch = fetch
    this.address = address
    this.publicKey = publicKey
  }

  /** The answer for one published file, so that a large one need not be held whole. */
  async ask(name) {
    const res = await this.fetch(`${this.address}/${name}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`)
    return res
  }

  async get(name) {
    return Buffer.from(await (await this.ask(name)).arrayBuffer())
  }

  /** The text of a signed list. Throws when it isn't ours. */
  open(raw) {
    return openSigned(raw.toString('utf8'), this.publicKey)
  }

  /** The newest release's file list, as signed text. */
  async list() {
    return this.open(await this.get(SIGNED_LIST))
  }

  /** The files of a release that `names` are in, and maybe others beside them. */
  async* files(release, names) {
    const isMedia = (name) => /^(raven|sounds)\//.test(name)
    for (const [kind, wanted] of [['app', names.some((name) => !isMedia(name))], ['media', names.some(isMedia)]]) {
      if (wanted) yield* readPack(await gunzip(await this.get(`${kind}-${release}.pack`), { maxOutputLength: LARGEST_PACK }))
    }
  }
}

module.exports = { Updates }
