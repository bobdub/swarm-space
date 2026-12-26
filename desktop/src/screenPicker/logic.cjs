'use strict'

// Plain decisions for the screen picker. Nothing here touches Electron, so it
// can all be unit-tested.

const THUMBNAIL = { width: 320, height: 180 }

/**
 * On Wayland, desktopCapturer opens the system's own chooser. These are the
 * two variables Chromium's capturer looks at; the display backend the app
 * itself uses (native Wayland or XWayland) makes no difference.
 */
function usesSystemChooser(platform, env) {
  return platform === 'linux' && /^wayland/.test(env.XDG_SESSION_TYPE || '') && Boolean(env.WAYLAND_DISPLAY)
}

/**
 * Both types always go in one call: on Wayland that gives one system prompt
 * covering screens and windows. No thumbnail is needed there, as we show no list.
 */
function sourceOptions(systemChooser) {
  return {
    types: ['screen', 'window'],
    thumbnailSize: systemChooser ? { width: 0, height: 0 } : THUMBNAIL
  }
}

/** Electron can record system sound on Windows only. */
function canShareSound(platform, audioRequested) {
  return platform === 'win32' && audioRequested === true
}

/** Turn a desktopCapturer source into plain data for the picker page. */
function toItem(source) {
  const thumbnail = source.thumbnail
  const kind = source.id.startsWith('screen:') ? 'screen' : 'window'
  return {
    id: source.id,
    kind,
    name: String(source.name || '').trim() || (kind === 'screen' ? 'Screen' : 'Untitled window'),
    // Minimised windows have no picture.
    thumbnail: thumbnail && !thumbnail.isEmpty() ? thumbnail.toDataURL() : null
  }
}

/**
 * What to do once the sources are known:
 * - { pick: false, source } answer straight away (null refuses)
 * - { pick: true } show our own list
 */
function planForSources(sources, systemChooser) {
  if (!systemChooser) return { pick: true }
  // The person has already chosen in the system's window.
  if (sources.length <= 1) return { pick: false, source: sources[0] || null }
  return { pick: true }
}

/**
 * Turn the picker page's answer into the value for Electron's callback.
 * null refuses. The id must be one we offered, and sound is only added if it
 * was offered and ticked.
 */
function chooseReply(sources, choice, soundOffered) {
  if (!choice || typeof choice !== 'object') return null
  const source = sources.find((s) => s.id === choice.id)
  if (!source) return null
  return replyFor(source, soundOffered && choice.sound === true)
}

function replyFor(source, sound) {
  if (!source) return null
  const reply = { video: { id: source.id, name: source.name } }
  if (sound) reply.audio = 'loopback'
  return reply
}

/** Wrap a callback so only the first call gets through. */
function once(fn) {
  let done = false
  return (value) => {
    if (done) return
    done = true
    fn(value)
  }
}

module.exports = {
  usesSystemChooser,
  sourceOptions,
  canShareSound,
  toItem,
  planForSources,
  chooseReply,
  replyFor,
  once
}
