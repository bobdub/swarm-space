'use strict'

const list = document.getElementById('list')
const said = document.getElementById('said')
const form = document.getElementById('form')

async function show() {
  const all = await window.servers.list()
  list.replaceChildren(...all.map(({ name, address: at }) => {
    const row = document.createElement('li')
    const words = document.createElement('div')
    const address = document.createElement('small')
    const remove = document.createElement('button')
    words.textContent = name
    address.textContent = at
    words.append(address)
    remove.type = 'button'
    remove.textContent = 'Remove'
    remove.setAttribute('aria-label', `Remove ${name}`)
    remove.addEventListener('click', async () => {
      said.textContent = await window.servers.remove(at) || 'Removed. It counts from the next time SWARM connects.'
      await show()
    })
    row.append(words, remove)
    return row
  }))
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const wrong = await window.servers.add({ name: document.getElementById('name').value, address: document.getElementById('address').value })
  said.textContent = wrong || 'Added. It counts from the next time SWARM connects: refresh the page to use it now.'
  if (!wrong) form.reset()
  await show()
})

show()
