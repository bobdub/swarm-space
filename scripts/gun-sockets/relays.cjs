/**
 * A local Gun relay that counts the WebSockets a browser tab holds. Used by
 * scripts/gun-sockets/check.mjs: each relay counts accepted WebSocket
 * upgrades and the ones still open.
 */
const http = require('node:http');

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
  Gun({ web: server, radisk: false, localStorage: false, file: false, axe: false, multicast: false });
  return {
    stats,
    /** Drop every client socket (a relay restart as seen from the browser). */
    dropAll() { for (const s of sockets) s.destroy(); },
    close() { for (const s of sockets) s.destroy(); return new Promise((r) => server.close(() => r())); },
  };
}

module.exports = { startRelay };
