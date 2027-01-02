'use strict'

const dgram = require('node:dgram')

/** A port for calling that the system has free. Windows keeps whole ranges for itself, so a number of our own may be refused. */
async function freePort() {
  const radio = dgram.createSocket('udp4')
  await new Promise((done) => radio.bind(0, done))
  const { port } = radio.address()
  await new Promise((done) => radio.close(done))
  return port
}

module.exports = { freePort }
