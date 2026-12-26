import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { beeLap } from '@/lib/arcade/house/beeLap';
import { MAZE } from '@/lib/arcade/house/honeyMaze';
import { CABINET, type ArcadeSpot } from '@/lib/pub/pubArcade';
import { LOUNGE_FLOOR } from '@/lib/pub/pubLounge';
import { fitText, useCanvasTexture } from './canvasTexture';

/**
 * BeeCabinet — the arcade's first cabinet, home of Honey Chase: a tall yellow
 * upright of the early eighties with red edges, a lit sign, a joystick and a
 * coin door. The art on it is ours. Its screen plays by itself until somebody
 * steps up, when the prompt opens the game.
 */

const SIDE = 0.045;
const INNER = CABINET.width - SIDE * 2;
/** Looked at from its right: z is forward, y up. The panels stand a little proud of the body between them. */
const PANEL: Array<[number, number]> = [
  [-0.45, 0], [0.32, 0], [0.32, 0.8], [0.45, 0.92], [0.45, 1.0], [0.18, 1.1], [0.05, 1.66], [0.33, 1.7], [0.33, 2.05], [-0.45, 2.05],
];
const BODY: Array<[number, number]> = [
  [-0.44, 0.02], [0.3, 0.02], [0.3, 0.8], [0.42, 0.91], [0.42, 0.97], [0.1, 1.07], [-0.03, 1.67], [0.3, 1.72], [0.3, 2.03], [-0.44, 2.03],
];
const between = (a: [number, number], b: [number, number]) => ({
  z: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, length: Math.hypot(b[0] - a[0], b[1] - a[1]), tilt: -Math.atan2(a[0] - b[0], b[1] - a[1]),
});
const SCREEN = between(BODY[5], BODY[6]);
const DECK = between(BODY[4], BODY[5]);
const APRON = between(BODY[2], BODY[3]);

const CELL = 16;
const TOP = 26;
const COLS = MAZE[0].length;
const ROWS = MAZE.length;
const WASPS = ['#ef4444', '#fb923c', '#38bdf8', '#c084fc'];
const FRAME_S = 1 / 10;
const LAP = beeLap();

function extrude(points: Array<[number, number]>, width: number) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const made = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  // Drawn along z and pushed along x.
  made.translate(0, 0, -width / 2).rotateY(-Math.PI / 2);
  return made;
}

/** A bee, or a wasp in another colour, `size` pixels long and flying right unless `left`. */
function bug(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, left = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale((left ? -1 : 1) * size / 26, size / 26);
  ctx.fillStyle = 'rgba(186,230,253,0.95)';
  for (const [wx, turn] of [[-3, -0.4], [3, 0.4]]) { ctx.beginPath(); ctx.ellipse(wx, -10, 4.5, 7, turn, 0, 7); ctx.fill(); }
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(0, 0, 12, 9, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#1c1917';
  ctx.fillRect(-7, -7, 3, 14); ctx.fillRect(-1.5, -8.6, 3, 17.2);
  ctx.beginPath(); ctx.moveTo(-11, -2.5); ctx.lineTo(-17, 0); ctx.lineTo(-11, 2.5); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(7, -2, 3.2, 0, 7); ctx.fill();
  ctx.fillStyle = '#111111';
  ctx.beginPath(); ctx.arc(8, -2, 1.6, 0, 7); ctx.fill();
  ctx.restore();
}

function comb(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) ctx.lineTo(x + r * Math.sin(i * Math.PI / 3), y + r * Math.cos(i * Math.PI / 3));
  ctx.closePath();
}

const drawSign = (ctx: CanvasRenderingContext2D) => {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = '#f0f9ff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 3;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath(); ctx.moveTo(30 + i * 16, H - 26 - i * 13); ctx.lineTo(300 - i * 14, H - 60 - i * 5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(W - 30 - i * 16, H - 26 - i * 13); ctx.lineTo(W - 300 + i * 14, H - 60 - i * 5); ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [shift, color] of [[10, '#7c2d12'], [5, '#0ea5e9'], [0, '#facc15']] as const) {
    ctx.fillStyle = color;
    fitText(ctx, 'HONEY CHASE', W / 2 + shift, H * 0.38 + shift, 150, W - 90);
  }
  bug(ctx, W / 2 + 80, H * 0.8, 105, '#facc15');
  bug(ctx, W / 2 - 80, H * 0.8, 105, '#38bdf8');
};

