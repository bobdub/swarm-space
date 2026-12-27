'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app } = require('electron')

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-menus-')))

const { appMenu } = require('../../src/menus.cjs')
const { startAppUpdate } = require('../../src/appUpdate.cjs')

function main() {
  const did = []
  const window = { open: (page) => did.push(page), update: () => did.push('update') }
  const newest = () => {
    const item = appMenu({ current: () => window, openWindow() {} }).getMenuItemById('newest')
    item.click()
    return { label: item.label, sign: !!item.icon && !item.icon.isEmpty?.() }
  }
  const update = startAppUpdate(app, async () => { throw new Error('No network here') })
  const before = newest()
  update.ready = '99.0.0'
  console.log(`RESULT ${JSON.stringify({ before, after: newest(), did })}`)
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
