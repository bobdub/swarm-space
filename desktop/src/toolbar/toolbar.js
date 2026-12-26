'use strict'

const bar = window.swarmToolbar
const $ = (id) => document.getElementById(id)
const input = $('address')
let shown = ''
let loading = false

for (const name of ['back', 'forward', 'home', 'newtab', 'menu']) $(name).addEventListener('click', () => bar.send(name))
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
  // Never replace what is being typed.
  if (document.activeElement !== input) input.value = state.address
  shown = state.address
})
