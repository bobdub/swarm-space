'use strict'

const { BrowserWindow, Menu, app, clipboard } = require('electron')
const { keepsSharing, setKeepsSharing } = require('./keepSharing.cjs')
const { barAtBottom, setBarAtBottom } = require('./barPlace.cjs')
const { hasOtherCopy, otherCopyLabel, switchCopy } = require('./move/otherCopy.cjs')

/** A choice that is on or off. */
const choice = (id, label, checked, set) => ({
  id,
  label,
  type: 'checkbox',
  checked,
  click: ({ checked: on }) => {
    set(on)
    // The menu bar's own copy of this item is built once.
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    if (item) item.checked = on
  }
})

/** Settings, the bar's place, sharing, the legal documents and the version. `open` takes a page of the app. */
const moreItems = (open) => [
  { label: 'Settings', click: () => open('/settings') },
  choice('bar-at-bottom', 'Address bar at the bottom', barAtBottom(), setBarAtBottom),
  choice('keep-sharing', 'Keep sharing pinned sites when closed', keepsSharing(), setKeepsSharing),
  { type: 'separator' },
  { label: 'Terms of Service', click: () => open('/terms') },
  { label: 'Security and privacy', click: () => open('/privacy') },
  { label: 'Whitepaper', click: () => open('/whitepaper') },
  { type: 'separator' },
  { label: 'Get the newest version', click: () => open('/download') },
  ...(hasOtherCopy() ? [{ label: otherCopyLabel(), click: () => switchCopy(BrowserWindow.getFocusedWindow()) }] : []),
  { label: `Swarm Browser ${app.getVersion()}`, enabled: false }
]

/** The menu at the end of the toolbar, under its button. */
function showMainMenu(swarmWindow) {
  const { window } = swarmWindow
  const { width, height } = window.getContentBounds()
  // Where there is no room below, the menu opens upwards from here.
  const y = barAtBottom() ? height - 44 : 44
  Menu.buildFromTemplate(moreItems((page) => swarmWindow.open(page))).popup({ window, x: Math.max(0, width - 220), y })
}

/** `current` gives the SwarmWindow in front, if any. */
function appMenu({ current, openWindow }) {
  const on = (action) => () => {
    const window = current()
    if (window) action(window)
  }
  const zoom = (step) => on(({ page }) => page.setZoomLevel(step === 0 ? 0 : page.getZoomLevel() + step))
  return Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New tab', accelerator: 'CmdOrCtrl+T', click: on((w) => w.newTab()) },
        { label: 'New window', accelerator: 'CmdOrCtrl+N', click: () => openWindow() },
        { label: 'Go to address', accelerator: 'CmdOrCtrl+L', click: on((w) => w.focusAddress()) },
        { type: 'separator' },
        { label: 'Close window', accelerator: 'CmdOrCtrl+W', click: on((w) => w.window.close()) },
        { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Back', accelerator: 'Alt+Left', click: on(({ page }) => page.navigationHistory.goBack()) },
        { label: 'Forward', accelerator: 'Alt+Right', click: on(({ page }) => page.navigationHistory.goForward()) },
        { label: 'Home', accelerator: 'Alt+Home', click: on((w) => w.open('/')) },
        { label: 'Refresh', accelerator: 'CmdOrCtrl+R', click: on((w) => w.reload()) },
        { label: 'Refresh', accelerator: 'F5', visible: false, click: on((w) => w.reload()) },
        { type: 'separator' },
        { label: 'Zoom in', accelerator: 'CmdOrCtrl+Plus', click: zoom(0.5) },
        { label: 'Zoom in', accelerator: 'CmdOrCtrl+=', visible: false, click: zoom(0.5) },
        { label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: zoom(-0.5) },
        { label: 'Normal size', accelerator: 'CmdOrCtrl+0', click: zoom(0) },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { label: 'Developer tools', accelerator: 'CmdOrCtrl+Shift+I', click: on(({ page }) => page.toggleDevTools()) }
      ]
    },
    { label: 'More', submenu: moreItems((page) => on((w) => w.open(page))()) }
  ])
}

/** Electron shows no right-click menu of its own. */
function showContextMenu(window, page, params) {
  const { editFlags, isEditable, selectionText, linkURL, mediaType, misspelledWord } = params
  const items = []
  if (misspelledWord) {
    for (const word of params.dictionarySuggestions) items.push({ label: word, click: () => page.replaceMisspelling(word) })
    items.push({ type: 'separator' })
  }
  if (isEditable) items.push({ label: 'Cut', enabled: editFlags.canCut, click: () => page.cut() })
  if (isEditable || selectionText) items.push({ label: 'Copy', enabled: editFlags.canCopy, click: () => page.copy() })
  if (isEditable) {
    items.push(
      { label: 'Paste', enabled: editFlags.canPaste, click: () => page.paste() },
      { label: 'Select all', click: () => page.selectAll() }
    )
  }
  if (linkURL) items.push({ label: 'Copy link', click: () => clipboard.writeText(linkURL) })
  if (mediaType === 'image') items.push({ label: 'Copy image', click: () => page.copyImageAt(params.x, params.y) })
  if (items.length) Menu.buildFromTemplate(items).popup({ window })
}

module.exports = { appMenu, showContextMenu, showMainMenu }
