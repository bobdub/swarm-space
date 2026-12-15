#!/usr/bin/env node
/**
 * Count the Gun relay WebSockets one browser tab holds while the real
 * consumers start, stop, join rooms, stall and reconnect.
 *
 *   node scripts/gun-sockets/check.mjs [--root <repo dir>] [--json]
 *
 * Starts three local Gun relays (127.0.0.1:18761-18763) and points the app
 * at them with VITE_GUN_RELAYS. The default public relays stay in the list
 * (relay URLs are not changed) but Playwright intercepts every WebSocket to
 * their hosts, counts the attempt and closes it, so nothing reaches the
 * internet. Needs Playwright (1.48+, for routeWebSocket) with Chromium.
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { startRelay } = require(path.join(here, 'relays.cjs'));
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const root = args.includes('--root') ? path.resolve(args[args.indexOf('--root') + 1]) : path.resolve(here, '../..');
const asJson = args.includes('--json');
const RELAY_PORTS = [18761, 18762, 18763];
const VITE_PORT = 18080 + Math.floor(Math.random() * 500);
const PUBLIC_HOSTS = ['relay.peer.ooo', 'e2e.we-share.io', 'gun.eco'];
const SETTLE_MS = 3500;
const RETRY_WATCH_MS = 9000; // Gun retries every ~2 s: four retry periods.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let relays = RELAY_PORTS.map(startRelay);
const blocked = { attempts: 0 };

function counts() {
  return {
    live: relays.reduce((n, r) => n + r.stats.live, 0),
    accepted: relays.reduce((n, r) => n + r.stats.accepted, 0),
    blockedAttempts: blocked.attempts,
  };
}

const rows = [];
function record(step) {
  const c = counts();
  rows.push({ step, ...c });
  if (!asJson) console.log(`${step.padEnd(58)} live=${String(c.live).padStart(3)} accepted=${String(c.accepted).padStart(4)} blocked-attempts=${c.blockedAttempts}`);
  return c;
}

const vite = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'], {
  cwd: root,
  env: { ...process.env, VITE_GUN_RELAYS: JSON.stringify(RELAY_PORTS.map((p) => `http://127.0.0.1:${p}/gun`)) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('vite did not start')), 60000);
  vite.stdout.on('data', (d) => { if (String(d).includes('Local')) { clearTimeout(t); resolve(); } });
});

const browser = await chromium.launch({ args: ['--no-proxy-server'] });
let exitCode = 0;
try {
  const page = await browser.newPage();
  // Public relays are blocked: count each attempt, then refuse it.
  await page.routeWebSocket((url) => PUBLIC_HOSTS.includes(url.hostname), (ws) => { blocked.attempts++; ws.close({ code: 1008, reason: 'blocked in test' }); });
  let seedLogs = 0;
  page.on('console', (m) => { const t = m.text(); if (t.includes('Auto-seeded recording') || t.includes('Failed to auto-seed')) seedLogs++; });
  await page.goto(`http://127.0.0.1:${VITE_PORT}/scripts/gun-sockets/harness.html`);
  await page.waitForFunction(() => window.__harnessReady === true, null, { timeout: 120000 });
  const H = (fn, arg) => page.evaluate(([f, a]) => window.H[f](a), [fn, arg]);

  record('start (nothing running)');
  await H('meshOnline');
  await H('cellStart'); await sleep(SETTLE_MS); record('Global Cell started');
  await H('torrentStart'); await sleep(SETTLE_MS); record('TorrentSwarm started');
  await H('stall', 'peer-stalled-a'); await sleep(SETTLE_MS); record('stalled dial A routed over relay');
  await H('stall', 'peer-stalled-b'); await sleep(SETTLE_MS); record('stalled dial B routed over relay');
  await H('directOpen', 'peer-stalled-a'); await H('directOpen', 'peer-stalled-b'); await sleep(SETTLE_MS); record('both stalled dials opened directly');
  await H('joinRoom', 'room-a'); await sleep(SETTLE_MS); record('joined room A');
  await H('leaveRoom'); await sleep(SETTLE_MS); record('left room A');
  for (let i = 0; i < 10; i++) { await H('joinRoom', `room-loop-${i % 2}`); await sleep(400); await H('leaveRoom'); await sleep(200); }
  await sleep(SETTLE_MS); record('10 more room join/leave cycles');
  await H('joinRoom', 'room-b'); await sleep(SETTLE_MS); record('joined room B');
  for (let i = 0; i < 10; i++) { await H('hardCycle'); await sleep(600); }
  await sleep(SETTLE_MS); record('10 hard loss / online cycles (room B still joined)');
  await page.evaluate(() => { window.H.seedEventCount = 0; });
  const before = seedLogs;
  await H('fireSeedEvent'); await sleep(1500);
  const seedRuns = seedLogs - before;
  if (!asJson) console.log(`one torrent-seed-file event ran the seed listener ${seedRuns} time(s)`);
  await H('leaveRoom'); await H('meshStop'); await sleep(SETTLE_MS); record('left room B, mesh stopped (explicit disable)');
  await H('cellStop'); await H('torrentStop'); await sleep(SETTLE_MS); record('Global Cell and torrent explicitly stopped too');
  for (const r of relays) r.dropAll();
  await sleep(RETRY_WATCH_MS); const afterDrop = record('relays dropped every socket; waited 4 retry periods');
  await H('setHidden', true);
  for (const r of relays) r.dropAll();
  await sleep(RETRY_WATCH_MS); record('tab hidden, sockets dropped, waited');
  await H('setHidden', false); await sleep(RETRY_WATCH_MS); record('tab visible again, waited');
  await Promise.all(relays.map((r) => r.close()));
  relays = RELAY_PORTS.map(startRelay);
  await sleep(RETRY_WATCH_MS); const afterRestart = record('relay servers restarted (counters reset), waited');

  // Disposal while sockets are connecting, retrying, and retrying in a hidden tab.
  const restartRelays = async () => { relays = RELAY_PORTS.map(startRelay); };
  const closeRelays = async () => { await Promise.all(relays.map((r) => r.close())); };
  const startOwners = async () => { await H('meshOnline'); await H('cellStart'); await H('torrentStart'); };
  const stopOwners = async () => { await H('cellStop'); await H('torrentStop'); };

  await startOwners(); await sleep(150); await stopOwners();
  await sleep(RETRY_WATCH_MS); const connecting = record('released while connecting; waited 4 retry periods');

  await startOwners(); await sleep(SETTLE_MS); record('owners started again');
  await closeRelays(); await sleep(5000);
  await stopOwners(); await restartRelays();
  await sleep(RETRY_WATCH_MS); const retrying = record('released while retrying; relays back, waited');

  await startOwners(); await sleep(SETTLE_MS); record('owners started again');
  await H('setHidden', true); await closeRelays(); await sleep(5000);
  await stopOwners(); await restartRelays(); await sleep(RETRY_WATCH_MS);
  await H('setHidden', false); await sleep(RETRY_WATCH_MS);
  const hiddenRetry = record('released while retrying in a hidden tab; shown, waited');
  if (process.env.GUN_CHECK_DEBUG) console.log('pool after hidden retry', JSON.stringify(await H('poolStats')));

  const summary = { seedRuns, afterDrop, afterRestart, connecting, retrying, hiddenRetry };
  if (asJson) console.log(JSON.stringify({ rows, summary }, null, 2));
  await page.close();
} catch (err) {
  console.error(err);
  exitCode = 1;
} finally {
  await browser.close();
  vite.kill('SIGTERM');
  await Promise.all(relays.map((r) => r.close()));
  process.exit(exitCode);
}
