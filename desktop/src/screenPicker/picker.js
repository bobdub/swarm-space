'use strict'

const form = document.getElementById('form')
const lists = document.getElementById('lists')
const share = document.getElementById('share')
const sound = document.getElementById('sound')

function makeItem(item) {
  const label = document.createElement('label')
  label.className = 'item'
  label.title = item.name

  const input = document.createElement('input')
  input.type = 'radio'
  input.name = 'source'
  input.value = item.id

  const preview = document.createElement('span')
  preview.className = 'preview'
  if (item.thumbnail) {
    const image = document.createElement('img')
    image.src = item.thumbnail
    image.alt = ''
    preview.append(image)
  } else {
    preview.textContent = 'No preview'
  }

  // Other programs choose their window titles, so only ever treat them as text.
  const name = document.createElement('span')
  name.className = 'name'
  name.textContent = item.name

  label.append(input, preview, name)
  label.addEventListener('dblclick', () => form.requestSubmit(share))
  return label
}

function addList(title, items) {
  if (items.length === 0) return
  const group = document.createElement('fieldset')
  const legend = document.createElement('legend')
  legend.textContent = title
  group.append(legend, ...items.map(makeItem))
  lists.append(group)
}

form.addEventListener('change', () => {
  share.disabled = !form.elements.source?.value
})

form.addEventListener('submit', (event) => {
  event.preventDefault()
  const id = new FormData(form).get('source')
  if (id) window.screenPicker.done({ id, sound: sound.checked })
})

document.getElementById('cancel').addEventListener('click', () => window.screenPicker.done(null))
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.screenPicker.done(null)
})

window.screenPicker.getDetails().then(({ items, soundOffered }) => {
  document.getElementById('sound-row').hidden = !soundOffered
  addList('Screens', items.filter((item) => item.kind === 'screen'))
  addList('Windows', items.filter((item) => item.kind === 'window'))
  if (items.length === 0) {
    const empty = document.createElement('p')
    empty.textContent = 'There is nothing to share right now.'
    lists.append(empty)
    document.getElementById('cancel').focus()
    return
  }
  // Focused but not selected, so a stray Enter can't share the screen.
  lists.querySelector('input').focus()
})
