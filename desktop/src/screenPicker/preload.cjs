'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('screenPicker', {
  getDetails: () => ipcRenderer.invoke('screen-picker:details'),
  // choice is { id, sound }, or null to cancel.
  done: (choice) => ipcRenderer.send('screen-picker:done', choice)
})
