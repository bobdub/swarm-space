'use strict'

const bar = window.swarmToolbar
const $ = (id) => document.getElementById(id)
const input = $('address')
let shown = ''
let loading = false
let panel = null

const EMPTY = {
  bookmarks: 'No bookmarks yet. The star beside the address adds the page you are on.',
  history: 'Pages you visit are listed here, on this computer only.',
  downloads: 'Files you save are listed here.'
}
const CLEAR = { history: 'Clear history', downloads: 'Clear this list (files stay)' }
const STATES = { cancelled: 'Cancelled', failed: 'Not saved' }
const CROSS = document.querySelector('#closepanel svg')
/** The sign of a private tab, as on the button that opens one. */
const PRIVATE = document.querySelector('#newprivate svg')

for (const name of ['back', 'forward', 'home', 'newtab', 'newprivate', 'menu']) $(name).addEventListener('click', () => bar.send(name))
$('reload').addEventListener('click', () => bar.send(loading ? 'stop' : 'reload'))
$('form').addEventListener('submit', (event) => {
  event.preventDefault()
  bar.send('go', input.value)
})
input.addEventListener('focus', () => input.select())
input.addEventListener('blur', () => { input.value = shown })
input.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    input.value = shown
    bar.send('page')
  }
})

$('star').addEventListener('click', () => bar.send('star'))
$('update').addEventListener('click', () => bar.send('update'))
$('lists').addEventListener('click', () => bar.send('panel', panel ?? 'bookmarks'))
$('closepanel').addEventListener('click', () => bar.send('panel', panel))
$('clear').addEventListener('click', () => bar.send('clear'))
for (const choice of document.querySelectorAll('.choice')) {
  choice.addEventListener('click', () => { if (choice.dataset.panel !== panel) bar.send('panel', choice.dataset.panel) })
}

function make(name, className, text) {
  const made = document.createElement(name)
  if (className) made.className = className
  if (text !== undefined) made.textContent = text
  return made
}

function cross(label, action) {
  const button = make('button', 'small')
  button.title = button.ariaLabel = label
  button.append(CROSS.cloneNode(true))
  button.addEventListener('click', (event) => { event.stopPropagation(); action() })
  return button
}

/** Draws a list only when it changed, so that a press is never lost between two drawings. */
function draw(holder, items, one) {
  const now = JSON.stringify(items)
  if (holder.drawn === now) return false
  holder.drawn = now
  holder.replaceChildren(...items.map(one))
  return true
}

function drawTab({ id, title, active, private: isPrivate }) {
  const tab = make('div', isPrivate ? 'tab private' : 'tab')
  tab.role = 'tab'
  tab.tabIndex = 0
  tab.title = isPrivate ? `${title} (private tab)` : title
  tab.ariaSelected = String(active)
  if (isPrivate) tab.append(PRIVATE.cloneNode(true))
  tab.append(make('span', '', title), cross('Close tab', () => bar.send('closetab', id)))
  tab.addEventListener('click', () => bar.send('tab', id))
  tab.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target === tab) bar.send('tab', id) })
  tab.addEventListener('mousedown', (event) => { if (event.button === 1) event.preventDefault() })
  tab.addEventListener('auxclick', (event) => { if (event.button === 1) bar.send('closetab', id) })
  return tab
}

function drawRow({ key, title, address, at, state, part }) {
  const line = make('li')
  const row = make('button', 'row')
  const when = at ? new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''
  row.append(make('b', '', title), make('small', '', state === 'going' ? 'Saving' : STATES[state] ?? (when || address)))
  row.title = state ? 'Show in folder' : address
  row.disabled = !!state && state !== 'done'
  if (state === 'going') {
    const progress = make('progress')
    progress.value = part
    row.append(progress)
  }
  const open = (behind) => bar.send('row', { key, behind })
  row.addEventListener('click', (event) => open(event.ctrlKey || event.metaKey))
  row.addEventListener('auxclick', (event) => { if (event.button === 1) open(true) })
  line.append(row, state === 'going' ? cross('Cancel', () => bar.send('cancel', key)) : cross('Remove from this list', () => bar.send('forget', key)))
  return line
}

function drawPanel(shownPanel) {
  panel = shownPanel?.name ?? null
  $('panel').hidden = !panel
  $('lists').ariaExpanded = String(!!panel)
  if (!panel) return
  for (const choice of document.querySelectorAll('.choice')) choice.ariaPressed = String(choice.dataset.panel === panel)
  draw($('rows'), shownPanel.rows, drawRow)
  $('empty').textContent = shownPanel.rows.length ? '' : EMPTY[panel]
  $('clear').textContent = shownPanel.rows.length ? CLEAR[panel] ?? '' : ''
}

bar.onFocus(() => { input.focus(); input.select() })
bar.onState((state) => {
  loading = state.loading
  document.body.classList.toggle('loading', loading)
  document.body.classList.toggle('at-bottom', state.atBottom)
  $('reload').title = loading ? 'Stop' : 'Refresh'
  $('reload').ariaLabel = $('reload').title
  $('back').disabled = !state.canGoBack
  $('forward').disabled = !state.canGoForward
  $('note').textContent = state.note
  document.body.classList.toggle('private', state.private)
  $('private').hidden = !state.private
  input.placeholder = state.private ? 'Private tab: type an address, or home' : "Type a site's address, or home"
  $('update').hidden = !state.update
  $('update').title = state.update ? `Swarm Browser ${state.update} is ready` : ''
  $('star').disabled = !state.canStar
  $('star').ariaPressed = String(state.starred)
  if (draw($('tabs'), state.tabs, drawTab)) document.querySelector('.tab[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  drawPanel(state.panel)
  // Never replace what is being typed.
  if (document.activeElement !== input) input.value = state.address
  shown = state.address
})
