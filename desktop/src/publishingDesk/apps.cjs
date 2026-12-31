'use strict'

// The ways out. Each goes to one address that is written here, and a key goes nowhere but to its own app.

const { isAppUrl } = require('../address.cjs')
const { linkOf } = require('./plan.cjs')

const MINTME = 'https://www.mintme.com/dev/api/v2/auth/user/tokens/'
const WAIT_MS = 60_000
/** What Chromium says when a request never left, so nothing can have been posted. */
const NEVER_LEFT = /ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|CONNECTION_REFUSED|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED|CERT_)/

const flat = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

/** `fetch` must refuse redirects itself where one is asked to: a key must never follow one to another address. */
function mintMe({ fetch, key }) {
  /** Posts, and nothing else MintMe's key could do: this module asks for no other address. */
  const ask = (method, { id, secret, token }, { query = '', body } = {}) => fetch(`${MINTME}${encodeURIComponent(token)}/posts${query}`, {
    method,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'X-API-ID': id, 'X-API-KEY': secret, accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(WAIT_MS)
  })
  const said = async (res) => { try { return await res.json() } catch { return null } }
  const link = (url) => (typeof url === 'string' && url.startsWith('https://www.mintme.com/') ? url : null)

  return {
    /** Null when the key opens this token's posts, or what is wrong. Nothing is posted. */
    async check(keys) {
      let res
      try { res = await ask('GET', keys, { query: '?limit=1' }) } catch { return 'MintMe could not be reached. Try again in a moment.' }
      if (res.ok) return null
      if (res.status === 401) return 'MintMe does not know that key.'
      if (res.status === 404) return 'That token is not found among yours on MintMe.'
      return `MintMe refused (${res.status}). Try again later.`
    },

    async send({ title, text, share }) {
      const keys = key()
      if (!keys) return { refused: 'Add your MintMe key first.' }
      if (keys.token !== share.token) return { refused: `This was planned for ${share.token}, and the key is for ${keys.token}. Remove it and plan it again.` }
      let res
      try {
        res = await ask('POST', keys, { body: { title, content: text } })
      } catch (error) {
        return NEVER_LEFT.test(`${error.message} ${error.cause?.message ?? ''}`) ? { later: 'There was no connection to MintMe.' } : { unclear: 'no answer' }
      }
      const answer = await said(res)
      if (res.status === 201) return { sent: true, url: link(answer?.url), remoteId: answer?.id ? String(answer.id) : null }
      if (res.status === 429) return { later: 'MintMe was too busy.' }
      if (res.status === 401) return { refused: 'MintMe does not accept the key any more. Add a new one.' }
      if (res.status === 403) {
        if (answer?.errorCode === 'POST_LIMIT_REACHED') return { refused: "MintMe's limit of posts for today is reached. Choose another day." }
        return { refused: answer?.message === 'View only' ? 'This key can only look. Add one that may post.' : 'MintMe did not allow this post.' }
      }
      if (res.status >= 400 && res.status < 500) return { refused: `MintMe did not take it: ${flat(answer?.message).slice(0, 200) || res.status}` }
      return { unclear: `answer ${res.status}` }
    },

    async find({ title, text, share, taken = new Set() }) {
      const keys = key()
      if (keys?.token !== share.token) throw new Error('There is no key for that token')
      const res = await ask('GET', keys, { query: '?limit=50' })
      const posts = res.ok ? await said(res) : null
      if (!Array.isArray(posts)) throw new Error('MintMe did not answer')
      const found = posts.find((post) => flat(post.title) === flat(title) && flat(post.content) === flat(text) && !taken.has(String(post.id)) &&
        // Five minutes for clocks that differ.
        Date.parse(post.createdAt) >= share.started - 5 * 60_000)
      return found ? { url: link(found.url), remoteId: String(found.id) } : null
    }
  }
}

/** SWARM's own page posts, because only it holds the member's account (src/lib/apps/deskShares.ts). It is told the words and never a key. */
function swarmSpace({ page }) {
  const ask = async (asked) => {
    const contents = page()
    if (!contents || contents.isDestroyed() || !isAppUrl(contents.getURL()) || contents.isLoadingMainFrame()) return null
    let timer
    const late = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('no answer')), WAIT_MS) })
    try {
      // The page cancels the event to say that it will answer. A release of SWARM from before this doesn't.
      return await Promise.race([late, contents.executeJavaScript(
        `new Promise((answer) => { if (dispatchEvent(new CustomEvent('swarm:desk', { cancelable: true, detail: { ask: ${JSON.stringify(asked)}, answer } }))) answer(null) })`)])
    } finally {
      clearTimeout(timer)
    }
  }
  return {
    /** Who is signed in, as { id, name }, or null. */
    async who() {
      const answer = await ask({ what: 'who' }).catch(() => null)
      return typeof answer?.id === 'string' ? { id: answer.id, name: String(answer.name ?? '').slice(0, 80) } : null
    },
    async send({ text, share }) {
      const answer = await ask({ what: 'post', id: share.id, text, account: share.account.id })
      if (!answer) return { later: 'Swarm Space was not open.' }
      if (answer.sent === true) return { sent: true, url: `/posts/${encodeURIComponent(answer.postId)}`, remoteId: String(answer.postId) }
      if (typeof answer.later === 'string') return { later: answer.later.slice(0, 200) }
      if (typeof answer.refused === 'string') return { refused: answer.refused.slice(0, 200) }
      return { unclear: 'no clear answer' }
    },
    async find({ share }) {
      const answer = await ask({ what: 'find', id: share.id })
      if (!answer) throw new Error('Swarm Space was not open')
      return answer.postId ? { url: `/posts/${encodeURIComponent(answer.postId)}`, remoteId: String(answer.postId) } : null
    }
  }
}

/** Asks YouTube's public preview for a video, with no account and no key. Unlisted videos count as watchable. */
function youTube({ fetch }) {
  return async (videoId) => {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(linkOf(videoId))}`, {
      redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(WAIT_MS)
    })
    // Private, taken away, not out yet, or no such video.
    if ([400, 401, 403, 404].includes(res.status)) return null
    if (!res.ok) throw new Error(`YouTube answered ${res.status}`)
    const { title, author_name: channel } = await res.json()
    return { title: flat(title), channel: flat(channel) }
  }
}

/** Where a person posts by hand, with as much filled in as the app takes. */
const BY_HAND = {
  x: ({ text }) => `https://x.com/intent/post?text=${encodeURIComponent(text)}`,
  facebook: ({ videoId }) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(linkOf(videoId))}`,
  minds: () => 'https://www.minds.com/'
}

module.exports = { mintMe, swarmSpace, youTube, BY_HAND }
