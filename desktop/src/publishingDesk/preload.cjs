'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desk', {
  /** Gives { given, view } or { wrong, view }. */
  ask: (name, value) => ipcRenderer.invoke('desk', name, value),
  whenChanged: (then) => ipcRenderer.on('desk:changed', () => then())
})
