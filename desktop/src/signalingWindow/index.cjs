'use strict'

const path = require('node:path')
const { BrowserWindow } = require('electron')

let open = null

/** The window where a person adds the SWARM servers they want to meet people through, and takes them away. */
function showSignalingServers(servers, parent = null) {
  if (open) return open.focus()
  const window = open = new BrowserWindow({
    parent: parent ?? undefined,
    show: false,
    width: 560,
    height: 520,
    minWidth: 380,
    minHeight: 360,
    fullscreenable: false,
    autoHideMenuBar: true,
    title: 'SWARM servers',
    backgroundColor: '#14161c',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      partition: 'signaling-servers', // in memory, apart from the site's session
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
      spellcheck: false
    }
  })
  window.removeMenu()
  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())
  // contents.ipc only hears this window, unlike the shared ipcMain.
  contents.ipc.handle('servers:list', () => servers.list().map(({ name, address }) => ({ name, address })))
  contents.ipc.handle('servers:add', (_event, said) => servers.add(said))
  contents.ipc.handle('servers:remove', (_event, address) => servers.remove(address))
  window.once('ready-to-show', () => window.show())
  window.once('closed', () => { open = null })
  window.loadFile(path.join(__dirname, 'servers.html')).catch(() => window.destroy())
}

module.exports = { showSignalingServers }
