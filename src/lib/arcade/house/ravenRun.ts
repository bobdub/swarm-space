/** Raven Run, one of the house games. Ours. */

export const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Raven Run</title>
<style>html,body{margin:0;height:100%;background:#0b0820;overflow:hidden;font-family:system-ui,sans-serif}canvas{display:block;width:100%;height:100%;touch-action:none}</style></head>
<body><canvas id="c" role="img" aria-label="Raven Run: hold to climb, let go to glide"></canvas><script>
const canvas = document.getElementById('c'), g = canvas.getContext('2d'), W = 480, H = 640;
let held = false, mode = 'ready', best = 0, score, y, v, gates, coins, travelled, last = 0;
const stars = Array.from({ length: 60 }, () => [Math.random() * W, Math.random() * H, Math.random() * 1.6 + 0.4]);
function reset() { score = 0; y = H / 2; v = 0; gates = []; coins = []; travelled = 0; }
function press() { if (mode !== 'play') { if (mode === 'over' && performance.now() - last < 500) return; reset(); mode = 'play'; } held = true; }
addEventListener('pointerdown', press); addEventListener('pointerup', () => { held = false; }); addEventListener('pointercancel', () => { held = false; });
addEventListener('keydown', (e) => { if (['Space', 'ArrowUp', 'Enter'].includes(e.code)) { e.preventDefault(); if (!e.repeat) press(); } });
addEventListener('keyup', () => { held = false; }); addEventListener('blur', () => { held = false; });
function step(dt) {
  const speed = 150 + Math.min(170, score * 5);
  v = Math.max(-300, Math.min(340, v + (held ? -900 : 760) * dt)); y += v * dt; travelled += speed * dt;
  if (!gates.length || gates[gates.length - 1].x < W - 230) {
    const gap = Math.max(150, 220 - score * 2), top = 60 + Math.random() * (H - gap - 120);
    gates.push({ x: W + 40, top, gap, passed: false }); coins.push({ x: W + 175, y: 100 + Math.random() * (H - 200) });
  }
  for (const gate of gates) {
    gate.x -= speed * dt;
    if (!gate.passed && gate.x < 90) { gate.passed = true; score += 1; }
    if (Math.abs(gate.x - 110) < 36 && (y - 13 < gate.top || y + 13 > gate.top + gate.gap)) over();
  }
  for (const coin of coins) { coin.x -= speed * dt; if (Math.hypot(coin.x - 110, coin.y - y) < 30) { coin.x = -99; score += 2; } }
  gates = gates.filter((gate) => gate.x > -60); coins = coins.filter((coin) => coin.x > -30);
  if (y < 0 || y > H) over();
}
function over() { mode = 'over'; held = false; best = Math.max(best, score); last = performance.now(); }
function text(line, at, size, color) { g.fillStyle = color; g.font = '700 ' + size + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(line, W / 2, at); }
function draw(now) {
  const k = Math.min(canvas.width / W, canvas.height / H);
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#0b0820'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.setTransform(k, 0, 0, k, (canvas.width - W * k) / 2, (canvas.height - H * k) / 2);
  g.save(); g.beginPath(); g.rect(0, 0, W, H); g.clip();
  const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#1b0f45'); sky.addColorStop(1, '#5b1f6b'); g.fillStyle = sky; g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff'; for (const [x, sy, r] of stars) g.fillRect(((x - travelled * r * 0.12) % W + W) % W, sy, r, r);
  for (const gate of gates) {
    g.fillStyle = '#22d3ee'; g.fillRect(gate.x - 22, 0, 44, gate.top); g.fillRect(gate.x - 22, gate.top + gate.gap, 44, H);
    g.fillStyle = '#a5f3fc'; g.fillRect(gate.x - 28, gate.top - 12, 56, 12); g.fillRect(gate.x - 28, gate.top + gate.gap, 56, 12);
  }
  g.fillStyle = '#facc15'; for (const coin of coins) { g.beginPath(); g.ellipse(coin.x, coin.y, Math.abs(Math.cos(now / 200)) * 11 + 2, 12, 0, 0, 7); g.fill(); }
  g.save(); g.translate(110, y); g.rotate(v / 700);
  g.fillStyle = '#0f172a'; g.strokeStyle = '#e2e8f0'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(26, 0); g.lineTo(2, -11); g.lineTo(-24, -4); g.lineTo(-34, 6); g.lineTo(-8, 11); g.closePath(); g.fill(); g.stroke();
  const wing = Math.sin(now / (held ? 45 : 140)) * 18; g.beginPath(); g.moveTo(6, -4); g.lineTo(-14, -8 - wing); g.lineTo(-18, 2); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#facc15'; g.fillRect(12, -5, 4, 4); g.restore();
  if (mode === 'play') text(String(score), 70, 44, '#fff');
  else {
    g.fillStyle = 'rgba(11,8,32,.72)'; g.fillRect(0, 170, W, 190);
    text('RAVEN RUN', 230, 52, '#facc15');
    text(mode === 'over' ? 'Score ' + score + '   Best ' + best : 'Hold to climb, let go to glide', 290, 22, '#fff');
    text('Tap or press Space to fly', 330, 18, '#a5f3fc');
  }
  g.restore();
}
function frame(now) {
  const w = Math.round(innerWidth * devicePixelRatio), h = Math.round(innerHeight * devicePixelRatio);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const dt = Math.min(0.033, (now - (frame.at || now)) / 1000); frame.at = now;
  if (mode === 'play') step(dt);
  draw(now); requestAnimationFrame(frame);
}
reset(); requestAnimationFrame(frame);
</script></body></html>`;
