/** Draws the chart of space (`spaceChart.ts`) on the mini-map: you in the middle, the bow up. */
import { edgePin, formatDistance } from '@/lib/brain/navigation';
import type { ChartPoint, SpaceChart } from '@/lib/raven/ship/spaceChart';
import type { WorldId } from '@/lib/raven/ship/worlds';

const DARK = 'hsla(265, 70%, 8%, 0.95)';
const WORLD = {
  earth: { fill: 'hsla(205, 75%, 42%, 0.85)', edge: 'hsl(190, 85%, 70%)', hue: 200, glyph: '🌍' },
  moon: { fill: 'hsla(30, 10%, 62%, 0.9)', edge: 'hsl(40, 25%, 88%)', hue: 40, glyph: '🌕' },
  cindra: { fill: 'hsla(12, 65%, 30%, 0.95)', edge: 'hsl(16, 95%, 62%)', hue: 16, glyph: '🌋' },
  verdane: { fill: 'hsla(160, 45%, 34%, 0.95)', edge: 'hsl(155, 60%, 65%)', hue: 155, glyph: '🪐' },
  nivara: { fill: 'hsla(205, 55%, 72%, 0.95)', edge: 'hsl(200, 80%, 90%)', hue: 200, glyph: '❄️' },
} satisfies Record<WorldId, { fill: string; edge: string; hue: number; glyph: string }>;
const SKY: Record<string, string> = { sun: '☀️', cat: '🐈', dragon: '🐉', ship: '⛵', flask: '⚗️' };
/** Above or below the decks by less than this (m) goes unsaid. */
const LEVEL_M = 50;
/** Closer to straight up or down than this, there is no way across the chart to point. */
const OVERHEAD = 0.15;

const height = (above: number): string => (Math.abs(above) < LEVEL_M ? '' : ` ${above > 0 ? '▲' : '▼'}${formatDistance(Math.abs(above))}`);

function write(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number): void {
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const half = ctx.measureText(text).width / 2 + 3;
  const at = Math.max(half, Math.min(size - half, x));
  ctx.lineWidth = 3;
  ctx.strokeStyle = DARK;
  ctx.strokeText(text, at, y);
  ctx.fillStyle = 'hsl(0, 0%, 96%)';
  ctx.fillText(text, at, y);
}

/** On the edge, the way to something off the chart. Returns where the pin stands. */
function pin(ctx: CanvasRenderingContext2D, p: ChartPoint, size: number, glyph: string, hue: number, label: string): [number, number] {
  const [x, y] = edgePin(p.x, p.ahead, size, 13);
  const turn = Math.atan2(-p.ahead, p.x);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.fillStyle = `hsl(${hue}, 90%, 65%)`;
  ctx.beginPath();
  ctx.moveTo(13, 0); ctx.lineTo(7, -5); ctx.lineTo(7, 5); ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.font = '13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'hsl(0, 0%, 96%)';
  ctx.fillText(glyph, x, y + 1);
  if (label) write(ctx, label, x, y + (y > size / 2 ? -15 : 15), size);
  return [x, y];
}

export function drawSpaceChart(ctx: CanvasRenderingContext2D, chart: SpaceChart, size: number, range: number): void {
  const mid = size / 2;
  const px = mid / range;
  const at = (p: ChartPoint): [number, number] => [mid + p.x * px, mid - p.ahead * px];
  ctx.fillStyle = 'hsl(240, 45%, 5%)';
  ctx.fillRect(0, 0, size, size);

  // Rings a third of the way out each, to judge distance by.
  ctx.strokeStyle = 'hsla(180, 60%, 60%, 0.18)';
  ctx.lineWidth = 1;
  for (const k of [1 / 3, 2 / 3, 1]) {
    ctx.beginPath(); ctx.arc(mid, mid, mid * k, 0, Math.PI * 2); ctx.stroke();
  }

  for (const s of chart.sky) {
    if (Math.hypot(s.x, s.ahead) > OVERHEAD) pin(ctx, s, size, SKY[s.id] ?? '✦', 48, '');
  }

  const pinned: [number, number][] = [];
  // The lowest first, so that what is above lies over it.
  for (const w of [...chart.worlds].sort((a, b) => a.above - b.above)) {
    const look = WORLD[w.id];
    const [x, y] = at(w);
    const r = Math.max(5, w.radius * px);
    const off = Math.hypot(Math.max(0, Math.abs(x - mid) - mid), Math.max(0, Math.abs(y - mid) - mid)) > r;
    if (off) {
      pinned.push(pin(ctx, w, size, look.glyph, look.hue, formatDistance(w.sight.metres)));
      continue;
    }
    ctx.fillStyle = look.fill;
    ctx.strokeStyle = look.edge;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // Its name clear of you in the middle.
    const by = y + (y >= mid ? 1 : -1) * (r < 20 ? r + 8 : Math.min(r * 0.5, 40));
    const name = Math.abs(by - mid) < 16 && Math.abs(x - mid) < 60 ? mid + 26 : by;
    write(ctx, `${w.name}${height(w.above)}`, x, Math.max(9, Math.min(size - 9, name)), size);
  }

  if (chart.home) {
    const [x, y] = at(chart.home);
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'hsl(0, 0%, 96%)';
    if (x > 0 && x < size && y > 0 && y < size) ctx.fillText('🏠', x, y);
  }
  // Your land: a flag on each piece, and the distance to the nearest, which is pinned to the edge when it is off the map.
  const far = (p: ChartPoint) => Math.hypot(p.x, p.ahead, p.above);
  [...chart.land].sort((a, b) => far(a) - far(b)).forEach((p, i) => {
    const [x, y] = at(p);
    if (x < 0 || x > size || y < 0 || y > size) {
      if (i > 0) return;
      // From far off, land lies the same way as its world: the flag goes beside that pin, not over it.
      const [ex, ey] = edgePin(p.x, p.ahead, size, 13);
      const by = pinned.find(([wx, wy]) => Math.hypot(wx - ex, wy - ey) < 26);
      if (!by) { pin(ctx, p, size, '🚩', 130, formatDistance(far(p))); return; }
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'hsl(0, 0%, 96%)';
      ctx.fillText('🚩', by[0] + (by[0] > mid ? -18 : 18), by[1]);
      return;
    }
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'hsl(0, 0%, 96%)';
    ctx.fillText('🚩', x, y);
    if (i === 0) write(ctx, formatDistance(far(p)), x, y + (y > size / 2 ? 13 : -13), size);
  });
  if (chart.ship) {
    const [x, y] = at(chart.ship);
    if (x > 0 && x < size && y > 0 && y < size) {
      ctx.fillStyle = 'hsl(45, 95%, 60%)';
      ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
      write(ctx, 'The Raven', x, y + 12, size);
    } else pin(ctx, chart.ship, size, '🐦‍⬛', 45, formatDistance(Math.hypot(chart.ship.x, chart.ship.ahead, chart.ship.above)));
  }

  // You, the bow up.
  ctx.fillStyle = 'hsl(180, 90%, 65%)';
  ctx.strokeStyle = DARK;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(mid, mid - 11); ctx.lineTo(mid + 5.5, mid + 7); ctx.lineTo(mid, mid + 3); ctx.lineTo(mid - 5.5, mid + 7); ctx.closePath();
  ctx.fill(); ctx.stroke();

  ctx.strokeStyle = 'hsla(180, 80%, 60%, 0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, size, size);
}
