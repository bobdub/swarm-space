'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { runElectron } = require('./runElectron.cjs')

test('the menu item for the newest version gets it, and stands out once there is one', async () => {
  assert.deepEqual(await runElectron(path.join(__dirname, 'menus/main.cjs')), {
    before: { label: 'Get the newest version', sign: false },
    after: { label: 'Get the newest version: 99.0.0', sign: true },
    did: ['newest', 'newest']
  })
})

test('a right-click pastes in the address, in a page and in a member\'s site, and offers a site nothing else', async () => {
  const edit = ['Cut', 'Copy', 'Paste', 'Select all']
  assert.deepEqual(await runElectron(path.join(__dirname, 'menus/paste.cjs')), {
    address: { menu: edit, text: 'garden' },
    page: { menu: edit, text: 'garden' },
    site: { menu: edit, text: 'garden' },
    siteLink: null
  })
})
