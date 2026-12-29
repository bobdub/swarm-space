import { gamePage } from './shell';

/**
 * Raven Pinball, one of the house machines: a night at sea with the raven.
 * Three balls. Bumpers, slingshots, the letters of RAVEN, three stars over the
 * top and a crow's nest that holds the ball a moment. All of it ours.
 */
export const html = gamePage({
  title: 'Raven Pinball', background: '#070b18', label: 'Raven Pinball: keep the ball in play with the two flippers',
  pad: {
    left: [{ label: 'Flip', code: 'ArrowLeft', name: 'Left flipper', wide: true }],
    right: [{ label: 'Launch', code: 'Space', name: 'Hold, then let go, to launch the ball' }, { label: 'Flip', code: 'ArrowRight', name: 'Right flipper', wide: true }],
  },
  script: `
const W = 420, H = 730, R = 9, STEP = 1 / 480, PULL = 850, FASTEST = 1500, MIDDLE = 193;
const mirror = (line) => line.map(([x, y]) => [2 * MIDDLE - x, y]);
const arch = Array.from({ length: 25 }, (_, i) => { const a = Math.PI * i / 24; return [210 - 190 * Math.cos(a), 200 - 190 * Math.sin(a)]; });
const guide = [[52, 515], [52, 590], [130, 641]], sling = [[82, 495], [82, 562], [124, 590], [82, 495]];
const lines = [[[20, 740], ...arch, [400, 740]], [[366, 740], [366, 230]], guide, mirror(guide), sling.slice(0, 3), mirror(sling.slice(0, 3)), [[167, 92], [167, 124]], [[219, 92], [219, 124]]];
const walls = lines.flatMap((line) => line.slice(1).map((to, i) => [...line[i], ...to]));
const gate = [366, 230, 400, 190];
const kicks = [sling, mirror(sling)].map((s) => ({ at: [...s[2], ...s[3]], lit: 0 }));
const bumpers = [[193, 195, '#f59e0b'], [128, 262, '#38bdf8'], [258, 262, '#c084fc']].map(([x, y, color]) => ({ x, y, r: 24, color, lit: 0 }));
const stars = [141, 193, 245].map((x) => ({ x, y: 108, on: false }));
const letters = [['R', 23, 330], ['A', 23, 372], ['V', 23, 414], ['E', 363, 345], ['N', 363, 395]].map(([letter, x, y]) => ({ letter, x, y, on: false }));
const nest = { x: 193, y: 345, r: 15, hold: 0, rest: 0 };
const flippers = [{ x: 134, y: 642, side: 1 }, { x: 252, y: 642, side: -1 }].map((f) => ({ ...f, up: false, a: 0.48, w: 0 }));
const LONG = 46;
let mode = 'ready', score = 0, balls = 3, times = 1, ball = null, power = -1, saved = 0, slow = 0, note = '', noteFor = 0, sparks = [];
const tell = (text) => { note = text; noteFor = 1.8; };
const add = (points, x, y) => { score += points * times; if (x !== undefined) sparks.push({ x, y, text: String(points * times), left: 0.8 }); };
/** Each ball is given back once, when it is gone right after its launch. */
function serve(again) { ball = { x: 383, y: 680, vx: 0, vy: 0, out: false, again }; power = -1; slow = 0; }
function begin() { score = 0; balls = 3; times = 1; for (const t of [...letters, ...stars]) t.on = false; saved = 0; mode = 'play'; serve(); }
function lost() {
  if (saved > 0) { saved = 0; tell('BALL SAVED'); serve(true); return; }
  balls -= 1; beep(300, 60, 0.7, 'sawtooth');
  if (balls) { serve(); tell('BALL ' + (4 - balls)); } else { mode = 'over'; ball = null; finish(score); }
}
const near = ([x1, y1, x2, y2]) => { const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((ball.x - x1) * dx + (ball.y - y1) * dy) / (dx * dx + dy * dy))); return [x1 + dx * t, y1 + dy * t]; };
/** Bounce off a point that itself moves at (mx, my). True on a real hit. */
function bounce(px, py, reach, spring, mx, my) {
  let nx = ball.x - px, ny = ball.y - py; const far = Math.hypot(nx, ny);
  if (far >= reach || !far) return false;
  nx /= far; ny /= far; ball.x = px + nx * reach; ball.y = py + ny * reach;
  const into = (ball.vx - (mx || 0)) * nx + (ball.vy - (my || 0)) * ny;
  if (into >= 0) return false;
  ball.vx -= (1 + spring) * into * nx; ball.vy -= (1 + spring) * into * ny;
  return [nx, ny, -into];
}
const kick = (hit, speed) => { ball.vx += hit[0] * speed; ball.vy += hit[1] * speed; };
function step() {
  for (const f of flippers) {
    const goal = f.up ? -0.5 : 0.48, before = f.a;
    f.a += Math.max(-STEP * 20, Math.min(STEP * 20, goal - f.a)); f.w = (f.a - before) / STEP * f.side;
  }
  if (!ball) return;
  if (nest.hold > 0) {
    nest.hold -= STEP; if (nest.hold > 0) return;
    ball.vx = (Math.random() < 0.5 ? -1 : 1) * (140 + Math.random() * 160); ball.vy = -260 - Math.random() * 120; nest.rest = 1.2; beep(300, 900, 0.2);
  }
  if (!ball.out && power >= 0) { ball.y = 680 + power * 22; ball.x = 383; ball.vx = ball.vy = 0; return; }
  ball.vy += PULL * STEP;
  const speed = Math.hypot(ball.vx, ball.vy); if (speed > FASTEST) { ball.vx *= FASTEST / speed; ball.vy *= FASTEST / speed; }
  ball.x += ball.vx * STEP; ball.y += ball.vy * STEP;
  if (!ball.out) {
    if (ball.y > 680) { ball.y = 680; ball.vy = 0; }
    if (ball.y < 190 && ball.x < 345) { ball.out = true; saved = ball.again ? 0 : 9; }
  }
  for (const wall of walls) bounce(...near(wall), R, 0.32);
  if (ball.out) bounce(...near(gate), R, 0.4);
  for (const s of kicks) { const hit = bounce(...near(s.at), R + 2, 0.4); if (hit && hit[2] > 40) { kick(hit, 330); s.lit = 0.15; add(25); beep(220, 440, 0.08, 'square'); } }
  for (const b of bumpers) { const hit = bounce(b.x, b.y, b.r + R, 0.6); if (hit) { kick(hit, 300); b.lit = 0.18; add(100, b.x, b.y - 30); beep(500 + b.x, 900 + b.x, 0.1); } }
  for (const t of letters) {
    const hit = bounce(...near([t.x, t.y, t.x, t.y + 30]), R + 3, 0.5);
    if (!hit || t.on) continue;
    t.on = true; add(250, t.x + (t.x < MIDDLE ? 26 : -26), t.y); beep(600, 1200, 0.12);
    if (letters.every((l) => l.on)) { for (const l of letters) l.on = false; add(5000, MIDDLE, 420); balls += 1; tell('THE RAVEN FLIES! EXTRA BALL'); beep(400, 1600, 0.8); }
  }
  for (const s of stars) if (!s.on && Math.hypot(ball.x - s.x, ball.y - s.y) < 20) {
    s.on = true; add(150, s.x, s.y - 14); beep(900, 1300, 0.09);
    if (stars.every((o) => o.on)) { for (const o of stars) o.on = false; times = Math.min(6, times + 1); tell('ALL SCORES × ' + times); beep(500, 1500, 0.5); }
  }
  if (nest.rest <= 0 && Math.hypot(ball.x - nest.x, ball.y - nest.y) < nest.r - 2 && Math.hypot(ball.vx, ball.vy) < 800) {
    nest.hold = 1; ball.x = nest.x; ball.y = nest.y; ball.vx = ball.vy = 0; add(1000, nest.x, nest.y + 38); tell("CROW'S NEST"); beep(700, 200, 0.4); return;
  }
  for (const f of flippers) {
    const tip = [f.x + f.side * Math.cos(f.a) * LONG, f.y + Math.sin(f.a) * LONG], [px, py] = near([f.x, f.y, ...tip]);
    bounce(px, py, R + 7, f.up && f.w ? 0.15 : 0.25, -f.w * (py - f.y), f.w * (px - f.x));
  }
  if (ball.y > H + 16) { lost(); return; }
  // A ball that found a place to rest gets a push.
  slow = ball.out && Math.hypot(ball.vx, ball.vy) < 14 && !flippers.some((f) => f.up) ? slow + STEP : 0;
  if (slow > 2.5) { slow = 0; ball.vx = (Math.random() - 0.5) * 300; ball.vy = -350; }
}
let owed = 0;
function tick(dt) {
  sparks = sparks.filter((s) => (s.left -= dt) > 0); noteFor -= dt; nest.rest -= dt;
  for (const b of [...bumpers, ...kicks]) b.lit = Math.max(0, b.lit - dt);
  if (mode === 'pause') return;
  if (ball && ball.out && nest.hold <= 0) saved = Math.max(0, saved - dt);
  if (power >= 0) power = Math.min(1, power + dt / 0.9);
  for (owed += dt; owed >= STEP; owed -= STEP) step();
}
const waiting = () => mode === 'play' && ball && !ball.out && ball.y > 640;
function draws() { if (waiting() && power < 0) power = 0; }
function lets() { if (power >= 0 && ball) { ball.vy = -(1130 + power * 370); ball.y = 680; beep(120, 500, 0.25); } power = -1; }
const start = () => { wake(); if (mode === 'pause') { mode = 'play'; return true; } if (mode === 'ready') { begin(); return true; } return false; };
function flip(side, up) { const f = flippers[side]; if (up && !f.up) beep(160, 90, 0.05, 'square'); f.up = up && mode === 'play'; }
const SIDES = { ArrowLeft: 0, KeyA: 0, KeyZ: 0, ShiftLeft: 0, ArrowRight: 1, KeyD: 1, Slash: 1, ShiftRight: 1 }, PLUNGER = ['Space', 'ArrowDown', 'KeyS', 'Enter'];
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'KeyP' && mode === 'play') { mode = 'pause'; return; }
  if (!(e.code in SIDES) && !PLUNGER.includes(e.code)) return;
  e.preventDefault(); if (e.repeat || start()) return;
  if (e.code in SIDES) flip(SIDES[e.code], true); else draws();
});
addEventListener('keyup', (e) => { if (e.code in SIDES) flip(SIDES[e.code], false); else if (PLUNGER.includes(e.code)) lets(); });
const fingers = new Map();
addEventListener('pointerdown', (e) => {
  if (start()) return;
  if (waiting()) { fingers.set(e.pointerId, 'plunger'); draws(); return; }
  const side = e.clientX < innerWidth / 2 ? 0 : 1; fingers.set(e.pointerId, side); flip(side, true);
});
const lift = (e) => { const what = fingers.get(e.pointerId); fingers.delete(e.pointerId); if (what === 'plunger') lets(); else if (what !== undefined) flip(what, false); };
addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
addEventListener('blur', () => { fingers.clear(); flippers.forEach((f) => { f.up = false; }); power = -1; if (mode === 'play') mode = 'pause'; });
const path = (points) => { g.beginPath(); points.forEach(([x, y]) => g.lineTo(x, y)); };
function star(x, y, r) { g.beginPath(); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, d = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d); } g.closePath(); }
function raven(x, y, k, beat) {
  g.save(); g.translate(x, y); g.scale(k, k); g.fillStyle = '#05070f'; g.strokeStyle = 'rgba(148,163,184,.5)'; g.lineWidth = 1.2;
  for (const s of [-1, 1]) { g.beginPath(); g.moveTo(s * 6, -8); g.quadraticCurveTo(s * 40, -48 - beat, s * 92, -26 - beat); g.lineTo(s * 76, -14 - beat / 2); g.lineTo(s * 82, -2 - beat / 2); g.lineTo(s * 60, -2); g.lineTo(s * 62, 12); g.lineTo(s * 40, 8); g.quadraticCurveTo(s * 20, 16, s * 7, 14); g.closePath(); g.fill(); g.stroke(); }
  g.beginPath(); g.moveTo(-9, -14); g.quadraticCurveTo(-13, 20, -14, 54); g.lineTo(-5, 48); g.lineTo(0, 58); g.lineTo(5, 48); g.lineTo(14, 54); g.quadraticCurveTo(13, 20, 9, -14); g.closePath(); g.fill(); g.stroke();
  g.beginPath(); g.arc(0, -22, 11, 0, 7); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(5, -30); g.lineTo(25, -25); g.lineTo(7, -18); g.closePath(); g.fillStyle = '#94a3b8'; g.fill();
  g.fillStyle = '#fbbf24'; g.beginPath(); g.arc(4, -25, 2.4, 0, 7); g.fill(); g.restore();
}
function table(time) {
  const outline = [[20, H + 10], ...arch, [400, H + 10]];
  path(outline); const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#111a44'); sky.addColorStop(0.55, '#2b1b57'); sky.addColorStop(1, '#0b2a3f'); g.fillStyle = sky; g.fill();
  g.save(); path(outline); g.clip();
  g.fillStyle = 'rgba(255,255,255,.6)'; for (let i = 0; i < 46; i++) g.fillRect(24 + (i * 137) % 372, 20 + (i * 89) % 400, 1.6, 1.6);
  g.fillStyle = 'rgba(253,240,200,.16)'; g.beginPath(); g.arc(MIDDLE, 430, 92, 0, 7); g.fill();
  raven(MIDDLE, 440, 1.15, Math.sin(time / 500) * 5);
  for (let i = 0; i < 3; i++) { g.fillStyle = ['rgba(14,116,144,.5)', 'rgba(12,74,110,.6)', 'rgba(8,47,73,.8)'][i]; g.beginPath(); g.moveTo(0, H + 10); for (let x = 0; x <= W; x += 14) g.lineTo(x, 655 + i * 24 + Math.sin(x / 26 + time / 700 + i * 2) * 5); g.lineTo(W, H + 10); g.fill(); }
  g.restore();
}
function draw(time) {
  table(time); g.lineCap = g.lineJoin = 'round';
  for (const s of [sling, mirror(sling)]) { path(s); g.fillStyle = '#3b1d5e'; g.fill(); }
  g.strokeStyle = '#94a3b8'; g.lineWidth = 4; for (const line of lines) { path(line); g.stroke(); }
  for (const s of kicks) { g.strokeStyle = s.lit ? '#fff' : '#f472b6'; g.lineWidth = s.lit ? 7 : 5; path([[s.at[0], s.at[1]], [s.at[2], s.at[3]]]); g.stroke(); }
  if (ball && ball.out) { g.strokeStyle = '#64748b'; g.lineWidth = 3; path([[gate[0], gate[1]], [gate[2], gate[3]]]); g.stroke(); }
  for (const s of stars) { star(s.x, s.y, 13); g.fillStyle = s.on ? '#fde047' : 'rgba(253,224,71,.18)'; g.fill(); g.strokeStyle = '#fde047'; g.lineWidth = 1.5; g.stroke(); }
  for (const b of bumpers) {
    g.fillStyle = '#e2e8f0'; g.beginPath(); g.arc(b.x, b.y, b.r + (b.lit ? 3 : 0), 0, 7); g.fill();
    g.fillStyle = b.lit ? '#fff' : b.color; g.beginPath(); g.arc(b.x, b.y, b.r - 5, 0, 7); g.fill();
    g.fillStyle = '#0f172a'; star(b.x, b.y, 10); g.fill();
  }
  for (const t of letters) {
    g.strokeStyle = t.on ? '#fbbf24' : '#e2e8f0'; g.lineWidth = 6; path([[t.x, t.y], [t.x, t.y + 30]]); g.stroke();
    say(t.letter, t.x + (t.x < MIDDLE ? 19 : -19), t.y + 22, 18, t.on ? '#fbbf24' : 'rgba(226,232,240,.4)');
  }
  g.strokeStyle = '#a16207'; g.lineWidth = 5; g.fillStyle = '#020617'; g.beginPath(); g.arc(nest.x, nest.y, nest.r, 0, 7); g.fill(); g.stroke();
  for (const f of flippers) { g.strokeStyle = '#fbbf24'; g.lineWidth = 14; path([[f.x, f.y], [f.x + f.side * Math.cos(f.a) * LONG, f.y + Math.sin(f.a) * LONG]]); g.stroke(); g.fillStyle = '#7c2d12'; g.beginPath(); g.arc(f.x, f.y, 4, 0, 7); g.fill(); }
  const drawn = power < 0 ? 0 : power * 22;
  g.strokeStyle = '#cbd5e1'; g.lineWidth = 3; g.beginPath(); for (let i = 0; i <= 8; i++) g.lineTo(383 + (i % 2 ? 7 : -7), 694 + drawn + i * (36 - drawn) / 8); g.stroke();
  if (power >= 0) { g.fillStyle = '#ef4444'; g.fillRect(405, 700 - power * 120, 7, power * 120); }
  if (ball) { const shine = g.createRadialGradient(ball.x - 3, ball.y - 4, 1, ball.x, ball.y, R); shine.addColorStop(0, '#fff'); shine.addColorStop(1, '#64748b'); g.fillStyle = shine; g.beginPath(); g.arc(ball.x, ball.y, R, 0, 7); g.fill(); }
  for (const s of sparks) say(s.text, s.x, s.y - (0.8 - s.left) * 26, 14, '#fef9c3');
  say(String(score), 12, 26, 22, '#fbbf24', 'left'); say('BEST ' + Math.max(best, score), W - 10, 22, 13, '#cbd5e1', 'right');
  if (times > 1) say('× ' + times, 12, 46, 14, '#fde047', 'left');
  for (let i = 0; i < balls - (ball ? 1 : 0); i++) { g.fillStyle = '#cbd5e1'; g.beginPath(); g.arc(W - 16 - i * 15, 38, 5, 0, 7); g.fill(); }
  if (noteFor > 0) say(note, MIDDLE, 312, 19, '#fff');
  else if (waiting() && power < 0) { say('HOLD, THEN LET GO', MIDDLE, 302, 18, '#fff'); say('to launch: Space, or touch the table', MIDDLE, 322, 13, '#cbd5e1'); }
  if (saved > 0 && ball && ball.out && time % 400 < 250) say('BALL SAVE', MIDDLE, 690, 13, '#4ade80');
  const words = { ready: ['RAVEN PINBALL', 'Tap or press a key to start'], over: ['BALLS AWAY', 'Put in another coin to play again'], pause: ['PAUSED', 'Tap or press a key to go on'] }[mode];
  if (words) sign(W, H / 2, words, '#fbbf24');
}
run(W, H, tick, draw);
`,
});
