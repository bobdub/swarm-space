'use strict'

const path = require('node:path')
const { BrowserWindow, Menu, app, clipboard } = require('electron')
const { keepsSharing, setKeepsSharing } = require('./keepSharing.cjs')
const { isNode } = require('./nodeMode.cjs')
const { barAtBottom, setBarAtBottom } = require('./barPlace.cjs')
const { getAppUpdate } = require('./appUpdate.cjs')
const { hasOtherCopy, otherCopyLabel, switchCopy } = require('./move/otherCopy.cjs')
const { SignalingServers } = require('./signalingServers.cjs')
const { showSignalingServers } = require('./signalingWindow/index.cjs')
const { showDesk } = require('./publishingDesk/index.cjs')
const { APP_ORIGIN, isWeb, toAppUrl } = require('./address.cjs')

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

/** Bookmarks, history, downloads and the tab closed last. `current` gives the window they are for. */
const listItems = (current) => [
  { label: 'Bookmarks', accelerator: 'CmdOrCtrl+Shift+O', click: () => current()?.togglePanel('bookmarks') },
  // On a Mac, Cmd+H hides the app.
  { label: 'History', accelerator: process.platform === 'darwin' ? 'Cmd+Y' : 'Ctrl+H', click: () => current()?.togglePanel('history') },
  { label: 'Downloads', accelerator: 'CmdOrCtrl+J', click: () => current()?.togglePanel('downloads') },
  { label: 'Reopen closed tab', accelerator: 'CmdOrCtrl+Shift+T', click: () => current()?.reopenTab() }
]

/** The way to the newest version. Once one is ready this stands out, with a sign and the version. */
function newestItem(getNewest) {
  const version = getAppUpdate()?.ready
  const item = { id: 'newest', label: 'Get the newest version', click: getNewest }
  return version ? { ...item, label: `${item.label}: ${version}`, icon: path.join(__dirname, 'newVersion.png') } : item
}

/** The Publishing Desk, settings, the bar's place, sharing, the legal documents and the version. `open` takes a page of the app, `getNewest` moves to the newest version. */
const moreItems = (open, getNewest) => [
  { label: 'Publishing Desk', click: showDesk },
  { label: 'Settings', click: () => open('/settings') },
  choice('bar-at-bottom', 'Address bar at the bottom', barAtBottom(), setBarAtBottom),
  // SwarmOS's node goes on in any case.
  ...(isNode() ? [] : [choice('keep-sharing', 'Keep sharing pinned sites when closed', keepsSharing(), setKeepsSharing)]),
  { label: 'SWARM servers', click: () => showSignalingServers(new SignalingServers(path.join(app.getPath('userData'), 'signaling-servers.json')), BrowserWindow.getFocusedWindow()) },
  { type: 'separator' },
  { label: 'Terms of Service', click: () => open('/terms') },
  { label: 'Security and privacy', click: () => open('/privacy') },
  { label: 'Whitepaper', click: () => open('/whitepaper') },
  { type: 'separator' },
  newestItem(getNewest),
  ...(hasOtherCopy() ? [{ label: otherCopyLabel(), click: () => switchCopy(BrowserWindow.getFocusedWindow()) }] : []),
  { label: `Swarm Browser ${app.getVersion()}`, enabled: false }
]

/** The menu at the end of the toolbar, under its button. */
function showMainMenu(swarmWindow) {
  const { window } = swarmWindow
  const { width, height } = window.getContentBounds()
  // Where there is no room below, the menu opens upwards from here.
  const y = barAtBottom() ? height - 44 : 80
  Menu.buildFromTemplate([
    { label: 'New private tab', accelerator: 'CmdOrCtrl+Shift+N', registerAccelerator: false, click: () => swarmWindow.newPrivateTab() },
    ...listItems(() => swarmWindow),
    ...(swarmWindow.tabs.active.isWeb ? [{ label: 'Open in another browser', click: () => swarmWindow.openOutside(swarmWindow.tabs.active.path) }] : []),
    { type: 'separator' },
    ...moreItems((page) => swarmWindow.open(page), () => swarmWindow.getNewest())
  ]).popup({ window, x: Math.max(0, width - 220), y })
}

