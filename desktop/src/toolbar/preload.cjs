'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('swarmToolbar', {
  // name: 'go' (with what was typed), 'back', 'forward', 'reload', 'stop', 'home', 'sites' (find or create a page), 'menu' or 'page' (move to the page)
  send: (name, value) => ipcRenderer.send('toolbar', name, value),
  onState: (listener) => ipcRenderer.on('toolbar:state', (_event, state) => listener(state)),
  onFocus: (listener) => ipcRenderer.on('toolbar:focus', () => listener())
})
