/** The marks the Earth's map and the ground maps of the other worlds share. */
import { placeLabels } from '@/lib/brain/mapLabels';
import type { LandmarkKind, MapLandmark } from '@/lib/brain/mapLandmarks';
import { isPeerMuted } from '@/lib/brain/mutedPeersStore';
import { edgePin, formatDistance } from '@/lib/brain/navigation';

/** Is this body a person you muted? They are hidden in the world, so on the maps too. */
export const isMutedBody = (id: string): boolean => isPeerMuted(id.replace(/^peer-/, ''));

/** You: an arrow at the centre turned to your facing (a dot until the camera reports one). */
export function drawSelf(ctx: CanvasRenderingContext2D, heading: number | null, size: number): void {
  const c = size / 2;
  ctx.save();
  ctx.fillStyle = 'hsl(180, 90%, 65%)';
  ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.95)';
  ctx.lineWidth = 1.5;
  ctx.translate(c, c);
  ctx.beginPath();
  if (heading === null) {
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
  } else {
    // Canvas rotation is clockwise, like a compass bearing.
    ctx.rotate(heading);
    ctx.moveTo(0, -11); ctx.lineTo(5.5, 7); ctx.lineTo(0, 3); ctx.lineTo(-5.5, 7); ctx.closePath();
  }
  ctx.fill(); ctx.stroke();
  ctx.restore();
}

/** A place off the map: its icon and an arrow pinned to the edge in its direction, with the distance. */
export function drawEdgePin(
  ctx: CanvasRenderingContext2D, eastM: number, northM: number, distanceM: number, size: number, glyph: string, hue: number,
): void {
  const [x, y] = edgePin(eastM, northM, size, 16);
  const ang = Math.atan2(-northM, eastM); // canvas angle toward the place
  ctx.save();
  // Arrow tip pointing outward past the icon.
  ctx.translate(x, y);
  ctx.save();
  ctx.rotate(ang);
  ctx.fillStyle = `hsl(${hue}, 90%, 65%)`;
  ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.95)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(15, 0); ctx.lineTo(8, -6); ctx.lineTo(8, 6); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = `hsla(${hue}, 90%, 30%, 0.92)`;
  ctx.strokeStyle = `hsl(${hue}, 90%, 65%)`;
  ctx.beginPath();
  ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
  ctx.fill(); ctx.stroke();
  ctx.font = '13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph, 0, 1);
  // Distance label on the inward side so it never runs off the map.
  const label = formatDistance(distanceM);
  ctx.font = 'bold 10px sans-serif';
  const lx = -Math.cos(ang) * 22;
  const ly = -Math.sin(ang) * 18;
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.9)';
  ctx.strokeText(label, lx, ly);
  ctx.fillStyle = 'hsl(0, 0%, 96%)';
  ctx.fillText(label, lx, ly);
  ctx.restore();
}

export const LANDMARK_STYLE: Record<LandmarkKind, { glyph: string; size: number; z: number; showLabel: boolean }> = {
  dragonRoost: { glyph: '🐉', size: 15, z: 4, showLabel: true },
  emberIsle: { glyph: '🏰', size: 14, z: 4, showLabel: true },
  mountain: { glyph: '▲', size: 10, z: 0, showLabel: false },
  nest: { glyph: '🥚', size: 11, z: 1, showLabel: false },
  hive: { glyph: '🐝', size: 11, z: 1, showLabel: false },
  firePit: { glyph: '🔥', size: 12, z: 2, showLabel: false },
  bar: { glyph: '🍺', size: 13, z: 3, showLabel: true },
  volcano: { glyph: '🌋', size: 15, z: 4, showLabel: true },
  firstWalkers: { glyph: '🦎', size: 14, z: 4, showLabel: true },
  firstPlants: { glyph: '🌱', size: 14, z: 4, showLabel: true },
  npcVillage: { glyph: '🛖', size: 14, z: 4, showLabel: true },
  land: { glyph: '🚩', size: 13, z: 4, showLabel: true },
  house: { glyph: '🏡', size: 14, z: 4, showLabel: true },
  raven: { glyph: '🐦‍⬛', size: 14, z: 5, showLabel: true },
  home: { glyph: '🏠', size: 15, z: 5, showLabel: true },
};

/** One landmark icon on a dark disc so it reads on land and sea alike. */
export function drawLandmark(ctx: CanvasRenderingContext2D, lm: MapLandmark, x: number, y: number): void {
  const st = LANDMARK_STYLE[lm.kind];
  ctx.save();
  if (lm.kind === 'firePit' && !lm.lit) ctx.globalAlpha = 0.45;
  if (lm.kind === 'mountain') {
    ctx.fillStyle = 'hsl(30, 8%, 72%)';
    ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y - 5); ctx.lineTo(x + 5, y + 4); ctx.lineTo(x - 5, y + 4); ctx.closePath();
    ctx.fill(); ctx.stroke();
  } else {
    const r = st.size * 0.62;
    ctx.fillStyle = lm.kind === 'home' ? 'hsla(180, 90%, 30%, 0.9)' : lm.kind === 'raven' ? 'hsla(45, 90%, 38%, 0.95)' : 'hsla(265, 70%, 8%, 0.72)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (lm.kind === 'home') {
      ctx.strokeStyle = 'hsl(180, 90%, 65%)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.font = `${st.size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(st.glyph, x, y + 1);
  }
  ctx.restore();
}

/** The places' names over every icon, the most important first, none on top of another. */
export function drawLabels(ctx: CanvasRenderingContext2D, named: { lm: MapLandmark; x: number; y: number }[], size: number): void {
  ctx.save();
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.85)';
  ctx.fillStyle = 'hsl(0, 0%, 96%)';
  const labels = named.map(({ lm, x, y }) => ({
    text: lm.label, x, y, gap: LANDMARK_STYLE[lm.kind].size * 0.7, width: ctx.measureText(lm.label).width,
  }));
  for (const { text, left, y } of placeLabels(labels, size)) {
    ctx.strokeText(text, left, y);
    ctx.fillText(text, left, y);
  }
  ctx.restore();
}

export function drawNorthAndBorder(ctx: CanvasRenderingContext2D, size: number): void {
  // North is always up: a small arrow and N in the top-right corner,
  // clear of the middle where landmark labels sit.
  const nx = size - 14;
  ctx.fillStyle = 'hsla(265, 70%, 8%, 0.75)';
  ctx.fillRect(nx - 10, 3, 20, 28);
  ctx.fillStyle = 'hsl(0, 85%, 65%)';
  ctx.beginPath();
  ctx.moveTo(nx, 6); ctx.lineTo(nx + 5, 13); ctx.lineTo(nx - 5, 13); ctx.closePath();
  ctx.fill();
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('N', nx, 16);

  // Border
  ctx.strokeStyle = 'hsla(180, 80%, 60%, 0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, size, size);
}
