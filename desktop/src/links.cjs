'use strict'

// Opens the links that other programs hand to the app: swarm:// links, such as an invite in a mail, and where the
// system sends web links here (SwarmOS), those too, such as one clicked in a document.

const { readAddress, isWeb, opensHere } = require('./address.cjs')
const { MAX_TABS } = require('./tabs.cjs')

const SCHEME = 'swarm'

/** The page of SWARM a swarm:// link leads to, or null for anything else. */
function linkPath(link) {
  return /^swarm:\/\/\S+$/i.test(link) ? readAddress(link)?.path ?? null : null
}

/**
 * What a link from another program opens: a page of SWARM as its path, a website this app shows itself as its
 * address, or null. A web link to SWARM's own address is a page of SWARM. Nothing else is taken: no file, no other
 * kind of link, and no address with a name and password in it.
 */
function linkPlace(link) {
  if (typeof link !== 'string') return null
  const path = linkPath(link)
  if (path) return path
  if (!/^https?:\/\/\S+$/i.test(link)) return null
  const read = readAddress(link)
  if (read?.path) return read.path
  return read?.external && isWeb(read.external) && opensHere(read.external) ? read.external : null
}

/** The link the app was started with, as a page of SWARM or a website, or null. */
function pathIn(argv) {
  for (const word of argv.slice(1)) {
    const place = linkPlace(word)
    if (place) return place
  }
  return null
}

/** The tabs of the last time with the link's page after them, on screen. */
function withLink(saved, path) {
  if (!path) return saved
  const paths = [...(saved?.paths ?? []).slice(0, MAX_TABS - 1), path]
  return { paths, active: paths.length - 1 }
}

/**
 * Tells the system that this app opens swarm:// links. Only on Windows: a Mac and the .deb
 * learn it from their package (`protocols` in electron-builder.yml), and an AppImage has no
 * place in the system. The portable app runs from a folder that is gone once it ends, so its own file is named.
 */
function registerLinks(app, { platform = process.platform, env = process.env, execPath = process.execPath } = {}) {
  if (platform !== 'win32' || !app.isPackaged) return
  // After "--" nothing in a link can be taken for a switch.
  app.setAsDefaultProtocolClient(SCHEME, env.PORTABLE_EXECUTABLE_FILE ?? execPath, ['--'])
}

module.exports = { linkPath, linkPlace, pathIn, withLink, registerLinks }
