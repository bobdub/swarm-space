import { CARGO, HOLD } from './cargo';
import { gamePage } from './shell';

/**
 * Cargo Drop, one of the house machines: crates are lowered into a ship's hold,
 * and a deck filled from side to side is shipped. The falling-block puzzle is an
 * old idea anybody may build on; the name, the hold, the cargo and the art are ours.
 */

export const html = gamePage({
  title: 'Cargo Drop', background: '#0b1420', label: 'Cargo Drop: fill whole decks of the hold with crates',
  pad: {
    left: [{ label: '◀', code: 'ArrowLeft', name: 'Move left' }, { label: '▶', code: 'ArrowRight', name: 'Move right' }, { label: '▼', code: 'ArrowDown', name: 'Lower faster' }],
    right: [{ label: 'Turn', code: 'ArrowUp', name: 'Turn the crate' }, { label: 'Drop', code: 'Space', name: 'Drop the crate' }],
  },
  script: `
const CARGO = ${JSON.stringify(CARGO)}, COLS = ${HOLD.cols}, ROWS = ${HOLD.rows};
const S = 32, LEFT = 14, TOP = 30, W = LEFT + COLS * S + 124, H = TOP + ROWS * S + 18;
let mode = 'ready', hold, now, next, bag = [], score = 0, decks = 0, fall = 0, rest = 0, moves = 0, full = [], flash = 0, crane = 0;
const keys = { left: 0, right: 0, down: false };
const level = () => 1 + Math.floor(decks / 8);
const cells = (piece, x, y, turned) => (turned || piece.shape).flatMap((row, j) => row.flatMap((on, i) => (on ? [[x + i, y + j]] : [])));
const fits = (piece, x, y, turned) => cells(piece, x, y, turned).every(([i, j]) => i >= 0 && i < COLS && j < ROWS && (j < 0 || !hold[j][i]));
function take() {
  if (!bag.length) { bag = CARGO.map((_, i) => i); for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; } }
  const { color, rows } = CARGO[bag.pop()];
  return { color, shape: rows.map((row) => [...row].map((c) => c === '#')) };
}
function lower() {
  now = next; next = take(); fall = 0; rest = 0; moves = 0;
  now.x = Math.floor((COLS - now.shape[0].length) / 2); now.y = -now.shape.length + 1;
  if (!fits(now, now.x, now.y) || !fits(now, now.x, 0)) { mode = 'over'; beep(300, 60, 0.9, 'sawtooth'); finish(score); }
}
function begin() { hold = Array.from({ length: ROWS }, () => Array(COLS).fill('')); score = 0; decks = 0; next = take(); mode = 'play'; lower(); }
/** A crate that rests may still be pushed along, but not for ever. */
function moved() { if (rest && moves < 14) { rest = 0; moves += 1; } }
function shift(by) { if (mode === 'play' && !flash && fits(now, now.x + by, now.y)) { now.x += by; moved(); beep(180, 160, 0.03); } }
function turn(back) {
  if (mode !== 'play' || flash) return;
  const old = now.shape, t = old[0].map((_, i) => old.map((row) => row[i]));
  const turned = back ? t.reverse() : t.map((row) => row.reverse());
  for (const [dx, dy] of [[0, 0], [-1, 0], [1, 0], [0, -1], [-2, 0], [2, 0]]) if (fits(now, now.x + dx, now.y + dy, turned)) {
    now.x += dx; now.y += dy; now.shape = turned; moved(); beep(330, 420, 0.05); return;
  }
}
function floorOf() { let y = now.y; while (fits(now, now.x, y + 1)) y += 1; return y; }
function drop() { if (mode !== 'play' || flash) return; const y = floorOf(); score += (y - now.y) * 2; now.y = y; crane = 1; land(); }
function land() {
  beep(110, 60, 0.12, 'square');
  for (const [x, y] of cells(now, now.x, now.y)) { if (y < 0) { mode = 'over'; beep(300, 60, 0.9, 'sawtooth'); finish(score); return; } hold[y][x] = now.color; }
  full = hold.flatMap((row, y) => (row.every(Boolean) ? [y] : []));
  if (!full.length) { lower(); return; }
  score += [100, 300, 500, 800][full.length - 1] * level(); flash = 0.32; beep(330, 660 + full.length * 220, 0.3);
}
function ship() {
  const before = level();
  hold = hold.filter((_, y) => !full.includes(y)); while (hold.length < ROWS) hold.unshift(Array(COLS).fill(''));
  decks += full.length; full = []; if (level() > before) beep(440, 1320, 0.5);
  lower();
}
function tick(dt) {
  crane = Math.max(0, crane - dt * 5);
  if (mode !== 'play') return;
  if (flash) { flash = Math.max(0, flash - dt); if (!flash) ship(); return; }
  for (const [key, by] of [['left', -1], ['right', 1]]) if (keys[key]) { keys[key] -= dt; if (keys[key] <= 0) { shift(by); keys[key] = 0.05; } }
  if (!fits(now, now.x, now.y + 1)) { rest += dt; if (rest > 0.45) land(); return; }
  const every = keys.down ? 0.045 : Math.max(0.06, 0.8 * 0.84 ** (level() - 1));
  fall += dt;
  while (fall >= every && fits(now, now.x, now.y + 1)) { fall -= every; now.y += 1; rest = 0; if (keys.down) score += 1; }
}
const start = () => { wake(); if (mode === 'pause') { mode = 'play'; return true; } if (mode === 'ready') { begin(); return true; } return false; };
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const does = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowDown: 'down', KeyS: 'down', ArrowUp: 'turn', KeyW: 'turn', KeyX: 'turn', KeyZ: 'back', Space: 'drop', Enter: 'go', KeyP: 'pause' }[e.code];
  if (!does) return;
  e.preventDefault(); if (e.repeat) return;
  if (does === 'pause' && mode === 'play') { mode = 'pause'; return; }
  if (start()) return;
  if (does === 'left' || does === 'right') { shift(does === 'left' ? -1 : 1); keys.left = keys.right = 0; keys[does] = 0.18; }
  else if (does === 'down') keys.down = true; else if (does === 'turn') turn(); else if (does === 'back') turn(true); else if (does === 'drop') drop();
});
addEventListener('keyup', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.left = 0; if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = 0;
  if (e.code === 'ArrowDown' || e.code === 'KeyS') keys.down = false;
});
addEventListener('blur', () => { keys.left = keys.right = 0; keys.down = false; if (mode === 'play') mode = 'pause'; });
let touch = null;
addEventListener('pointerdown', (e) => { touch = start() ? null : { x: e.clientX, y: e.clientY, from: e.clientY, at: performance.now(), still: true }; });
addEventListener('pointermove', (e) => {
  if (!touch) return;
  const cell = Math.min(canvas.clientWidth / W, canvas.clientHeight / H) * S * 0.9, dx = e.clientX - touch.x;
  if (Math.abs(dx) > cell) { shift(Math.sign(dx)); touch.x += Math.sign(dx) * cell; touch.y = e.clientY; touch.still = false; }
  if (e.clientY - touch.y > cell) { touch.still = false; if (performance.now() - touch.at > 250) keys.down = true; }
});
const lift = (e) => {
  if (!touch) return;
  const quick = performance.now() - touch.at < 250;
  if (touch.still && Math.abs(e.clientY - touch.from) < 14) turn(); else if (quick && e.clientY - touch.from > 50) drop();
  touch = null; keys.down = false;
};
addEventListener('pointerup', lift); addEventListener('pointercancel', () => { touch = null; keys.down = false; });
function crate(x, y, color, size) {
  g.fillStyle = color; g.fillRect(x + 1, y + 1, size - 2, size - 2);
  g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(x + 1, y + 1, size - 2, 3); g.fillRect(x + 1, y + 1, 3, size - 2);
  g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 2; g.strokeRect(x + 5, y + 5, size - 10, size - 10);
  g.beginPath(); g.moveTo(x + 6, y + size - 6); g.lineTo(x + size - 6, y + 6); g.stroke();
  g.fillStyle = 'rgba(0,0,0,.5)'; for (const [i, j] of [[3, 3], [size - 5, 3], [3, size - 5], [size - 5, size - 5]]) g.fillRect(x + i, y + j, 2, 2);
}
function draw(time) {
  const right = LEFT + COLS * S;
  g.fillStyle = '#5b3a21'; g.fillRect(LEFT - 10, TOP - 4, COLS * S + 20, ROWS * S + 14);
  g.fillStyle = '#101c2c'; g.fillRect(LEFT, TOP - 4, COLS * S, ROWS * S + 4);
  g.fillStyle = 'rgba(148,163,184,.1)'; for (let y = 1; y < ROWS; y++) g.fillRect(LEFT, TOP + y * S, COLS * S, 1);
  g.save(); g.beginPath(); g.rect(LEFT, TOP - 4, COLS * S, ROWS * S + 4); g.clip();
  if (hold) hold.forEach((row, y) => row.forEach((color, x) => { if (color) crate(LEFT + x * S, TOP + y * S, full.includes(y) && time % 120 < 60 ? '#fff7d6' : color, S); }));
  if (now && (mode === 'play' || mode === 'pause') && !flash) {
    g.strokeStyle = now.color; g.globalAlpha = 0.55; g.setLineDash([4, 4]); g.lineWidth = 2;
    for (const [x, y] of cells(now, now.x, floorOf())) g.strokeRect(LEFT + x * S + 4, TOP + y * S + 4, S - 8, S - 8);
    g.globalAlpha = 1; g.setLineDash([]);
    const middle = LEFT + (now.x + now.shape[0].length / 2) * S;
    g.fillStyle = '#64748b'; g.fillRect(middle - 1, TOP - 4, 2, Math.max(0, now.y * S + 4 - crane * 40));
    for (const [x, y] of cells(now, now.x, now.y)) crate(LEFT + x * S, TOP + y * S, now.color, S);
  }
  g.restore();
  const x = right + 22;
  say('CARGO', x, 34, 21, '#fbbf24', 'left'); say('DROP', x, 56, 21, '#fbbf24', 'left');
  say('NEXT', x, 100, 13, '#94a3b8', 'left');
  if (next) next.shape.forEach((row, j) => row.forEach((on, i) => { if (on) crate(x + i * 21, 112 + j * 21, next.color, 21); }));
  [['SCORE', score], ['BEST', Math.max(best, score)], ['DECKS', decks], ['SPEED', level()]].forEach(([name, value], i) => { say(name, x, 200 + i * 54, 13, '#94a3b8', 'left'); say(String(value), x, 222 + i * 54, 20, '#fff', 'left'); });
  const words = { ready: ['CARGO DROP', 'Tap or press a key to start'], over: ['HOLD FULL', 'Put in another coin to load again'], pause: ['PAUSED', 'Tap or press a key to go on'] }[mode];
  if (words) sign(W, H / 2, words, '#fbbf24');
}
run(W, H, tick, draw);
`,
});
