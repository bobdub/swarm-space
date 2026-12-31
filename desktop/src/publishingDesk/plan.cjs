'use strict'

// What a card is, and what may be asked of one. Nothing here touches Electron, the disk or the network.

const { randomUUID } = require('node:crypto')

/** `sends`: Swarm Browser posts there by itself. The others remind the person, with the words ready. */
const APPS = {
  swarm: { name: 'Swarm Space', sends: true, longest: 5000 },
  mintme: { name: 'MintMe', sends: true, longest: 1000 },
  x: { name: 'X', sends: false, longest: 25_000 },
  facebook: { name: 'Facebook', sends: false, longest: 60_000 },
  minds: { name: 'Minds', sends: false, longest: 20_000 }
}

const DEFAULT_WORDS = '{title}\n\n{link}'
const LONGEST_TITLE = 100
const LONGEST_WORDS = 5000
/** The 200 songs fit in one go, and nobody pastes a mistake of a million lines. */
const MOST_LINKS = 366
const MOST_CARDS = 5000
const DAY = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const YOUTUBE = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']

/** The id of a YouTube video, or null for any other address. */
function videoIn(text) {
  let url
  try { url = new URL(text) } catch { return null }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const parts = url.pathname.split('/').filter(Boolean)
  let id = null
  if (url.hostname === 'youtu.be') id = parts[0]
  else if (YOUTUBE.includes(url.hostname)) id = parts[0] === 'watch' ? url.searchParams.get('v') : ['live', 'shorts', 'embed'].includes(parts[0]) ? parts[1] : null
  return /^[\w-]{11}$/.test(id ?? '') ? id : null
}

/** Always the same plain address, without whatever a pasted link carried along. */
const linkOf = (videoId) => `https://www.youtube.com/watch?v=${videoId}`

/** One video a line: its link, and its title after it if the person wants to give one. */
function readLines(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (!lines.length) throw new Error('Paste a YouTube link first.')
  if (lines.length > MOST_LINKS) throw new Error(`Paste at most ${MOST_LINKS} links at once.`)
  const videos = lines.map((line, i) => {
    const [link, ...rest] = line.split(/\s+/)
    const videoId = videoIn(link)
    if (!videoId) throw new Error(lines.length > 1 ? `Line ${i + 1} does not start with a YouTube link.` : 'That is not a link to a YouTube video.')
    return { videoId, title: rest.join(' ').replace(/^[|–—-]\s+/, '').slice(0, LONGEST_TITLE) }
  })
  const seen = new Set()
  for (const { videoId } of videos) {
    if (seen.has(videoId)) throw new Error(`${linkOf(videoId)} is in the list twice.`)
    seen.add(videoId)
  }
  return videos
}

const two = (n) => String(n).padStart(2, '0')
/** The day it is here, on this computer's own calendar. */
const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` }

/** The same time on the clock every day, also when daylight saving begins or ends. */
function dueAt({ day, time }) {
  const [y, m, d] = day.split('-').map(Number)
  const [h, min] = time.split(':').map(Number)
  return new Date(y, m - 1, d, h, min).getTime()
}

function isDay(day) {
  return DAY.test(day) && dayOf(dueAt({ day, time: '12:00' })) === day
}

function daysAfter(day, days) {
  const [y, m, d] = day.split('-').map(Number)
  return dayOf(new Date(y, m - 1, d + days, 12).getTime())
}

/** A day and time that are still to come, or it throws. */
function readWhen({ day, time } = {}, now) {
  if (!isDay(String(day)) || !TIME.test(String(time))) throw new Error('Choose a date and a time.')
  if (dueAt({ day, time }) < now - 60_000) throw new Error('That time has already passed. Choose a later one.')
  return { day, time }
}

/** The words as they go out. */
const fill = (words, { title, videoId }) =>
  words.replaceAll('{title}', () => title).replaceAll('{link}', () => linkOf(videoId)).trim()

function readWords(words, app, card) {
  const text = String(words ?? '').trim()
  if (!text) throw new Error(`Write what to say on ${APPS[app].name}.`)
  if (text.length > LONGEST_WORDS) throw new Error('Those words are too long.')
  const size = fill(text, card).length
  if (size > APPS[app].longest) throw new Error(`${APPS[app].name} takes ${APPS[app].longest} characters. This is ${size}.`)
  return text
}

/**
 * The cards for what the form asks: { links, shares: [{ app, day, time, words }] }. With several links there is one a
 * day, from the day chosen for each app on. `account` is whose Swarm Space account posts,
 * and `token` on whose page on MintMe. Both stay with the card: another account or key never takes over what was planned.
 */
function makeCards(asked, { now, account, token = null }) {
  const videos = readLines(asked?.links)
  const wanted = Array.isArray(asked?.shares) ? asked.shares : []
  if (!wanted.length) throw new Error('Choose at least one app to share on.')
  if (new Set(wanted.map(({ app }) => app)).size !== wanted.length || wanted.some(({ app }) => !Object.hasOwn(APPS, app))) throw new Error('Choose each app once.')
  if (wanted.some(({ app }) => app === 'swarm') && !account) throw new Error('Sign in to Swarm Space first, or leave it out.')
  const whens = wanted.map((share) => readWhen(share, now))
  return videos.map((video, i) => ({
    id: randomUUID(),
    ...video,
    madeAt: now,
    shares: wanted.map(({ app, words }, n) => ({
      id: randomUUID(),
      app,
      day: daysAfter(whens[n].day, i),
      time: whens[n].time,
      words: readWords(words, app, video),
      ...(app === 'swarm' && { account }),
      ...(app === 'mintme' && { token }),
      status: 'waiting'
    }))
  }))
}

/** Where these videos are already on the list or shared, for the person to say whether they mean it. */
function already(cards, added) {
  const found = []
  for (const card of added) {
    for (const { app } of card.shares) {
      if (cards.some((old) => old.videoId === card.videoId && old.shares.some((share) => share.app === app))) found.push({ videoId: card.videoId, title: card.title, app })
    }
  }
  return found
}

/** Cards from a backup that are not here. Nothing in them goes out until the person gives it a time again. */
function restored(cards, saved) {
  const here = new Set(cards.map(({ id }) => id))
  return saved.filter(({ id }) => !here.has(id)).map((card) => ({
    ...card,
    shares: card.shares.map((share) => (share.status === 'sent' ? share : { ...share, status: 'missed', note: 'From a backup. Check that it has not gone out, then choose a time.' }))
  }))
}

module.exports = { APPS, DEFAULT_WORDS, LONGEST_TITLE, MOST_CARDS, videoIn, linkOf, readLines, dayOf, dueAt, readWhen, readWords, fill, makeCards, already, restored }
