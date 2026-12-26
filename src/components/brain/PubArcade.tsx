import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useArcadeGames } from '@/lib/arcade/arcadeGames';
import { priceLine, type ArcadeGame } from '@/lib/arcade/gameListing';
import type { HouseGame } from '@/lib/arcade/house';
import { ARCADE, ARCADE_CABINETS, ARCADE_DESK, CABINET, DESK, DOORWAY, houseInSlot, memberInSlot, useUpstairs, type ArcadeSpot } from '@/lib/pub/pubArcade';
import { LOUNGE_FLOOR, LOUNGE_WALL_H } from '@/lib/pub/pubLounge';

/**
 * PubArcade — the games arcade above the pub, drawn from the shape in
 * `lib/pub/pubArcade.ts`, in the same frame as `PubLounge`: +z forward and a
 * site position r at x = −r.
 *
 * It glows by itself instead of having lamps, because every point light costs
 * the whole scene. What stands in it is drawn only while you are upstairs: the
 * room has no windows, so nobody else can see it.
 */

const T = 0.5;
const WALL = '#1a1038';
const NEON = ['#22d3ee', '#f472b6', '#facc15', '#4ade80'];

/** The side of a cabinet, looked at from its right: z is forward, y up. */
const PROFILE: Array<[number, number]> = [
  [-0.45, 0], [0.33, 0], [0.33, 0.85], [0.45, 0.95], [0.45, 1.02], [0.12, 1.12], [0.0, 1.72], [0.3, 1.78], [0.3, 2.05], [-0.45, 2.05],
];
/** The glass between the controls and the title: its middle, tilt and height. */
const SCREEN = { y: 1.42, z: 0.075, tilt: -Math.atan2(0.12, 0.6), h: 0.56, w: 0.74 };

function useCanvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { canvas: c, texture: t };
  }, [width, height]);
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(() => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    draw(ctx);
    texture.needsUpdate = true;
  }, [canvas, texture, draw]);
  return texture;
}

/** The picture a cabinet shows, once the browser has read it. */
function useCover(cover: string | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    setImage(null);
    if (!cover) return;
    let live = true;
    const next = new Image();
    next.onload = () => { if (live) setImage(next); };
    next.src = cover;
    return () => { live = false; };
  }, [cover]);
  return image;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, max: number) {
  let px = size;
  do { ctx.font = `800 ${px}px system-ui, sans-serif`; px -= 2; } while (ctx.measureText(text).width > max && px > 18);
  ctx.fillText(text, x, y, max);
}