const drawFront = (ctx: CanvasRenderingContext2D) => {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1c1917';
  fitText(ctx, 'SWARM ARCADE', W / 2, 44, 54, W - 120);
  ctx.lineWidth = 6;
  for (let row = 0; row < 3; row++) for (let i = 0; i < 9; i++) {
    comb(ctx, 20 + i * 62 + (row % 2) * 31, H - 24 - row * 54, 34);
    ctx.fillStyle = (i + row) % 3 ? '#ca8a04' : '#92400e';
    ctx.fill();
    ctx.strokeStyle = '#1c1917';
    ctx.stroke();
  }
  bug(ctx, W * 0.36, H - 95, 150, '#38bdf8');
  bug(ctx, W * 0.68, H - 85, 170, '#facc15');
};

const drawDeck = (ctx: CanvasRenderingContext2D) => {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = '#0c0a09';
  ctx.fillRect(0, 0, W, H);
  ctx.setLineDash([3, 9]);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#facc15';
  ctx.strokeRect(20, 22, 150, H - 44);
  ctx.strokeRect(W - 170, 22, 150, H - 44);
  ctx.setLineDash([]);
  ctx.strokeStyle = '#38bdf8';
  ctx.strokeRect(W / 2 - 62, 22, 124, H - 44);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ef4444';
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(W / 2 + s * 54, H / 2); ctx.lineTo(W / 2 + s * 38, H / 2 - 13); ctx.lineTo(W / 2 + s * 38, H / 2 + 13); ctx.fill(); }
  ctx.fillStyle = '#ffffff';
  fitText(ctx, 'FLY', W / 2, H - 40, 22, 100);
  fitText(ctx, 'START', 95, H - 40, 22, 100);
};

/** The maze itself, which never changes. */
function drawMaze(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * CELL;
  canvas.height = ROWS * CELL + TOP;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = '#120a03';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  MAZE.forEach((row, y) => [...row].forEach((c, x) => {
    if (c !== '#') return;
    comb(ctx, (x + 0.5) * CELL, (y + 0.5) * CELL + TOP, CELL * 0.56);
    ctx.fillStyle = '#b45309';
    ctx.fill();
    comb(ctx, (x + 0.5) * CELL, (y + 0.5) * CELL + TOP, CELL * 0.33);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
  }));
  return canvas;
}

/** The game playing by itself: a bee goes round the maze with the wasps after it. */
function drawDemo(ctx: CanvasRenderingContext2D, maze: HTMLCanvasElement, step: number) {
  ctx.drawImage(maze, 0, 0);
  const at = step % LAP.length;
  const eaten = new Set(LAP.slice(0, at + 1).map(([x, y]) => `${x},${y}`));
  MAZE.forEach((row, y) => [...row].forEach((c, x) => {
    if ((c !== '.' && c !== 'o') || eaten.has(`${x},${y}`)) return;
    ctx.fillStyle = c === 'o' ? '#f9a8d4' : '#fef3c7';
    ctx.beginPath(); ctx.arc((x + 0.5) * CELL, (y + 0.5) * CELL + TOP, c === 'o' ? 5 : 2, 0, 7); ctx.fill();
  }));
  const fly = (index: number, color: string) => {
    const [x, y] = LAP[(index + LAP.length) % LAP.length];
    const [next] = LAP[(index + 1 + LAP.length) % LAP.length];
    bug(ctx, (x + 0.5) * CELL, (y + 0.5) * CELL + TOP, 21, color, next < x);
  };
  WASPS.forEach((color, i) => fly(at - 5 - i * 3, color));
  fly(at, '#facc15');
  ctx.fillStyle = '#fde68a';
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(`SCORE ${eaten.size * 10}`, 6, TOP / 2);
  ctx.textAlign = 'right';
  if (step % 10 < 6) ctx.fillText('HOLD TO PLAY', COLS * CELL - 6, TOP / 2);
}

