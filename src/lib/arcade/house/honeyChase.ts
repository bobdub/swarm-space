/** Honey Chase, one of the house games: a bee gathers nectar in a maze of comb while wasps hunt it. Ours, maze and all. */

/** The left half of the maze with its middle column; the right half mirrors it. `#` wax, `.` nectar, `o` royal jelly, `-` the nest's door, space bare. */
const HALF = [
  '##########',
  '#........#',
  '#.##.###.#',
  '#o##.###.#',
  '#.........',
  '#.##.#.###',
  '#....#...#',
  '####.###.#',
  '####.#    ',
  '####.# ##-',
  '    .  #  ',
  '####.# ###',
  '####.#    ',
  '#........#',
  '#.##.###.#',
  '#o.#..... ',
  '##.#.#.###',
  '#....#...#',
  '#.######.#',
  '#.........',
  '##########',
];
export const MAZE: readonly string[] = HALF.map((row) => row + [...row.slice(0, -1)].reverse().join(''));
/** Column and row where the bee starts, and the middle of the wasps' nest. */
export const BEE_START = [9, 15] as const;
export const NEST = [9, 10] as const;

export const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Honey Chase</title>
<style>html,body{margin:0;height:100%;background:#1a0f04;overflow:hidden}canvas{display:block;width:100%;height:100%;touch-action:none}</style></head>
<body><canvas id="c" role="img" aria-label="Honey Chase: gather the nectar and keep away from the wasps"></canvas><script>
const MAZE = ${JSON.stringify(MAZE)}, BEE = ${JSON.stringify(BEE_START)}, NEST = ${JSON.stringify(NEST)};
const canvas = document.getElementById('c'), g = canvas.getContext('2d');
const COLS = MAZE[0].length, ROWS = MAZE.length, S = 24, TOP = 44, W = COLS * S, H = ROWS * S + TOP + 34;
const DIRS = { up: [0, -1], left: [-1, 0], down: [0, 1], right: [1, 0] };
const KEYS = { ArrowUp: 'up', ArrowLeft: 'left', ArrowDown: 'down', ArrowRight: 'right', KeyW: 'up', KeyA: 'left', KeyS: 'down', KeyD: 'right' };
const COLORS = ['#ef4444', '#fb923c', '#38bdf8', '#c084fc'];
let mode = 'ready', timer = 0, score = 0, best = 0, lives = 3, level = 1, food, left, bee, wasps, fright = 0, eaten = 0, clock = 0, pops = [], audio;
const wrap = (x) => (x + COLS) % COLS;
const at = (x, y) => (MAZE[y] || '')[wrap(x)] || '#';
const open = (x, y, wasp) => { const c = at(x, y); return c !== '#' && (c !== '-' || wasp); };
function beep(from, to, time, kind) {
  if (!audio) return;
  const o = audio.createOscillator(), v = audio.createGain(), t = audio.currentTime;
  o.type = kind || 'triangle'; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + time);
  v.gain.setValueAtTime(0.06, t); v.gain.exponentialRampToValueAtTime(0.001, t + time);
  o.connect(v).connect(audio.destination); o.start(t); o.stop(t + time);
}
function place() {
  // p is how far an actor is from its tile (x, y) to the next one in its direction.
  bee = { x: BEE[0], y: BEE[1], dir: null, want: null, p: 0, face: 0 };
  wasps = COLORS.map((color, i) => ({ color, i, x: i ? NEST[0] + i - 2 : NEST[0], y: i ? NEST[1] : NEST[1] - 2, dir: null, p: 0, wait: i * 3.5, home: false, scared: false }));
  fright = 0; clock = 0;
}
function fill() { food = MAZE.map((row) => [...row].map((c) => (c === '.' || c === 'o' ? c : ''))); left = food.flat().filter(Boolean).length; }
function begin() { score = 0; lives = 3; level = 1; fill(); place(); mode = 'get'; timer = 1.4; }
function go(dir) {
  try { audio = audio || new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch {}
  if (mode === 'ready' || (mode === 'over' && timer <= 0)) begin();
  if (dir) bee.want = dir;
}
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'KeyP' && (mode === 'play' || mode === 'pause')) { mode = mode === 'play' ? 'pause' : 'play'; return; }
  const dir = KEYS[e.code];
  if (!dir && e.code !== 'Space' && e.code !== 'Enter') return;
  e.preventDefault(); if (mode === 'pause') mode = 'play'; go(dir);
});
let touch = null;
addEventListener('pointerdown', (e) => { touch = [e.clientX, e.clientY]; if (mode === 'pause') mode = 'play'; go(); });
addEventListener('pointermove', (e) => {
  if (!touch) return;
  const dx = e.clientX - touch[0], dy = e.clientY - touch[1];
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
  go(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up')); touch = [e.clientX, e.clientY];
});
addEventListener('pointerup', () => { touch = null; }); addEventListener('pointercancel', () => { touch = null; });
addEventListener('blur', () => { if (mode === 'play') mode = 'pause'; });
function move(a, amount, choose) {
  while (amount > 0) {
    if (a.p === 0) { a.dir = choose(a); if (!a.dir) return; }
    const bit = Math.min(amount, 1 - a.p); a.p += bit; amount -= bit;
    if (a.p > 0.9999) { a.x = wrap(a.x + DIRS[a.dir][0]); a.y += DIRS[a.dir][1]; a.p = 0; if (a === bee) arrive(); }
  }
}
const spot = (a) => { const d = a.dir ? DIRS[a.dir] : [0, 0]; return [a.x + d[0] * a.p, a.y + d[1] * a.p]; };
const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' };
function turnBack(a) { if (a.dir && a.p > 0) { a.x = wrap(a.x + DIRS[a.dir][0]); a.y += DIRS[a.dir][1]; a.p = 1 - a.p; a.dir = opposite[a.dir]; } }
function steer(a) {
  for (const dir of [a.want, a.dir]) if (dir && open(a.x + DIRS[dir][0], a.y + DIRS[dir][1])) return dir;
  return null;
}
function arrive() {
  const f = food[bee.y][bee.x];
  if (!f) return;
  food[bee.y][bee.x] = ''; left -= 1; score += f === 'o' ? 50 : 10;
  if (f === 'o') {
    fright = Math.max(2.5, 7.5 - level * 0.7); eaten = 0; beep(220, 880, 0.35);
    for (const w of wasps) if (!w.home) { w.scared = true; turnBack(w); }
  } else beep(left % 2 ? 520 : 610, 700, 0.05);
}
function goal(w) {
  const d = bee.dir ? DIRS[bee.dir] : [0, 0];
  // Now and then they give up the hunt and go back to a corner each.
  if (clock % 27 < 6) return [[COLS - 2, 1], [1, 1], [COLS - 2, ROWS - 2], [1, ROWS - 2]][w.i];
  if (w.i === 1) return [bee.x + d[0] * 4, bee.y + d[1] * 4];
  if (w.i === 2) return [2 * bee.x - wasps[0].x, 2 * bee.y - wasps[0].y];
  if (w.i === 3 && Math.hypot(w.x - bee.x, w.y - bee.y) < 6) return [1, ROWS - 2];
  return [bee.x, bee.y];
}
const inNest = (w) => Math.abs(w.x - NEST[0]) <= 1 && (w.y === NEST[1] || w.y === NEST[1] - 1);
function hunt(w) {
  if (w.home && w.x === NEST[0] && w.y === NEST[1]) { w.home = false; w.scared = false; }
  const inside = inNest(w);
  const ways = Object.keys(DIRS).filter((dir) => open(w.x + DIRS[dir][0], w.y + DIRS[dir][1], w.home || inside));
  const on = ways.filter((dir) => dir !== opposite[w.dir]);
  const from = on.length ? on : ways;
  if (w.scared && !w.home && !inside) return from[Math.floor(Math.random() * from.length)];
  const [gx, gy] = w.home ? NEST : inside ? [NEST[0], NEST[1] - 2] : goal(w);
  const far = (dir) => Math.hypot(w.x + DIRS[dir][0] - gx, w.y + DIRS[dir][1] - gy);
  return from.sort((a, b) => far(a) - far(b))[0];
}
function step(dt) {
  clock += dt;
  if (fright > 0) { fright -= dt; if (fright <= 0) for (const w of wasps) w.scared = false; }
  if (bee.want && bee.dir && bee.want === opposite[bee.dir]) turnBack(bee);
  move(bee, dt * Math.min(8.5, 6.6 + level * 0.25), steer);
  if (bee.dir === 'left') bee.face = 1; else if (bee.dir === 'right') bee.face = 0;
  if (!left) { mode = 'won'; timer = 1.8; beep(440, 1320, 0.7); return; }
  for (const w of wasps) {
    if (w.wait > 0) { w.wait -= dt; continue; }
    move(w, dt * (w.home ? 13 : w.scared ? 3.8 : Math.min(8.3, 5.1 + level * 0.4)), hunt);
    const a = spot(bee), b = spot(w);
    if (w.home || Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.65) continue;
    if (w.scared) {
      eaten += 1; const won = 100 * 2 ** eaten; score += won; pops.push({ x: b[0], y: b[1], text: String(won), left: 0.9 });
      w.home = true; w.scared = false; beep(900, 180, 0.3, 'square');
    } else { lives -= 1; beep(400, 70, 0.8, 'sawtooth'); mode = 'caught'; timer = 1.5; return; }
  }
}
function tick(dt) {
  timer -= dt; pops = pops.filter((p) => (p.left -= dt) > 0); best = Math.max(best, score);
  if (mode === 'play') step(dt);
  else if (timer > 0) return;
  else if (mode === 'get') mode = 'play';
  else if (mode === 'won') { level += 1; fill(); place(); mode = 'get'; timer = 1.4; }
  else if (mode === 'caught') { if (lives) { place(); mode = 'get'; timer = 1.2; } else { mode = 'over'; timer = 0.6; } }
}
const X = (x) => x * S + S / 2, Y = (y) => y * S + S / 2 + TOP;
function hex(x, y, r) { g.beginPath(); for (let i = 0; i < 6; i++) g.lineTo(x + r * Math.sin(i * Math.PI / 3), y + r * Math.cos(i * Math.PI / 3)); g.closePath(); }
function bug(x, y, body, stripes, flip, now, small) {
  g.save(); g.translate(x, y); g.scale((flip ? -1 : 1) * (small ? 0.7 : 1), small ? 0.7 : 1);
  g.fillStyle = 'rgba(224,242,254,.8)'; const flap = Math.sin(now / 28) * 3;
  g.beginPath(); g.ellipse(-3, -9, 4.5, 6 + flap, -0.4, 0, 7); g.fill(); g.beginPath(); g.ellipse(3, -9, 4, 5.5 - flap, 0.4, 0, 7); g.fill();
  g.fillStyle = body; g.beginPath(); g.ellipse(0, 0, 11, 8, 0, 0, 7); g.fill();
  g.fillStyle = stripes; g.fillRect(-6, -6.5, 3, 13); g.fillRect(-1, -7.5, 3, 15);
  g.beginPath(); g.moveTo(-10, -2); g.lineTo(-15, 0); g.lineTo(-10, 2); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(7, -2, 2.8, 0, 7); g.fill(); g.fillStyle = '#111'; g.beginPath(); g.arc(8, -2, 1.4, 0, 7); g.fill();
  g.restore();
}
function say(line, y, size, color, align, x) { g.font = '800 ' + size + 'px system-ui, sans-serif'; g.textAlign = align || 'center'; g.fillStyle = color; g.fillText(line, x === undefined ? W / 2 : x, y); }
function draw(now) {
  const k = Math.min(canvas.width / W, canvas.height / H);
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#1a0f04'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.setTransform(k, 0, 0, k, (canvas.width - W * k) / 2, (canvas.height - H * k) / 2);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const c = MAZE[y][x];
    if (c === '#') {
      hex(X(x), Y(y), S * 0.56); g.fillStyle = mode === 'won' && now % 400 < 200 ? '#fde68a' : '#b45309'; g.fill();
      hex(X(x), Y(y), S * 0.34); g.fillStyle = '#f59e0b'; g.fill();
    } else if (c === '-') { g.fillStyle = '#fcd34d'; g.fillRect(x * S, Y(y) - 2, S, 4); }
    const f = food[y][x];
    if (f === '.') { g.fillStyle = '#fef3c7'; g.beginPath(); g.arc(X(x), Y(y), 2.8, 0, 7); g.fill(); }
    else if (f) { g.fillStyle = '#f9a8d4'; g.beginPath(); g.arc(X(x), Y(y), 7 + Math.sin(now / 160) * 1.5, 0, 7); g.fill(); }
  }
  g.save(); g.beginPath(); g.rect(0, TOP, W, ROWS * S); g.clip();
  const everywhere = (a, paint) => { const [x, y] = spot(a); for (const shift of [-COLS, 0, COLS]) paint(X(x + shift), Y(y)); };
  if (mode !== 'over' && !(mode === 'caught' && now % 240 < 120)) everywhere(bee, (x, y) => bug(x, y, '#facc15', '#1c1917', bee.face, now));
  if (mode !== 'won') for (const w of wasps) {
    const ending = w.scared && fright < 2 && now % 300 < 150;
    everywhere(w, (x, y) => bug(x, y, w.home ? '#a8a29e' : w.scared && !ending ? '#1d4ed8' : w.color, w.scared && !ending ? '#bfdbfe' : '#1c1917', w.dir === 'left', now, w.home));
  }
  g.restore();
  for (const p of pops) say(p.text, Y(p.y) - (0.9 - p.left) * 20, 15, '#fff', 'center', X(p.x));
  say('SCORE ' + score, 28, 18, '#fde68a', 'left', 8); say('BEST ' + best, 28, 18, '#fde68a', 'right', W - 8); say('LEVEL ' + level, 28, 14, '#fff');
  for (let i = 0; i < lives; i++) bug(20 + i * 30, H - 15, '#facc15', '#1c1917', 0, 0, true);
  const words = { ready: ['HONEY CHASE', 'Tap or press an arrow key'], get: ['GET READY', 'Level ' + level], won: ['HONEY!', 'The comb is full'], over: ['STUNG OUT', 'Tap or press Space to fly again'], pause: ['PAUSED', 'Tap or press a key to go on'] }[mode];
  if (words) { g.fillStyle = 'rgba(26,15,4,.88)'; g.fillRect(30, H / 2 - 62, W - 60, 104); say(words[0], H / 2 - 14, 36, '#facc15'); say(words[1], H / 2 + 20, 17, '#fff'); }
}
let last = 0;
function frame(now) {
  const w = Math.round(innerWidth * devicePixelRatio), h = Math.round(innerHeight * devicePixelRatio);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  tick(Math.min(0.05, (now - last) / 1000)); last = now; draw(now); requestAnimationFrame(frame);
}
fill(); place(); requestAnimationFrame((now) => { last = now; frame(now); });
</script></body></html>`;
