/**
 * WorldClockFace — the wall clock and calendar, hung in the bar and on The
 * Raven's bridge. Both show `getWorldClock`, so they always agree.
 *
 * It is one small picture on a flat plate, facing local +Z. The picture is
 * redrawn only when the game minute has changed (every 8.6 s or so) and only
 * while the plate is in the camera's view; there is no timer.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { getWorldClock, worldDateLabel, worldMinuteAt, type WorldClock } from '@/lib/time/worldClock';

const W = 512;
const H = 720;
/** Height of the plate for a width of 1. */
const WORLD_CLOCK_ASPECT = H / W;

const LOOKS = {
  tavern: { back: '#24150c', frame: '#c9a24a', dial: '#f1e4c3', ink: '#2a190e', text: '#f4c46a', soft: '#d9c79c', plank: '#3a2414', glow: 0.4 },
  ship: { back: '#170f08', frame: '#b08d57', dial: '#1f2b33', ink: '#ffe3b0', text: '#ffc56a', soft: '#d2bf9f', plank: '#4a3a26', glow: 0.9 },
} as const;
export type WorldClockLook = keyof typeof LOOKS;

function hand(g: CanvasRenderingContext2D, turn: number, length: number, width: number) {
  g.save();
  g.rotate(turn * Math.PI * 2);
  g.lineWidth = width;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(0, length * 0.16);
  g.lineTo(0, -length);
  g.stroke();
  g.restore();
}

/** The Moon as it is lit: from the right while it grows, from the left while it wanes. */
function drawMoon(g: CanvasRenderingContext2D, x: number, y: number, r: number, age: number) {
  g.fillStyle = '#3b3f4c';
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  const waxing = age < 0.5;
  const edge = Math.cos(age * Math.PI * 2);
  g.fillStyle = '#f3efdf';
  g.beginPath();
  g.arc(x, y, r, -Math.PI / 2, Math.PI / 2, !waxing);
  g.ellipse(x, y, r * Math.abs(edge), r, 0, Math.PI / 2, -Math.PI / 2, waxing === edge > 0);
  g.fill();
}

function drawWorldClock(g: CanvasRenderingContext2D, c: WorldClock, look: WorldClockLook) {
  const p = LOOKS[look];
  g.fillStyle = p.back;
  g.fillRect(0, 0, W, H);
  g.strokeStyle = p.frame;
  g.lineWidth = 10;
  g.strokeRect(11, 11, W - 22, H - 22);

  // The dial, with the hours in the usual twelve.
  g.save();
  g.translate(W / 2, 232);
  g.fillStyle = p.dial;
  g.beginPath();
  g.arc(0, 0, 190, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 12;
  g.stroke();
  g.fillStyle = p.ink;
  g.strokeStyle = p.ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 40px Georgia, serif';
  for (let i = 1; i <= 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const x = Math.sin(a);
    const y = -Math.cos(a);
    const major = i % 5 === 0;
    g.lineWidth = major ? 6 : 2;
    g.beginPath();
    g.moveTo(x * (major ? 162 : 170), y * (major ? 162 : 170));
    g.lineTo(x * 178, y * 178);
    g.stroke();
    if (major) g.fillText(String(i / 5), x * 134, y * 134 + 2);
  }
  const hours = c.hour + c.minute / 60;
  hand(g, hours / 12, 92, 13);
  hand(g, c.minute / 60, 142, 7);
  g.beginPath();
  g.arc(0, 0, 13, 0, Math.PI * 2);
  g.fill();
  g.restore();

  // The date plate.
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = p.text;
  g.font = 'bold 84px Georgia, serif';
  g.fillText(c.time, W / 2, 486);
  g.fillStyle = p.frame;
  g.fillRect(60, 534, W - 120, 3);
  g.fillStyle = p.text;
  g.font = 'bold 46px Georgia, serif';
  g.fillText(worldDateLabel(c), W / 2, 572, W - 60);
  g.fillStyle = p.soft;
  g.font = '32px Georgia, serif';
  g.fillText(`Year ${c.year} · Day ${c.dayOfYear} of 365`, W / 2, 618, W - 60);
  g.textAlign = 'left';
  const phase = g.measureText(c.moonPhase).width;
  const left = (W - phase - 54) / 2;
  drawMoon(g, left + 20, 664, 20, c.moonAge);
  g.fillStyle = p.soft;
  g.fillText(c.moonPhase, left + 54, 666);
}

/** The face as a texture. `update` redraws it when the game minute has changed. */
function makeFace(look: WorldClockLook) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  let shown: number | null = null;
  const update = () => {
    const now = worldMinuteAt();
    if (now === shown) return;
    shown = now;
    const g = canvas.getContext('2d');
    if (!g) return;
    drawWorldClock(g, getWorldClock(), look);
    texture.needsUpdate = true;
  };
  update();
  return { texture, update };
}

export function WorldClockFace({ width, look }: { width: number; look: WorldClockLook }) {
  const face = useMemo(() => makeFace(look), [look]);
  useEffect(() => () => face.texture.dispose(), [face]);
  const height = width * WORLD_CLOCK_ASPECT;
  const p = LOOKS[look];
  return (
    <group name="world-clock">
      <mesh position={[0, 0, -0.025]} castShadow>
        <boxGeometry args={[width + 0.08, height + 0.08, 0.04]} />
        <meshStandardMaterial color={p.plank} roughness={0.8} />
      </mesh>
      {/* Called just before the plate is drawn, so a clock out of view costs nothing. */}
      <mesh onBeforeRender={face.update}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial map={face.texture} emissiveMap={face.texture} emissive="#ffffff" emissiveIntensity={p.glow} roughness={0.8} />
      </mesh>
    </group>
  );
}
