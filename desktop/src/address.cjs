'use strict'

const APP_ORIGIN = 'https://swarm-space.lovable.app'

/** The app's page that the + button and Ctrl/Cmd+T open (src/pages/NewTab.tsx). */
const NEW_TAB = '/new-tab'

/** Every address that serves the same app (OFFICIAL_HOSTS in src/lib/blockchain/networkIdentity.ts). */
const APP_HOSTS = ['swarm-space.lovable.app', 'swarm-space.network', 'www.swarm-space.network']

/** What the site itself may use. Anything not listed, such as location, is refused. */
const APP_PERMISSIONS = new Set([
  'media', 'display-capture', 'speaker-selection',
  'fullscreen', 'automatic-fullscreen', 'pointerLock', 'keyboardLock', 'screen-wake-lock',
  'clipboard-read', 'clipboard-sanitized-write',
  'fileSystem', 'persistent-storage', 'notifications',
  // Personal servers and the Swarm companion run on the member's own network.
  'local-network', 'local-network-access', 'loopback-network'
])

/** What a video or project app shown inside the site may use. */
const EMBED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write'])

function parse(url) {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/** True for pages on the one address whose storage holds the member's account. */
function isAppUrl(url) {
  return parse(url)?.origin === APP_ORIGIN
}

/** The same page on the app's own address, or null when the link leads elsewhere. */
function toAppUrl(url) {
  const parsed = parse(url)
  if (!parsed || parsed.protocol !== 'https:' || parsed.port || !APP_HOSTS.includes(parsed.hostname)) return null
  return `${APP_ORIGIN}${parsed.pathname}${parsed.search}${parsed.hash}`
}

/**
 * What the address bar should do with what was typed: { path } for a page of
 * the app, { external } for the ordinary web, or null when it means nothing.
 * Words that are no address look for members' sites.
 * `home/wallet` is a page of SWARM; `garden` or `swarm://garden` is a member's
 * site, which the app shows under /sites/. `garden/about` is another page of it.
 */
function readAddress(typed) {
  const text = typed.trim()
  if (!text) return null
  const page = toAppUrl(text)
  if (page) return { path: page.slice(APP_ORIGIN.length) }
  if (/^https?:\/\//i.test(text)) return parse(text) ? { external: text } : null

  const address = text.replace(/^swarm:\/*/i, '')
  const home = /^home(?:\/(.*))?$/i.exec(address)
  if (home) return { path: `/${home[1] ?? ''}` }
  if (/^[a-z0-9][a-z0-9~-]*(\/[a-z0-9-]+)?\/?$/i.test(address)) return { path: `/sites/${address.toLowerCase().replace(/\/$/, '')}` }
  if (/^[^\s/]+\.[a-z]{2,}([/:?#]|$)/i.test(address) && parse(`https://${address}`)) return { external: `https://${address}` }
  // A colon with something straight after it is a link of a kind not opened here.
  if (/^[a-z][a-z0-9+.-]*:\S|^[./\\]/i.test(text)) return null
  return { path: `/sites?q=${encodeURIComponent(text)}` }
}

/** The other way round: what the address bar shows for a page of the app. */
function showAddress(url) {
  const page = toAppUrl(url)
  if (!page) return ''
  const { pathname, search, hash } = new URL(page)
  const site = /^\/sites\/([^/]+|(?!edit\/)[^/]+\/[^/]+)$/.exec(pathname)
  if (site) return `swarm://${site[1]}`
  return pathname === '/' && !search && !hash ? 'swarm://home' : `swarm://home${pathname}${search}${hash}`
}

/** Pages that are not places to come back to, or whose address is an invitation. */
const NOT_KEPT = /^\/(new-tab|auth|recover|hotbox)(\/|$)/

/**
 * A page's path as bookmarks, history and saved tabs keep it, or null when they
 * don't. The part after # is left out: some of our links carry a key there.
 */
function keepable(appPath) {
  const url = parse(APP_ORIGIN + appPath)
  return !url || url.origin !== APP_ORIGIN || NOT_KEPT.test(url.pathname) ? null : url.pathname + url.search
}

/** A short name for a page. Every page of the app has the same title, so it comes from the address. */
function pageTitle(appPath) {
  const url = parse(APP_ORIGIN + appPath)
  if (!url) return ''
  let words
  try { words = decodeURIComponent(url.pathname).split('/').filter(Boolean) } catch { words = [] }
  const [first = 'home', second, third] = words
  const plain = first.replace(/-/g, ' ')
  const name = plain.charAt(0).toUpperCase() + plain.slice(1)
  if (first === 'sites' && second && second !== 'edit') return second.replace(/~.*/, '') + (third ? `/${third}` : '')
  if (first === 'sites' && !second && url.searchParams.get('q')) return `Search: ${url.searchParams.get('q')}`
  if (first === 'sites' && second === 'edit') return third ? `Edit ${third.replace(/~.*/, '')}` : 'Edit a page'
  if (first === 'u' && second) return `@${second}`
  if (first === 'meetings' && second) return `Meeting: ${second}`
  return name
}

/** A Roleplay game ends when its page goes elsewhere, so its tab keeps a page of its own. A meeting's call goes on by itself (MeetingCallHost). */
function isRoom(appPath) {
  return /^\/roleplay(?![^/?#])/.test(appPath)
}

/** Games, meetings and worlds: they need the peers, which one running page has at a time. The same pages as in hasOwnCall (src/lib/meeting/meetingCall.ts), and meetings. */
function needsPeers(appPath) {
  return isRoom(appPath) || /^\/(brain|brain-dev|projects\/[^/?#]+\/hub)(?![^/?#])|^\/meetings\/[^/?#]+\/[^/?#]/.test(appPath)
}

/** Links that may be handed to the system: the web, mail and phone, never other programs. */
function isSystemLink(url) {
  return ['https:', 'http:', 'mailto:', 'tel:'].includes(parse(url)?.protocol)
}

/** `topUrl` is the page in the window, `askingUrl` the frame that asks. */
function isAllowed(permission, topUrl, askingUrl) {
  if (!isAppUrl(topUrl)) return false
  return (isAppUrl(askingUrl) ? APP_PERMISSIONS : EMBED_PERMISSIONS).has(permission)
}

module.exports = { APP_ORIGIN, NEW_TAB, isAppUrl, toAppUrl, readAddress, showAddress, keepable, pageTitle, isRoom, needsPeers, isSystemLink, isAllowed }
