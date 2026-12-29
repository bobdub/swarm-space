'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('swarmToolbar', {
  // name: 'go' (with what was typed), 'back', 'forward', 'reload', 'stop', 'home', 'newtab', 'newprivate', 'menu', 'page' (move to the page),
  // 'tab' and 'closetab' (with its id), 'star', 'update', 'panel' (with its name), and for the open panel 'row', 'cancel', 'forget' (with the row's key) and 'clear'
  send: (name, value) => ipcRenderer.send('toolbar', name, value),
  onState: (listener) => ipcRenderer.on('toolbar:state', (_event, state) => listener(state)),
  onFocus: (listener) => ipcRenderer.on('toolbar:focus', () => listener())
})
