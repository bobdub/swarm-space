import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { CABINET, PINBALL, type ArcadeSpot } from '@/lib/pub/pubArcade';
import { LOUNGE_FLOOR } from '@/lib/pub/pubLounge';
import { fitText, useCanvasTexture } from './canvasTexture';

/**
 * PinballTable — Raven Pinball: a sloped table on four legs under a lit back
 * box. A ball rolls about on it by itself, and the bumpers light as it passes.
 */

const { width: W, depth: D } = PINBALL;
const BACK = -CABINET.depth / 2;
/** The middle of the table, front to back. */
const MID = BACK + D / 2;
const SLOPE = 0.11;
const FIELD = { w: W - 0.1, l: D - 0.3 } as const;
/** On the playing field: across, and down from the top, both from its middle. */
const BUMPERS: Array<[number, number, string]> = [[0, -0.24, '#f59e0b'], [-0.14, -0.12, '#38bdf8'], [0.14, -0.12, '#c084fc']];

function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const [a, d] = [i * Math.PI / 5 - Math.PI / 2, i % 2 ? r * 0.45 : r];
    ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  ctx.fill();
}

/** A raven with her wings out, as in the game. */
function raven(ctx: CanvasRenderingContext2D, x: number, y: number, k: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = '#05070f';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 6, -8); ctx.quadraticCurveTo(s * 40, -48, s * 92, -26);
    for (const [px, py] of [[76, -14], [82, -2], [60, -2], [62, 12], [40, 8]]) ctx.lineTo(s * px, py);
    ctx.quadraticCurveTo(s * 20, 16, s * 7, 14);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(-9, -14); ctx.quadraticCurveTo(-13, 20, -14, 54); ctx.lineTo(-5, 48); ctx.lineTo(0, 58); ctx.lineTo(5, 48); ctx.lineTo(14, 54); ctx.quadraticCurveTo(13, 20, 9, -14);
  ctx.fill();
  ctx.beginPath(); ctx.arc(0, -22, 11, 0, 7); ctx.fill();
  ctx.fillStyle = '#94a3b8';
  ctx.beginPath(); ctx.moveTo(5, -30); ctx.lineTo(25, -25); ctx.lineTo(7, -18); ctx.fill();
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath(); ctx.arc(4, -25, 2.4, 0, 7); ctx.fill();
  ctx.restore();
}

function night(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas;
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#16225c');
  sky.addColorStop(0.6, '#43277f');
  sky.addColorStop(1, '#0e4a63');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 50; i++) ctx.fillRect((i * 137) % width, (i * 89) % (height * 0.6), 2, 2);
}

const drawBack = (ctx: CanvasRenderingContext2D) => {
  const { width, height } = ctx.canvas;
  night(ctx);
  ctx.fillStyle = '#fdf0c8';
  ctx.beginPath(); ctx.arc(width / 2, height * 0.38, 104, 0, 7); ctx.fill();
  raven(ctx, width / 2, height * 0.38, 2.1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [shift, color] of [[6, '#7c2d12'], [0, '#fbbf24']] as const) {
    ctx.fillStyle = color;
    fitText(ctx, 'RAVEN PINBALL', width / 2 + shift, height * 0.77 + shift, 74, width - 50);
  }
  ctx.fillStyle = '#ffffff';
  fitText(ctx, 'INSERT COIN', width / 2, height * 0.92, 30, width - 50);
};

const drawField = (ctx: CanvasRenderingContext2D) => {
  const { width, height } = ctx.canvas;
  night(ctx);
  ctx.fillStyle = 'rgba(253,240,200,0.3)';
  ctx.beginPath(); ctx.arc(width / 2, height * 0.62, 88, 0, 7); ctx.fill();
  raven(ctx, width / 2, height * 0.62, 1.4);
  ctx.fillStyle = '#fde047';
  for (const x of [0.32, 0.5, 0.68]) star(ctx, width * x, height * 0.1, 17);
  ctx.font = '800 26px system-ui, sans-serif';
  ctx.textAlign = 'center';
  [...'RAV'].forEach((letter, i) => ctx.fillText(letter, 34, height * (0.42 + i * 0.07)));
  [...'EN'].forEach((letter, i) => ctx.fillText(letter, width - 34, height * (0.45 + i * 0.07)));
  ctx.strokeStyle = '#f472b6';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(width / 2 + s * 128, height * 0.72); ctx.lineTo(width / 2 + s * 88, height * 0.83); ctx.stroke();
  }
};

/** Where the ball is at this moment: a slow wandering that never leaves the field. */
const wander = (t: number): [number, number] => [Math.sin(t * 1.7) * 0.2 + Math.sin(t * 2.9) * 0.08, Math.sin(t * 1.1) * 0.3 + Math.cos(t * 2.3) * 0.08 - 0.02];

