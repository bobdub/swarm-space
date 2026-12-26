'use strict'

const { APP_ORIGIN } = require('../address.cjs')
const { NearbyServer } = require('./server.cjs')

/**
 * Tells every page of the app where this device's signaling server is
 * (`nearbyEndpoint` in src/lib/p2p/signalingEndpoints.ts). The page turns to it
 * only when no server on the internet answers.
 */
async function startNearby(app, { isAppUrl }) {
  const server = new NearbyServer({ origin: APP_ORIGIN })
  let port
  try {
    port = await server.start()
  } catch (error) {
    return console.warn('Nearby devices are off:', error.message)
  }
  app.on('web-contents-created', (_event, contents) => {
    contents.on('dom-ready', () => {
      if (isAppUrl(contents.getURL())) contents.executeJavaScript(`globalThis.swarmNearbyPort = ${port}; 0`).catch(() => {})
    })
  })
  app.on('will-quit', () => server.stop())
}

module.exports = { startNearby }
