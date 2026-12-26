'use strict'

const { app, dialog, session } = require('electron')
const { OWN, current, other, readMove, writeMove } = require('../origin.cjs')

const dir = () => app.getPath('userData')

/** Whether the account's copy at the other address is still there to go to. */
const hasOtherCopy = () => readMove(dir()).copied === true

/** The words for the menu. */
const otherCopyLabel = () => (current() === OWN ? 'Go back to the account from before the move…' : 'Return to the moved account…')

/** Starts the app again on the other copy, after asking. Neither copy is changed. */
async function switchCopy(window) {
  const toOwn = current() !== OWN
  const { response } = await dialog.showMessageBox(window, {
    type: 'warning',
    message: toOwn ? 'Return to the moved account?' : 'Go back to the account from before the move?',
    detail: 'This device has two copies of your account, from the day Swarm Browser moved it. ' +
      'What you did since then is only in the copy you use now. Nothing is deleted, and this menu brings you back. ' +
      'Swarm Browser starts again.',
    buttons: ['Start again', 'Cancel'],
    defaultId: 1,
    cancelId: 1
  })
  if (response !== 0) return
  writeMove(dir(), { ...readMove(dir()), own: toOwn })
  // These two run from a copy that is gone once they end.
  app.relaunch({ execPath: process.env.PORTABLE_EXECUTABLE_FILE ?? process.env.APPIMAGE ?? process.execPath })
  app.quit()
}

/**
 * Deleting the account from this device has to take the other copy along. The page
 * leaves a note when it did that (wipeLocalSettings in src/lib/account/localWipe.ts).
 */
async function followWipe(page, ses = session.defaultSession) {
  if (!hasOtherCopy()) return
  const wiped = await page.executeJavaScript(`
    localStorage.getItem('swarm-browser:wiped') !== null ||
    // Without this the page would leave no note after going back.
    (localStorage.getItem('swarm-browser:moved') ?? localStorage.setItem('swarm-browser:moved', 'kept'), false)`)
  if (!wiped) return
  await ses.clearStorageData({ origin: other() })
  writeMove(dir(), { ...readMove(dir()), copied: false })
  await page.executeJavaScript("localStorage.setItem('swarm-browser:moved', 'wiped'); localStorage.removeItem('swarm-browser:wiped')")
  console.log('The other copy of the account was deleted too')
}

module.exports = { hasOtherCopy, otherCopyLabel, switchCopy, followWipe }
