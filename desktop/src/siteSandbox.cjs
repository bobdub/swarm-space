'use strict'

const { session } = require('electron')
const { isAppUrl } = require('./address.cjs')

/** No "persist:", so it lives in memory and is apart from the app's own session. */
const PARTITION = 'peer-sites'

const REFUSED = `<!doctype html><meta charset="utf-8"><title>Site not shown</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#222;background:#fff}</style>
<h1>This site can't be shown safely</h1>
<p>Swarm Browser is running without the safety layer that keeps a site away from your computer, so it does not open members' sites.</p>
<p>On Ubuntu this happens with the AppImage. Install Swarm-Browser.deb instead, from the Download page. Your account stays where it is.</p>`

/**
 * Where members' sites run in the desktop app. The app's page shows a site in a
 * <webview> (src/components/sites/SiteFrame.tsx), which gives it a process of its
 * own; everything here is decided in this process, whatever the page asked for.
 * A site gets no preload, Node, storage, permission or network. Its own content
 * policy already refuses the network; this holds when that has a gap, as it does
 * for WebRTC.
 */
class SiteSandbox {
  /** `refuse` shows an explanation in place of every site. */
  constructor({ refuse = false } = {}) {
    this.refuse = refuse
    this.session = session.fromPartition(PARTITION)
    this.ready = this.closeSession()
  }

  async closeSession() {
    const ses = this.session
    ses.webRequest.onBeforeRequest(({ url }, callback) => callback({ cancel: !/^(data|blob):/i.test(url) }))
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    ses.setPermissionCheckHandler(() => false)
    ses.setDevicePermissionHandler(() => false)
    ses.setDisplayMediaRequestHandler(null)
    ses.on('will-download', (event) => event.preventDefault())
    ses.setSpellCheckerEnabled(false) // it would fetch dictionaries
    // Whatever makes connections without a request (preconnect, DNS lookups,
    // WebRTC over TCP) is sent to a proxy that isn't there.
    await ses.setProxy({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1', proxyBypassRules: '<-loopback>' })
  }

  /** Call for every new page. True when it is a site, which no other rule should then handle. */
  watch(contents) {
    if (contents.getType() !== 'webview') {
      contents.on('will-attach-webview', (event, preferences, params) => this.attach(contents, event, preferences, params))
      return false
    }
    contents.on('will-attach-webview', (event) => event.preventDefault())
    if (contents.session !== this.session) {
      contents.close()
      return true
    }
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const stay = (event) => {
      if (!event.url.startsWith('about:')) event.preventDefault()
    }
    contents.on('will-frame-navigate', stay)
    contents.on('will-redirect', stay)
    // A site may not hold up closing or leaving it.
    contents.on('will-prevent-unload', (event) => event.preventDefault())
    return true
  }

  attach(contents, event, preferences, params) {
    if (!isAppUrl(contents.getURL()) || !/^data:text\/html[;,]/.test(params.src ?? '')) return event.preventDefault()
    if (this.refuse) params.src = `data:text/html;charset=utf-8,${encodeURIComponent(REFUSED)}`
    for (const name of Object.keys(preferences)) delete preferences[name]
    Object.assign(preferences, {
      partition: PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      webSecurity: true,
      disableDialogs: true,
      navigateOnDragDrop: false,
      spellcheck: false
    })
    params.partition = PARTITION
    delete params.preload
    delete params.allowpopups
  }
}

module.exports = { SiteSandbox, PARTITION }
