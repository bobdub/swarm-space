'use strict'

const { APP_ORIGIN } = require('../address.cjs')
const { NearbyServer } = require('./server.cjs')

/**
 * Starts this device's signaling server and gives it back, or null. A page asks for it as swarm://local/signaling
 * (localServices.cjs), and is then at this network and at every server of `findDoors` at once. Every page is also told
 * the port (`nearbyEndpoint` in src/lib/p2p/signalingEndpoints.ts): it turns to this network alone when no server
 * on the internet answers.
 */
async function startNearby(app, { isAppUrl, findDoors }) {
  const server = new NearbyServer({ origin: APP_ORIGIN, findDoors })
  let port
  try {
    port = await server.start()
  } catch (error) {
    console.warn('Nearby devices are off:', error.message)
    return null
  }
  app.on('web-contents-created', (_event, contents) => {
    contents.on('dom-ready', () => {
      if (isAppUrl(contents.getURL())) contents.executeJavaScript(`globalThis.swarmNearbyPort = ${port}; 0`).catch(() => {})
    })
  })
  app.on('will-quit', () => server.stop())
  return server
}

module.exports = { startNearby }