function Field() {
  const ball = useRef<THREE.Mesh>(null);
  const caps = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const time = useRef(0);
  const field = useCanvasTexture(400, 540, drawField);
  useFrame((_, dt) => {
    time.current += Math.min(dt, 0.1);
    const [x, z] = wander(time.current);
    ball.current?.position.set(x, 0.022, z);
    BUMPERS.forEach(([bx, bz], i) => {
      const cap = caps.current[i];
      if (cap) cap.emissiveIntensity = Math.hypot(bx - x, bz - z) < 0.11 ? 2.2 : 0.6;
    });
  });
  return (
    <group position={[0, 0.97, MID + 0.1]} rotation={[SLOPE, 0, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[FIELD.w, FIELD.l]} />
        <meshBasicMaterial map={field} />
      </mesh>
      {BUMPERS.map(([x, z, color], i) => (
        <mesh key={color} position={[x, 0.03, z]}>
          <cylinderGeometry args={[0.05, 0.042, 0.06, 20]} />
          <meshStandardMaterial ref={(material) => { caps.current[i] = material; }} color={color} emissive={color} emissiveIntensity={0.6} />
        </mesh>
      ))}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.085, 0.025, FIELD.l / 2 - 0.09]} rotation={[0, s * 0.45, 0]}>
          <boxGeometry args={[0.125, 0.03, 0.026]} />
          <meshBasicMaterial color="#fbbf24" />
        </mesh>
      ))}
      <mesh ref={ball}>
        <sphereGeometry args={[0.02, 14, 10]} />
        <meshStandardMaterial color="#e2e8f0" emissive="#94a3b8" emissiveIntensity={0.7} roughness={0.2} />
      </mesh>
      {/* Rails either side, and across the front */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (W / 2 - 0.025), 0.03, 0]}>
          <boxGeometry args={[0.05, 0.1, FIELD.l + 0.06]} />
          <Metal />
        </mesh>
      ))}
      <mesh position={[0, 0.03, FIELD.l / 2 + 0.02]}>
        <boxGeometry args={[W, 0.1, 0.05]} />
        <Metal />
      </mesh>
    </group>
  );
}

const Metal = () => <meshStandardMaterial color="#cbd5e1" emissive="#cbd5e1" emissiveIntensity={0.25} roughness={0.3} metalness={0.4} />;
const Wood = () => <meshStandardMaterial color="#4c1d95" emissive="#4c1d95" emissiveIntensity={0.55} roughness={0.5} />;

export function PinballTable({ spot }: { spot: ArcadeSpot }) {
  const back = useCanvasTexture(512, 480, drawBack);
  const front = MID + D / 2;
  return (
    <group position={[-spot.r, LOUNGE_FLOOR, spot.f]} rotation={[0, spot.yaw, 0]}>
      {[-1, 1].flatMap((x) => [BACK + 0.08, front - 0.08].map((z) => (
        <mesh key={`${x}:${z}`} position={[x * (W / 2 - 0.05), 0.36, z]}>
          <boxGeometry args={[0.05, 0.72, 0.05]} />
          <Metal />
        </mesh>
      )))}
      <mesh position={[0, 0.81, MID]} rotation={[SLOPE, 0, 0]}>
        <boxGeometry args={[W, 0.26, D - 0.02]} />
        <Wood />
      </mesh>
      <Field />
      {/* The coin door, and a button either side for the flippers */}
      <mesh position={[0, 0.76, front + 0.005]} rotation={[SLOPE, 0, 0]}>
        <boxGeometry args={[0.24, 0.16, 0.02]} />
        <meshStandardMaterial color="#1c1917" emissive="#1c1917" emissiveIntensity={0.5} />
      </mesh>
      {[-0.05, 0.05].map((x) => (
        <mesh key={x} position={[x, 0.78, front + 0.018]}>
          <boxGeometry args={[0.045, 0.055, 0.006]} />
          <meshBasicMaterial color="#dc2626" />
        </mesh>
      ))}
      <mesh position={[W / 2 - 0.09, 0.8, front + 0.04]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.022, 0.012, 0.09, 14]} />
        <Metal />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (W / 2 + 0.005), 0.82, front - 0.12]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.025, 0.025, 0.02, 14]} />
          <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={0.6} />
        </mesh>
      ))}
      <mesh position={[0, 1.52, BACK + 0.13]}>
        <boxGeometry args={[W, 0.8, 0.24]} />
        <Wood />
      </mesh>
      <mesh position={[0, 1.52, BACK + 0.255]}>
        <planeGeometry args={[W - 0.06, 0.72]} />
        <meshBasicMaterial map={back} toneMapped={false} />
      </mesh>
    </group>
  );
}
