/**
 * CalendarBoard — the crew's wall calendar, on the galley side of the bridge
 * door: this month's picture and its days large, and all thirteen months beside
 * them, each with its own small picture. A checked
 * day has a tick; today has a bright frame. It is redrawn only when the day
 * turns or somebody checks one off.
 */
import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { getRaven } from '@/lib/raven/ship/flight';
import { CREW_CALENDAR } from '@/lib/raven/ship/shipLayout';
import { MONTH_DAYS, MONTH_NAMES, getWorldClock, type WorldClock } from '@/lib/time/worldClock';
import { drawMonth } from './monthArt';
import { canvasTexture } from './RavenShip';

const LOOK_S = 1;
const W = 1280;
const H = 1000;
const INK = '#ffc56a';
const SOFT = '#d2bf9f';
const DIM = '#4a3a20';
const TICK = '#5fe08a';
const YEAR_DAY = MONTH_NAMES.length * MONTH_DAYS + 1;

function tick(g: CanvasRenderingContext2D, x: number, y: number, size: number) {
  g.strokeStyle = TICK;
  g.lineWidth = size * 0.16;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x - size * 0.4, y);
  g.lineTo(x - size * 0.1, y + size * 0.3);
  g.lineTo(x + size * 0.45, y - size * 0.35);
  g.stroke();
}

function draw(g: CanvasRenderingContext2D, c: WorldClock, checked: ReadonlySet<number>) {
  const font = (px: number, weight = 600) => { g.font = `${weight} ${px}px system-ui, sans-serif`; };
  g.fillStyle = '#170f08';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = '#b08d57';
  g.lineWidth = 10;
  g.strokeRect(9, 9, W - 18, H - 18);
  g.textBaseline = 'middle';

  // This month, seven days to a row.
  const left = 50;
  const cell = 98;
  const wide = 7 * cell - 8;
  if (c.month === null) {
    g.fillStyle = '#3a2a14';
    g.fillRect(left, 40, wide, 290);
  } else {
    drawMonth(g, MONTH_NAMES[c.month - 1], left, 40, wide, 290, 0.96);
  }
  g.textAlign = 'left';
  g.shadowColor = 'rgba(0,0,0,0.85)';
  g.shadowBlur = 14;
  g.fillStyle = '#fff3dc';
  font(80, 700);
  g.fillText(c.month === null ? 'Year Day' : MONTH_NAMES[c.month - 1], left + 26, 156);
  font(38);
  g.fillText(`Year ${c.year}`, left + 30, 222);
  g.shadowBlur = 0;
  const first = c.month === null ? YEAR_DAY : (c.month - 1) * MONTH_DAYS + 1;
  for (let i = 0; i < (c.month === null ? 1 : MONTH_DAYS); i++) {
    const day = first + i;
    const x = left + (i % 7) * cell;
    const y = 350 + Math.floor(i / 7) * 118;
    const now = day === c.dayOfYear;
    g.fillStyle = now ? '#3a2a14' : '#22170d';
    g.fillRect(x, y, cell - 8, 110);
    if (now) {
      g.strokeStyle = INK;
      g.lineWidth = 6;
      g.strokeRect(x + 3, y + 3, cell - 14, 104);
    }
    g.textAlign = 'left';
    g.fillStyle = day <= c.dayOfYear ? INK : '#8a7355';
    font(34);
    g.fillText(String(i + 1), x + 13, y + 28);
    if (checked.has(day)) tick(g, x + (cell - 8) / 2, y + 72, 50);
  }
  g.fillStyle = checked.has(c.dayOfYear) ? TICK : INK;
  g.textAlign = 'left';
  font(40);
  g.fillText(checked.has(c.dayOfYear) ? 'Today is checked off' : 'Today is not checked off yet', left, 868);
  g.fillStyle = SOFT;
  font(32, 500);
  g.fillText(`Day ${c.dayOfYear} of 365 · ${checked.size} checked this year`, left, 924);

  // The year: a row to a month, a dot to a day.
  const list = 790;
  const names = list + 68;
  const dots = list + 206;
  const dot = 8.8;
  MONTH_NAMES.forEach((name, m) => {
    const y = 68 + m * 66;
    const here = c.month === m + 1;
    if (here) {
      g.fillStyle = '#3a2a14';
      g.fillRect(list - 14, y - 32, W - list - 18, 64);
    }
    drawMonth(g, name, list - 4, y - 28, 56, 56);
    g.strokeStyle = here ? INK : '#6b5432';
    g.lineWidth = 3;
    g.strokeRect(list - 4, y - 28, 56, 56);
    g.textAlign = 'left';
    g.fillStyle = here ? INK : SOFT;
    font(31, here ? 700 : 500);
    g.fillText(name, names, y);
    for (let i = 0; i < MONTH_DAYS; i++) {
      const day = m * MONTH_DAYS + i + 1;
      g.fillStyle = checked.has(day) ? TICK : day === c.dayOfYear ? INK : day < c.dayOfYear ? '#7a6242' : DIM;
      g.fillRect(dots + i * dot, y - 13, dot - 2.6, 26);
    }
  });
  g.fillStyle = c.month === null ? INK : SOFT;
  font(31, c.month === null ? 700 : 500);
  g.fillText('Year Day', names, 926);
  g.fillStyle = checked.has(YEAR_DAY) ? TICK : c.month === null ? INK : DIM;
  g.fillRect(dots, 913, dot - 2.6, 26);
}

export function CalendarBoard() {
  const map = useMemo(() => canvasTexture(W, H, (g) => draw(g, getWorldClock(), new Set())), []);
  const seen = useMemo(() => ({ next: 0, shown: '' }), []);
  useEffect(() => () => map?.dispose(), [map]);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const calendar = getRaven()?.calendar;
    if (!calendar || !map || t < seen.next) return;
    seen.next = t + LOOK_S;
    const now = getEarthPoseTime();
    const c = getWorldClock(now);
    const checked = calendar.checked(now);
    const shown = `${c.year}|${c.dayOfYear}|${calendar.version}`;
    const g = (map.image as HTMLCanvasElement).getContext('2d');
    if (!g || shown === seen.shown) return;
    seen.shown = shown;
    draw(g, c, checked);
    map.needsUpdate = true;
  });
  return (
    <mesh position={[CREW_CALENDAR.x, CREW_CALENDAR.y, CREW_CALENDAR.z]} name="crew-calendar">
      <planeGeometry args={[CREW_CALENDAR.width, CREW_CALENDAR.width * (H / W)]} />
      <meshBasicMaterial map={map} toneMapped={false} />
    </mesh>
  );
}
