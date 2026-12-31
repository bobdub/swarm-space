'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('servers', {
  list: () => ipcRenderer.invoke('servers:list'),
  // Both give back what went wrong, or nothing.
  add: (said) => ipcRenderer.invoke('servers:add', said),
  remove: (url) => ipcRenderer.invoke('servers:remove', url)
})