/** `current` gives the SwarmWindow in front, if any. */
function appMenu({ current, openWindow }) {
  const on = (action) => () => {
    const window = current()
    if (window) action(window)
  }
  const zoom = (step) => on(({ here }) => here.setZoomLevel(step === 0 ? 0 : here.getZoomLevel() + step))
  return Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New tab', accelerator: 'CmdOrCtrl+T', click: on((w) => w.newTab()) },
        { label: 'New private tab', accelerator: 'CmdOrCtrl+Shift+N', click: on((w) => w.newPrivateTab()) },
        { label: 'New window', accelerator: 'CmdOrCtrl+N', click: () => openWindow() },
        { label: 'Go to address', accelerator: 'CmdOrCtrl+L', click: on((w) => w.focusAddress()) },
        { type: 'separator' },
        { label: 'Close tab', accelerator: 'CmdOrCtrl+W', click: on((w) => w.closeTab()) },
        { label: 'Close window', accelerator: 'CmdOrCtrl+Shift+W', click: on((w) => w.window.close()) },
        { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Back', accelerator: 'Alt+Left', click: on((w) => w.step(-1)) },
        { label: 'Forward', accelerator: 'Alt+Right', click: on((w) => w.step(1)) },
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
        { label: 'Developer tools', accelerator: 'CmdOrCtrl+Shift+I', click: on(({ here }) => here.toggleDevTools()) }
      ]
    },
    {
      label: 'Tabs',
      submenu: [
        { label: 'Next tab', accelerator: 'Ctrl+Tab', click: on((w) => w.showTab(w.tabs.along(1))) },
        { label: 'Previous tab', accelerator: 'Ctrl+Shift+Tab', click: on((w) => w.showTab(w.tabs.along(-1))) },
        // As in other browsers, 9 is the last tab, however many there are.
        ...Array.from({ length: 9 }, (_, i) => ({
          label: `Tab ${i + 1}`,
          visible: false,
          accelerator: `CmdOrCtrl+${i + 1}`,
          click: on((w) => w.showTab(i === 8 ? w.tabs.all.at(-1) : w.tabs.all[i]))
        })),
        { type: 'separator' },
        { label: 'Bookmark this page', accelerator: 'CmdOrCtrl+D', click: on((w) => w.toggleBookmark()) },
        ...listItems(current)
      ]
    },
    { label: 'More', submenu: moreItems((page) => on((w) => w.open(page))(), on((w) => w.getNewest())) }
  ])
}

/** Cut, Copy, Paste and Select all, as far as they apply to what was pressed. */
function editItems(page, { editFlags, isEditable, selectionText }) {
  const items = []
  if (isEditable) items.push({ label: 'Cut', enabled: editFlags.canCut, click: () => page.cut() })
  if (isEditable || selectionText) items.push({ label: 'Copy', enabled: editFlags.canCopy, click: () => page.copy() })
  if (isEditable) {
    items.push(
      { label: 'Paste', enabled: editFlags.canPaste, click: () => page.paste() },
      { label: 'Select all', click: () => page.selectAll() }
    )
  }
  return items
}

/**
 * The right-click menu of what is not a page of its own: the toolbar with the address, and members' sites and games. A
 * site gets no more than the keys give it already, so nothing about its links is offered.
 */
function showEditMenu(window, page, params) {
  const items = editItems(page, params)
  if (items.length) Menu.buildFromTemplate(items).popup({ window })
}

/** Electron shows no right-click menu of its own. */
function showContextMenu(swarmWindow, page, params) {
  const { window } = swarmWindow
  const { linkURL, mediaType, misspelledWord } = params
  const items = []
  if (misspelledWord) {
    for (const word of params.dictionarySuggestions) items.push({ label: word, click: () => page.replaceMisspelling(word) })
    items.push({ type: 'separator' })
  }
  items.push(...editItems(page, params))
  const appLink = linkURL && toAppUrl(linkURL)
  // A private tab's links stay in its session, where SWARM runs in one tab only.
  const within = swarmWindow.web.tabOf(page)
  const privately = within?.private ?? null
  if (appLink && !privately) items.push({ label: 'Open in new tab', click: () => swarmWindow.openTab(appLink.slice(APP_ORIGIN.length), { behind: true }) })
  else if (linkURL && isWeb(linkURL) && privately) items.push({ label: 'Open in new tab', click: () => swarmWindow.openTab(linkURL, { behind: true, from: within, private: privately }) })
  else if (linkURL && isWeb(linkURL)) items.push({ label: 'Open in new tab', click: () => swarmWindow.openWeb(linkURL, { behind: true }) })
  if ((appLink || (linkURL && isWeb(linkURL))) && !privately) {
    items.push({ label: 'Open in private tab', click: () => swarmWindow.newPrivateTab(appLink ? appLink.slice(APP_ORIGIN.length) : linkURL) })
  }
  if (linkURL) items.push({ label: 'Copy link', click: () => clipboard.writeText(linkURL) })
  if (mediaType === 'image') items.push({ label: 'Copy image', click: () => page.copyImageAt(params.x, params.y) })
  if (items.length) Menu.buildFromTemplate(items).popup({ window })
}

module.exports = { appMenu, showContextMenu, showEditMenu, showMainMenu }
