/**
 * A local Gun relay that counts the WebSockets a browser tab holds. Used by
 * scripts/gun-sockets/check.mjs: each relay counts accepted WebSocket
 * upgrades and the ones still open.
 */
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

// The locked Gun (0.2020.1241) expects ws 7, which hands text frames to
// 'message' listeners as strings. The installed ws is 8, which hands over
// Buffers, and Gun's relay then drops every message. Restore ws 7's text
// frames for this test relay process only (nothing in the app changes).
(function textFramesAsStrings() {
  const WebSocket = require(require.resolve('ws', { paths: [path.dirname(require.resolve('gun'))] }));
  const emit = WebSocket.prototype.emit;
  if (emit.__gunTextFrames) return;
  WebSocket.prototype.emit = function (event, data, isBinary, ...rest) {
    if (event === 'message' && isBinary === false && Buffer.isBuffer(data)) return emit.call(this, event, data.toString('utf8'), isBinary, ...rest);
    return emit.call(this, event, data, isBinary, ...rest);
  };
  WebSocket.prototype.emit.__gunTextFrames = true;
})();

function startRelay(port) {
  const Gun = require('gun');
  const stats = { port, accepted: 0, live: 0 };
  const sockets = new Set();
  const server = http.createServer((_req, res) => { res.writeHead(200); res.end('gun relay'); });
  server.on('upgrade', (_req, socket) => {
    stats.accepted++;
    stats.live++;
    sockets.add(socket);
    socket.once('close', () => { stats.live--; sockets.delete(socket); });
  });
  server.listen(port, '127.0.0.1');
  // A relay needs its own store to acknowledge reads; browsers wait for that
  // acknowledgement before writing. Each run gets a fresh temporary store.
  const file = fs.mkdtempSync(path.join(os.tmpdir(), `gun-check-${port}-`));
  Gun({ web: server, file, axe: false, multicast: false });
  return {
    stats,
    /** Drop every client socket (a relay restart as seen from the browser). */
    dropAll() { for (const s of sockets) s.destroy(); },
    close() {
      for (const s of sockets) s.destroy();
      return new Promise((r) => server.close(() => { fs.rmSync(file, { recursive: true, force: true }); r(); }));
    },
  };
}

module.exports = { startRelay };
