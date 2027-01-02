'use strict'

// Keys that SWARM's page made so that no script can take them out. When the person moves their account to SwarmOS (osNode.cjs),
// these have to go along, or what they close would be lost. The page puts them in its history entry under a word of its own, and
// Chromium hands this app the entry with the keys written out. Only osNode.cjs asks, and only while SwarmOS is taking an
// account over.

/** As in Chromium's V8ScriptValueSerializerForModules: a key is a host object ('\\'), 'K', and how its algorithm is written. */
const KEY = Buffer.from('\\K', 'latin1')
const AES = 1, HMAC = 2, EC = 5, PLAIN = 6
/** What comes before the usages, in numbers: AES says its name and length, HMAC its length and hash, EC its name, kind and curve. */
const BEFORE = { [AES]: 2, [HMAC]: 2, [EC]: 3, [PLAIN]: 1 }
const PRIVATE = 2

/** The keys written after `word`, or null when there are not exactly `count`. */
function keysIn(entry, word, count) {
  let at = entry.indexOf(word)
  if (at < 0) return null
  const number = () => {
    let value = 0
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = entry[at++]
      if (byte === undefined) return NaN
      value += (byte & 0x7f) * 2 ** shift
      if (byte < 0x80) return value
    }
    return NaN
  }
  const keys = []
  while (keys.length < count) {
    at = entry.indexOf(KEY, at)
    if (at < 0) return null
    at += KEY.length
    const kind = entry[at++]
    if (!Object.hasOwn(BEFORE, kind)) return null
    const said = Array.from({ length: BEFORE[kind] }, number)
    if (kind === EC && said[1] !== PRIVATE) return null
    number() // its usages, which the page knows
    const size = number()
    if (!(size > 0) || at + size > entry.length) return null
    keys.push({ format: kind === EC ? 'pkcs8' : 'raw', bytes: entry.subarray(at, at + size).toString('base64') })
    at += size
  }
  return keys
}

module.exports = { keysIn }
