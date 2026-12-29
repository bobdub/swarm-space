/**
 * What every house machine shares: one canvas, sound, words, best scores, and
 * one game for one coin. A game's own script gets these from here:
 * `g`, `best`, `wake()`, `beep()`, `say()`, `sign()`, `finish(score)` and
 * `run(width, height, tick, draw)`. After `finish` a game never starts again by
 * itself: `CoinGame.tsx` hears of it and asks for the next coin. On a touch screen
 * the page also draws `pad`, buttons that press the game's own keys, under the picture.
 */
import { touchPadScript, type PadLayout } from '../touchPad';

export const gamePage = ({ title, label, background, script, pad }: { title: string; label: string; background: string; script: string; pad: Pick<PadLayout, 'left' | 'right'> }) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>html,body{margin:0;height:100%;background:${background};overflow:hidden}canvas{display:block;width:100%;height:calc(100% - var(--pad, 0px));touch-action:none}</style></head>
<body><canvas id="c" role="img" aria-label="${label}"></canvas><script>
const canvas = document.getElementById('c'), g = canvas.getContext('2d');
let best = 0, audio;
if (self.swarm) swarm.onShow((show) => { best = Math.max(best, show.best || 0); });
const finish = (score) => { best = Math.max(best, score); if (self.swarm) swarm.send({ over: true, score }); };
/** Browsers allow sound only from a press. */
function wake() { try { audio = audio || new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch {} }
function beep(from, to, time, kind) {
  if (!audio) return;
  const o = audio.createOscillator(), v = audio.createGain(), t = audio.currentTime;
  o.type = kind || 'triangle'; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + time);
  v.gain.setValueAtTime(0.06, t); v.gain.exponentialRampToValueAtTime(0.001, t + time);
  o.connect(v).connect(audio.destination); o.start(t); o.stop(t + time);
}
function say(line, x, y, size, color, align) { g.font = '800 ' + size + 'px system-ui, sans-serif'; g.textAlign = align || 'center'; g.fillStyle = color; g.fillText(line, x, y); }
/** Two lines on a dark band across the middle. */
function sign(width, y, words, color) { g.fillStyle = 'rgba(8,6,16,.88)'; g.fillRect(20, y - 62, width - 40, 104); say(words[0], width / 2, y - 14, 36, color); say(words[1], width / 2, y + 20, 17, '#fff'); }
function run(width, height, tick, draw) {
  let last = 0;
  const frame = (now) => {
    const w = Math.round(canvas.clientWidth * devicePixelRatio), h = Math.round(canvas.clientHeight * devicePixelRatio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    tick(Math.min(0.05, (now - last) / 1000)); last = now;
    const k = Math.min(w / width, h / height);
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '${background}'; g.fillRect(0, 0, w, h);
    g.setTransform(k, 0, 0, k, (w - width * k) / 2, (h - height * k) / 2);
    draw(now); requestAnimationFrame(frame);
  };
  requestAnimationFrame((now) => { last = now; frame(now); });
}
${script}
</script><script>${touchPadScript({ ...pad, room: true, show: 'touch' })}</script></body></html>`;