function Screen() {
  const maze = useMemo(drawMaze, []);
  const texture = useCanvasTexture(maze.width, maze.height, useMemo(() => (ctx) => drawDemo(ctx, maze, 0), [maze]));
  const time = useRef({ step: 0, wait: 0 });
  useFrame((_, dt) => {
    const now = time.current;
    now.wait += dt;
    if (now.wait < FRAME_S) return;
    now.wait = 0;
    now.step += 1;
    const ctx = (texture.image as HTMLCanvasElement).getContext('2d');
    if (!ctx) return;
    drawDemo(ctx, maze, now.step);
    texture.needsUpdate = true;
  });
  const height = SCREEN.length - 0.05;
  return (
    <mesh position={[0, SCREEN.y, SCREEN.z + 0.006]} rotation={[SCREEN.tilt, 0, 0]}>
      <planeGeometry args={[height * maze.width / maze.height, height]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

/** Left to right on the deck, and how far down it. */
const BUTTONS: Array<[number, number, string]> = [
  [-0.35, 0.03, '#f8fafc'], [-0.23, 0.03, '#facc15'], [0.22, 0, '#ef4444'], [0.3, 0, '#f8fafc'], [0.38, 0, '#f8fafc'],
];

export function BeeCabinet({ spot }: { spot: ArcadeSpot }) {
  const [panel, body] = useMemo(() => [extrude(PANEL, SIDE), extrude(BODY, INNER)], []);
  useEffect(() => () => { panel.dispose(); body.dispose(); }, [panel, body]);
  const sign = useCanvasTexture(1024, 370, drawSign);
  const front = useCanvasTexture(512, 460, drawFront);
  const deck = useCanvasTexture(512, 200, drawDeck);
  return (
    <group position={[-spot.r, LOUNGE_FLOOR, spot.f]} rotation={[0, spot.yaw, 0]}>
      {[-1, 1].map((s) => (
        <mesh key={s} geometry={panel} position={[s * (CABINET.width - SIDE) / 2, 0, 0]}>
          {/* The faces are yellow, the edge all round red. */}
          <meshStandardMaterial attach="material-0" color="#eab308" emissive="#eab308" emissiveIntensity={0.35} roughness={0.6} />
          <meshStandardMaterial attach="material-1" color="#b91c1c" emissive="#b91c1c" emissiveIntensity={0.6} roughness={0.4} />
        </mesh>
      ))}
      <mesh geometry={body}>
        <meshStandardMaterial color="#0c0a09" emissive="#0c0a09" emissiveIntensity={0.5} roughness={0.35} />
      </mesh>
      <mesh position={[0, 1.875, 0.304]}>
        <planeGeometry args={[INNER, 0.31]} />
        <meshBasicMaterial map={sign} toneMapped={false} />
      </mesh>
      <Screen />
      <mesh position={[0, 0.41, 0.304]}>
        <planeGeometry args={[INNER, 0.77]} />
        <meshStandardMaterial map={front} emissiveMap={front} emissive="#ffffff" emissiveIntensity={0.55} roughness={0.7} />
      </mesh>
      <mesh position={[0, APRON.y, APRON.z + 0.004]} rotation={[APRON.tilt, 0, 0]}>
        <planeGeometry args={[INNER, APRON.length]} />
        <meshBasicMaterial color="#0c0a09" />
      </mesh>
      {/* Coin door: two slots that glow, and a lock */}
      <mesh position={[0, 0.5, 0.31]}>
        <boxGeometry args={[0.32, 0.28, 0.02]} />
        <meshStandardMaterial color="#1c1917" emissive="#1c1917" emissiveIntensity={0.5} roughness={0.5} />
      </mesh>
      {[-0.07, 0.07].map((x) => (
        <mesh key={x} position={[x, 0.56, 0.322]}>
          <boxGeometry args={[0.06, 0.07, 0.006]} />
          <meshBasicMaterial color="#dc2626" />
        </mesh>
      ))}
      <mesh position={[0.1, 0.44, 0.325]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.018, 0.018, 0.012, 16]} />
        <meshStandardMaterial color="#d4d4d8" emissive="#d4d4d8" emissiveIntensity={0.4} />
      </mesh>
      {/* The controls, on the slope in front of the screen */}
      <group position={[0, DECK.y, DECK.z]} rotation={[DECK.tilt, 0, 0]}>
        <mesh position={[0, 0, 0.004]}>
          <planeGeometry args={[INNER, DECK.length]} />
          <meshBasicMaterial map={deck} />
        </mesh>
        {BUTTONS.map(([x, y, color]) => (
          <mesh key={x} position={[x, y, 0.014]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.026, 0.03, 0.028, 18]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.45} />
          </mesh>
        ))}
        <mesh position={[0, 0, 0.04]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.009, 0.009, 0.08, 10]} />
          <meshStandardMaterial color="#a1a1aa" emissive="#a1a1aa" emissiveIntensity={0.3} />
        </mesh>
        <mesh position={[0, 0, 0.1]}>
          <sphereGeometry args={[0.038, 18, 14]} />
          <meshStandardMaterial color="#dc2626" emissive="#dc2626" emissiveIntensity={0.45} roughness={0.25} />
        </mesh>
      </group>
    </group>
  );
}