function Cabinet({ spot, house, game, color, body }: { spot: ArcadeSpot; house?: HouseGame; game?: ArcadeGame; color: string; body: THREE.BufferGeometry }) {
  const title = house?.title ?? game?.title;
  const line = house ? 'On the house' : game ? priceLine(game) : 'Add it at the desk';
  const image = useCover((house ?? game)?.cover);
  const screen = useCanvasTexture(512, 388, useMemo(() => (ctx) => {
    const { width: W, height: H } = ctx.canvas;
    const glow = ctx.createLinearGradient(0, 0, W, H);
    glow.addColorStop(0, '#1b0f45');
    glow.addColorStop(1, title ? '#5b1f6b' : '#0f172a');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (image) {
      const k = Math.max(W / image.width, H / image.height);
      ctx.drawImage(image, (W - image.width * k) / 2, (H - image.height * k) / 2, image.width * k, image.height * k);
    } else {
      ctx.fillStyle = color;
      fitText(ctx, title ?? 'Your game here', W / 2, H * 0.44, 64, W - 60);
    }
    ctx.fillStyle = 'rgba(8,4,24,0.82)';
    ctx.fillRect(0, H - 66, W, 66);
    ctx.fillStyle = '#ffffff';
    fitText(ctx, line, W / 2, H - 32, 34, W - 40);
  }, [title, line, image, color]));
  const marquee = useCanvasTexture(512, 128, useMemo(() => (ctx) => {
    ctx.fillStyle = title ? color : '#2a2150';
    ctx.fillRect(0, 0, 512, 128);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = title ? '#12082b' : '#8f86b8';
    fitText(ctx, title ?? 'Free cabinet', 256, 66, 62, 480);
  }, [title, color]));
  return (
    <group position={[-spot.r, LOUNGE_FLOOR, spot.f]} rotation={[0, spot.yaw, 0]}>
      <mesh geometry={body}>
        <meshStandardMaterial color="#2b1d57" emissive="#2b1d57" emissiveIntensity={0.45} roughness={0.6} />
      </mesh>
      <mesh position={[0, SCREEN.y, SCREEN.z]} rotation={[SCREEN.tilt, 0, 0]}>
        <planeGeometry args={[SCREEN.w, SCREEN.h]} />
        <meshBasicMaterial map={screen} toneMapped={false} />
      </mesh>
      <mesh position={[0, 1.915, 0.306]}>
        <planeGeometry args={[CABINET.width - 0.05, 0.225]} />
        <meshBasicMaterial map={marquee} toneMapped={false} />
      </mesh>
      {/* A stick and two buttons on the sloping panel */}
      <mesh position={[-0.2, 1.12, 0.28]}>
        <sphereGeometry args={[0.045, 12, 10]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <mesh position={[0.18, 1.075, 0.29]} rotation={[Math.PI / 2 - 1.27, 0, 0]}>
        <boxGeometry args={[0.24, 0.03, 0.07]} />
        <meshBasicMaterial color={color} />
      </mesh>
      {/* Neon down both front edges */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (CABINET.width / 2 - 0.02), 0.43, 0.335]}>
          <boxGeometry args={[0.03, 0.8, 0.02]} />
          <meshBasicMaterial color={color} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Desk() {
  const sign = useCanvasTexture(1024, 256, useMemo(() => (ctx) => {
    ctx.fillStyle = '#12082b';
    ctx.fillRect(0, 0, 1024, 256);
    ctx.strokeStyle = NEON[1];
    ctx.lineWidth = 10;
    ctx.strokeRect(12, 12, 1000, 232);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    fitText(ctx, 'Put your game in the arcade', 512, 104, 68, 940);
    ctx.fillStyle = NEON[2];
    fitText(ctx, 'Give it away, or sell it for SWARM or $', 512, 180, 42, 940);
  }, []));
  return (
    <group position={[-ARCADE_DESK.r, LOUNGE_FLOOR, ARCADE_DESK.f]} rotation={[0, ARCADE_DESK.yaw, 0]}>
      <mesh position={[0, DESK.height / 2, 0]}>
        <boxGeometry args={[DESK.width, DESK.height, DESK.depth]} />
        <meshStandardMaterial color="#3b2473" emissive="#3b2473" emissiveIntensity={0.4} roughness={0.5} />
      </mesh>
      <mesh position={[0, DESK.height, DESK.depth / 2]}>
        <boxGeometry args={[DESK.width + 0.06, 0.05, 0.05]} />
        <meshBasicMaterial color={NEON[1]} toneMapped={false} />
      </mesh>
      <mesh position={[0, 2.1, -DESK.depth / 2 - 0.05]}>
        <planeGeometry args={[3.4, 0.85]} />
        <meshBasicMaterial map={sign} toneMapped={false} />
      </mesh>
    </group>
  );
}

function Furnishings() {
  const games = useArcadeGames();
  const body = useMemo(() => {
    const shape = new THREE.Shape(PROFILE.map(([z, y]) => new THREE.Vector2(z, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: CABINET.width, bevelEnabled: false });
    // Shape x is the cabinet's z and depth its width.
    g.rotateY(-Math.PI / 2);
    g.translate(CABINET.width / 2, 0, 0);
    return g;
  }, []);
  useEffect(() => () => body.dispose(), [body]);
  return (
    <>
      {ARCADE_CABINETS.map((spot, i) => (
        <Cabinet key={i} spot={spot} house={houseInSlot(i)} game={memberInSlot(games, i)} color={NEON[i % NEON.length]} body={body} />
      ))}
      <Desk />
    </>
  );
}

function DoorSign() {
  const sign = useCanvasTexture(512, 160, useMemo(() => (ctx) => {
    ctx.fillStyle = '#12082b';
    ctx.fillRect(0, 0, 512, 160);
    ctx.strokeStyle = NEON[0];
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 492, 140);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = NEON[1];
    fitText(ctx, 'ARCADE', 256, 84, 104, 460);
  }, []));
  // On the lounge's side of the wall, facing east.
  return (
    <mesh position={[-(T / 2 + 0.02), LOUNGE_FLOOR + (DOORWAY.height + LOUNGE_WALL_H) / 2, (DOORWAY.south + DOORWAY.north) / 2]} rotation={[0, -Math.PI / 2, 0]}>
      <planeGeometry args={[2.1, 0.66]} />
      <meshBasicMaterial map={sign} toneMapped={false} />
    </mesh>
  );
}

export function PubArcade() {
  const upstairs = useUpstairs();
  const midR = (ARCADE.west + ARCADE.east) / 2;
  const width = ARCADE.east - ARCADE.west;
  const depth = ARCADE.north - ARCADE.south;
  const wallY = LOUNGE_FLOOR + LOUNGE_WALL_H / 2;
  const walls: Array<{ at: [number, number, number]; size: [number, number, number] }> = [
    { at: [-(ARCADE.west - T / 2), wallY, 0], size: [T, LOUNGE_WALL_H, depth] },
    { at: [-midR, wallY, ARCADE.south - T / 2], size: [width + T, LOUNGE_WALL_H, T] },
    { at: [-midR, wallY, ARCADE.north + T / 2], size: [width + T, LOUNGE_WALL_H, T] },
  ];
  return (
    <group>
      {/* Outside the same brick as the lounge; inside a lining that glows a little. */}
      {walls.map(({ at, size }) => (
        <mesh key={at.join()} position={at} castShadow receiveShadow>
          <boxGeometry args={size} />
          <meshStandardMaterial color="#8a4f3b" roughness={0.85} side={THREE.DoubleSide} />
        </mesh>
      ))}
      <mesh position={[-midR + T / 2, LOUNGE_FLOOR + LOUNGE_WALL_H + 0.15, 0]} castShadow receiveShadow>
        <boxGeometry args={[width + T, 0.3, depth + T * 2]} />
        <meshStandardMaterial color="#2a1a10" roughness={0.85} side={THREE.DoubleSide} />
      </mesh>
      {upstairs && (
        <group>
          <Lining />
          <DoorSign />
          <Furnishings />
        </group>
      )}
    </group>
  );
}

/** Dark walls, a starry carpet and a strip of neon round the ceiling. */
function Lining() {
  const midX = -(ARCADE.west + ARCADE.east) / 2;
  const width = ARCADE.east - ARCADE.west;
  const depth = ARCADE.north - ARCADE.south;
  const carpet = useCanvasTexture(512, 512, useMemo(() => (ctx) => {
    ctx.fillStyle = '#150b30';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 90; i++) {
      // Always the same scatter, so everybody walks on the same carpet.
      const [x, y] = [(i * 197) % 512, (i * 331 + (i % 7) * 40) % 512];
      ctx.strokeStyle = NEON[i % NEON.length];
      ctx.fillStyle = NEON[i % NEON.length];
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 4;
      if (i % 3 === 0) { ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke(); }
      else if (i % 3 === 1) { ctx.beginPath(); ctx.moveTo(x - 12, y + 8); ctx.lineTo(x, y - 8); ctx.lineTo(x + 12, y + 8); ctx.stroke(); }
      else ctx.fillRect(x - 3, y - 3, 6, 6);
    }
    ctx.globalAlpha = 1;
  }, []));
  useEffect(() => {
    carpet.wrapS = carpet.wrapT = THREE.RepeatWrapping;
    carpet.repeat.set(3, 5);
    carpet.needsUpdate = true;
  }, [carpet]);
  /** Just inside the brick, each turned to face the room. */
  const lining: Array<{ at: [number, number, number]; yaw: number; w: number; h: number }> = [
    { at: [-ARCADE.west - 0.01, LOUNGE_FLOOR + LOUNGE_WALL_H / 2, 0], yaw: -Math.PI / 2, w: depth, h: LOUNGE_WALL_H },
    { at: [midX, LOUNGE_FLOOR + LOUNGE_WALL_H / 2, ARCADE.north - 0.01], yaw: Math.PI, w: width, h: LOUNGE_WALL_H },
    { at: [midX, LOUNGE_FLOOR + LOUNGE_WALL_H / 2, ARCADE.south + 0.01], yaw: 0, w: width, h: LOUNGE_WALL_H },
    // The lounge's wall, either side of the doorway and over it.
    { at: [-ARCADE.east + 0.01, LOUNGE_FLOOR + LOUNGE_WALL_H / 2, (DOORWAY.north + ARCADE.north) / 2], yaw: Math.PI / 2, w: ARCADE.north - DOORWAY.north, h: LOUNGE_WALL_H },
    { at: [-ARCADE.east + 0.01, LOUNGE_FLOOR + LOUNGE_WALL_H / 2, (ARCADE.south + DOORWAY.south) / 2], yaw: Math.PI / 2, w: DOORWAY.south - ARCADE.south, h: LOUNGE_WALL_H },
    { at: [-ARCADE.east + 0.01, LOUNGE_FLOOR + (DOORWAY.height + LOUNGE_WALL_H) / 2, (DOORWAY.south + DOORWAY.north) / 2], yaw: Math.PI / 2, w: DOORWAY.north - DOORWAY.south, h: LOUNGE_WALL_H - DOORWAY.height },
  ];
  const strips: Array<{ at: [number, number, number]; size: [number, number, number] }> = [
    { at: [-ARCADE.west - 0.05, LOUNGE_FLOOR + 3.3, 0], size: [0.05, 0.06, depth - 0.2] },
    { at: [-ARCADE.east + 0.05, LOUNGE_FLOOR + 3.3, 0], size: [0.05, 0.06, depth - 0.2] },
    { at: [midX, LOUNGE_FLOOR + 3.3, ARCADE.north - 0.05], size: [width - 0.2, 0.06, 0.05] },
    { at: [midX, LOUNGE_FLOOR + 3.3, ARCADE.south + 0.05], size: [width - 0.2, 0.06, 0.05] },
  ];
  return (
    <>
      <mesh position={[midX, LOUNGE_FLOOR + 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[width + T, depth]} />
        <meshStandardMaterial map={carpet} emissiveMap={carpet} emissive="#ffffff" emissiveIntensity={0.5} roughness={1} />
      </mesh>
      <mesh position={[midX, LOUNGE_FLOOR + LOUNGE_WALL_H - 0.01, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[width, depth]} />
        <meshBasicMaterial color="#0c0720" />
      </mesh>
      {lining.map(({ at, yaw, w, h }) => (
        <mesh key={`${at.join()}:${w}`} position={at} rotation={[0, yaw, 0]}>
          <planeGeometry args={[w, h]} />
          <meshStandardMaterial color={WALL} emissive={WALL} emissiveIntensity={0.9} roughness={0.9} />
        </mesh>
      ))}
      {strips.map(({ at, size }, i) => (
        <mesh key={at.join()} position={at}>
          <boxGeometry args={size} />
          <meshBasicMaterial color={NEON[i % 2]} toneMapped={false} />
        </mesh>
      ))}
    </>
  );
}
