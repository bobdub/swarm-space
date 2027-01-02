'use strict'

const $ = (id) => document.getElementById(id)
const PAGE = 100

let view = null
let show = 'next'
let shown = PAGE
/** The share whose time and words are being changed. */
let editing = null
/** Set by "Schedule" when the same video is on the list already: pressing it once more means it. */
let again = null
let saidTimer

function say(text) {
  clearTimeout(saidTimer)
  $('said').textContent = text ?? ''
  if (text) saidTimer = setTimeout(() => { $('said').textContent = '' }, 9000)
}

/** Asks Swarm Browser for something, shows what is there now, and gives the answer, or undefined when it was refused. */
async function ask(name, value) {
  const { given, wrong, view: next } = await window.desk.ask(name, value)
  view = next
  draw()
  if (wrong) say(wrong)
  return wrong ? undefined : given
}

function make(tag, { text, ...rest } = {}, ...inside) {
  const element = Object.assign(document.createElement(tag), rest)
  if (text !== undefined) element.textContent = text
  element.append(...inside)
  return element
}

const button = (text, click, label) => {
  const element = make('button', { type: 'button', text })
  if (label) element.setAttribute('aria-label', label)
  element.addEventListener('click', click)
  return element
}

const two = (n) => String(n).padStart(2, '0')
const dayText = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
const whenText = ({ day, time }) => new Date(`${day}T${time}`).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const nameOf = (app) => view.apps.find(({ id }) => id === app).name

// The form

function drawChoices() {
  if ($('choices').children.length) return
  const start = new Date(Date.now() + 60 * 60_000)
  for (const { id, name, sends, longest } of view.apps) {
    const pick = make('input', { type: 'checkbox', id: `pick-${id}` })
    const details = make('div', { className: 'details', hidden: true },
      make('div', { className: 'when' },
        make('label', { text: 'Date ' }, make('input', { type: 'date', id: `day-${id}`, value: dayText(start) })),
        make('label', { text: 'Time ' }, make('input', { type: 'time', id: `time-${id}`, value: `${two(start.getHours())}:00` }))),
      make('label', { text: `Words, up to ${longest.toLocaleString()} characters. {title} and {link} are filled in for you. ` },
        make('textarea', { id: `words-${id}`, rows: 4, value: view.words })))
    pick.addEventListener('change', () => { details.hidden = !pick.checked; again = null })
    $('choices').append(make('div', { className: 'choice' },
      make('label', { className: 'pick' }, pick, name, make('small', { text: sends ? 'Posts by itself' : 'Reminds you' })), details))
  }
}

const asked = () => ({
  links: $('links').value,
  shares: view.apps.filter(({ id }) => $(`pick-${id}`).checked).map(({ id }) => ({
    app: id, day: $(`day-${id}`).value, time: $(`time-${id}`).value, words: $(`words-${id}`).value
  }))
})

const HELP = $('found').textContent
let looking = 0
$('links').addEventListener('input', () => { again = null })
$('links').addEventListener('change', async () => {
  const links = $('links').value.trim()
  const mine = ++looking
  $('found').textContent = HELP
  if (!links) return
  const found = await ask('titles', links)
  if (!found || mine !== looking) return
  const several = links.split('\n').filter((line) => line.trim()).length
  const first = found.out ? `${found.title}${found.channel ? `, from ${found.channel}` : ''}` : "This video can't be watched yet. It is shared only once it can."
  $('found').textContent = several > 1 ? `${several} videos, one a day. The first: ${first}` : first
})

$('schedule').addEventListener('submit', async (event) => {
  event.preventDefault()
  const wants = asked()
  const key = JSON.stringify(wants)
  const given = await ask('schedule', { ...wants, again: again === key })
  if (!given) return
  if (given.twice) {
    again = key
    const [first] = given.twice
    const more = given.twice.length - 1
    return say(`${first.title || 'This video'} is on your list for ${nameOf(first.app)} already${more ? `, and ${more} more like it` : ''}. Press Schedule again to share it twice.`)
  }
  again = null
  $('links').value = ''
  $('found').textContent = HELP
  show = 'next'
  open('list')
  say(given.added === 1 ? 'Scheduled.' : `${given.added} videos scheduled, one a day.`)
})

// The list

