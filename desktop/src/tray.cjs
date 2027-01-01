'use strict'

const path = require('node:path')
const { Menu, Tray, app, nativeImage } = require('electron')
const { isNode } = require('./nodeMode.cjs')

let tray = null

/** The sign that Swarm Browser still runs with no window, and the way back or out. */
function showTray(open) {
  if (tray) return
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 24, height: 24 })
  tray = new Tray(icon)
  tray.setToolTip(isNode() ? 'This SwarmOS is on SWARM' : 'Swarm Browser is sharing your files and sites')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Swarm Browser', click: open },
    { type: 'separator' },
    { label: isNode() ? 'Leave SWARM and quit' : 'Stop sharing and quit', click: () => app.quit() }
  ]))
  tray.on('click', open)
}

function hideTray() {
  tray?.destroy()
  tray = null
}

module.exports = { showTray, hideTray }