const GROUPS = {
  now: (status) => ['yours', 'failed', 'missed', 'unclear'].includes(status),
  next: (status) => status === 'waiting' || status === 'sending',
  sent: (status) => status === 'sent'
}

function about({ app, status, note, sentAt, next, ...share }) {
  if (status === 'sent') return `Sent ${new Date(sentAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
  if (status === 'sending') return 'Being sent now'
  if (status === 'yours') return `It is time to post this on ${nameOf(app)}.`
  if (status === 'unclear') return next ? `${note} Looking for it on ${nameOf(app)}.` : `${note} Look on ${nameOf(app)} yourself before you send it again.`
  if (status === 'waiting') return note ? `${whenText(share)}. ${note} It is tried again.` : whenText(share)
  return note
}

function editor(card, share) {
  const day = make('input', { type: 'date', value: GROUPS.next(share.status) ? share.day : dayText(new Date()) })
  const time = make('input', { type: 'time', value: share.time })
  const words = make('textarea', { rows: 4, value: share.words })
  const title = make('input', { value: card.title, maxLength: 100, placeholder: 'As on YouTube' })
  const form = make('form', {},
    make('label', { text: 'Title ' }, title),
    make('div', { className: 'when' }, make('label', { text: 'Date ' }, day), make('label', { text: 'Time ' }, time)),
    make('label', { text: 'Words ' }, words),
    make('div', { className: 'row' }, make('button', { type: 'submit', text: 'Save' }), button('Cancel', () => { editing = null; draw() })))
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (title.value.trim() !== card.title && await ask('rename', { id: card.id, title: title.value }) === undefined) return
    if (await ask('move', { id: share.id, day: day.value, time: time.value, words: words.value }) === undefined) return
    editing = null
    draw()
    say('Saved.')
  })
  return form
}

function row({ card, share }) {
  const title = share.title || card.title || `youtube.com/watch?v=${card.videoId}`
  const of = `${title} on ${nameOf(share.app)}`
  const { status, id } = share
  const buttons = []
  const add = (text, click) => buttons.push(button(text, click, `${text}: ${of}`))
  if (status === 'yours') {
    add(`Open ${nameOf(share.app)}`, async () => { if (await ask('openApp', id) !== undefined) say('Your words are copied. Paste them if they are not there already.') })
    add('Copy the words', async () => { if (await ask('copy', id) !== undefined) say('Copied.') })
    add('Done', () => ask('wentOut', id))
  }
  if (status === 'unclear' && !share.next) add('It went out', () => ask('wentOut', id))
  if (status === 'missed' || (status === 'failed') || (status === 'unclear' && !share.next)) add(status === 'unclear' ? 'It did not, send it again' : 'Send now', () => ask('sendNow', id))
  if (status !== 'sent' && status !== 'sending' && !(status === 'unclear' && share.next)) add('Change', () => { editing = id; draw() })
  if (status === 'sent' && share.url) add('See it', () => ask('openPost', id))
  if (status !== 'sending') add('Remove', () => ask('remove', id))
  const line = make('li', {},
    make('strong', { text: title }),
    make('p', { text: `${nameOf(share.app)}${share.account?.name ? ` as ${share.account.name}` : ''}${share.token ? `, on the page of ${share.token}` : ''}` }),
    make('p', { className: GROUPS.now(status) || share.note ? 'why' : '', text: about(share) }))
  line.append(editing === id ? editor(card, share) : make('div', { className: 'row' }, ...buttons))
  return line
}

function drawList() {
  const all = view.cards.flatMap((card) => card.shares.map((share) => ({ card, share })))
  for (const each of document.querySelectorAll('[data-show]')) {
    const count = all.filter(({ share }) => GROUPS[each.dataset.show](share.status)).length
    each.textContent = `${{ now: 'Needs you', next: 'Coming up', sent: 'Sent' }[each.dataset.show]} (${count})`
    each.setAttribute('aria-pressed', String(each.dataset.show === show))
  }
  // What is being typed stays, whatever happens to the others meanwhile.
  if (editing && $('shares').querySelector('form') && all.some(({ share }) => share.id === editing && share.status !== 'sending')) return
  const mine = all.filter(({ share }) => GROUPS[show](share.status))
    .sort(show === 'sent' ? (a, b) => b.share.sentAt - a.share.sentAt : (a, b) => `${a.share.day}${a.share.time}`.localeCompare(`${b.share.day}${b.share.time}`))
  $('shares').replaceChildren(...(mine.length ? mine.slice(0, shown).map(row) : [make('li', { text: { now: 'Nothing needs you.', next: 'Nothing is planned.', sent: 'Nothing has gone out yet.' }[show] })]))
  $('more').hidden = mine.length <= shown
}

for (const each of document.querySelectorAll('[data-show]')) {
  each.addEventListener('click', () => { show = each.dataset.show; shown = PAGE; editing = null; $('shares').replaceChildren(); draw() })
}
$('more').addEventListener('click', () => { shown += PAGE; draw() })

// Everything else

const TABS = ['add', 'list', 'apps']
function open(name) {
  say('')
  for (const each of TABS) {
    $(each).hidden = each !== name
    $(`tab-${each}`).setAttribute('aria-selected', String(each === name))
    $(`tab-${each}`).tabIndex = each === name ? 0 : -1
  }
  draw()
}
TABS.forEach((name, i) => {
  $(`tab-${name}`).addEventListener('click', () => open(name))
  $(`tab-${name}`).addEventListener('keydown', ({ key }) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[key]
    if (!step) return
    const next = TABS[(i + step + TABS.length) % TABS.length]
    open(next)
    $(`tab-${next}`).focus()
  })
})

function draw() {
  for (const each of ['new', 'locked', 'open']) $(each).hidden = view.state !== each
  if (view.state !== 'open') {
    $('shares').replaceChildren()
    editing = null
    return
  }
  $('pause').textContent = view.paused ? 'Go on' : 'Pause everything'
  $('paused').hidden = !view.paused
  $('keys-lost').hidden = !view.keysLost
  $('closes').hidden = view.keepsOpen
  $('mintme').hidden = !!view.mintme
  $('mintme-there').hidden = !view.mintme
  $('mintme-token').textContent = view.mintme ? `Posts on the page of ${view.mintme.token}. The key is locked away and is never shown again.` : ''
  $('hides').textContent = view.hides
    ? 'This window stays out of recordings, OBS and shared screens.'
    : 'On Linux this window can be seen in recordings and shared screens, so keep it closed while you are live.'
  drawChoices()
  drawList()
}

/** Sends a form with fields that must not stay on screen. */
function secret(form, name, read, done) {
  $(form).addEventListener('submit', async (event) => {
    event.preventDefault()
    const value = read()
    if (value === undefined) return
    const press = $(form).querySelector('[type=submit]')
    press.disabled = true
    const given = await ask(name, value)
    press.disabled = false
    if (given === undefined) return
    $(form).reset()
    done?.(given)
  })
}

secret('create', 'create', () => {
  const [first, second] = [$('create-pass').value, $('create-again').value]
  if (first.length < view.shortest) return void say(`Use at least ${view.shortest} characters.`)
  if (first !== second) return void say('The two are not the same.')
  return first
}, () => open('add'))
secret('unlock', 'open', () => $('unlock-pass').value, () => {
  show = view.cards.some(({ shares }) => shares.some(({ status }) => GROUPS.now(status))) ? 'now' : 'next'
  open(view.cards.length ? 'list' : 'add')
})
secret('mintme', 'setMintMe', () => ({ token: $('mintme-name').value, id: $('mintme-id').value, secret: $('mintme-secret').value }), () => say('MintMe accepted the key. Nothing was posted.'))
secret('restore', 'restore', () => $('restore-pass').value, (given) => { if (given) say(given.added ? `${given.added} restored. Give each a new time under Needs you.` : 'Everything in that backup is here already.') })

$('start-over').addEventListener('click', () => ask('startOver'))
$('lock').addEventListener('click', () => ask('lock'))
$('pause').addEventListener('click', () => ask('pause', !view.paused))
$('keep-open').addEventListener('click', () => ask('keepOpen', true))
$('mintme-forget').addEventListener('click', () => ask('forgetMintMe'))
$('back-up').addEventListener('click', async () => { if (await ask('backUp')) say('Backup saved.') })

window.desk.whenChanged(() => ask('view'))
ask('view').then(() => open('add'))
