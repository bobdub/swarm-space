import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { Still, StillYard } from '@/components/brain/Still';
import { Lamp } from '@/components/brain/Lamp';
import { useBarLightsOn } from '@/lib/brain/barLightsStore';
import { usePubScreen } from '@/lib/pub/pubScreenStore';
import { DOORWAY } from '@/lib/pub/pubArcade';
import {
  LOUNGE,
  LOUNGE_FLOOR,
  LOUNGE_WALL_H,
  SCREEN_F,
  SEAT_H,
  SOFA_W,
  SOFAS,
  STAIRS,
  stairSteps,
} from '@/lib/pub/pubLounge';

/**
 * PubLounge — the viewing lounge above the pub and its stairs, drawn from the
 * shape in `lib/pub/pubLounge.ts`. Its group sits on the ground in the middle
 * of the bar with +z forward; the block frame's +x is the site's left, so a
 * site position r is drawn at x = −r.
 */

const WALL = '#8a4f3b';
const FLOOR = '#5b3a24';
const TRIM = '#2a1a10';
const OAK = '#6b4527';
const LEATHER = '#7a2f22';
const LAMP = '#ffcf94';
const T = 0.5;

function Box({ r, f, y, size, color, rough = 0.85, side }: {
  r: number; f: number; y: number; size: [number, number, number]; color: string; rough?: number; side?: THREE.Side;
}) {
  return (
    <mesh position={[-r, y, f]} castShadow receiveShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} roughness={rough} side={side} />
    </mesh>
  );
}

/** All 22 treads in one draw call, solid down to the floor. */
function Stairs() {
  const geometry = useMemo(() => {
    const width = STAIRS.north - STAIRS.south;
    const shape = new THREE.Shape();
    shape.moveTo(STAIRS.west, 0);
    for (const s of stairSteps()) {
      shape.lineTo(s.r, s.top);
      shape.lineTo(s.r + s.tread, s.top);
    }
    shape.lineTo(STAIRS.east, 0);
    const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
    // Shape x is the site's r and depth runs south to north; turning it half
    // round about y gives x = −r with depth southward, so start at the north.
    g.rotateY(Math.PI);
    g.translate(0, 0, STAIRS.north);
    return g;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} castShadow receiveShadow>
      <meshStandardMaterial color={OAK} roughness={0.75} />
    </mesh>
  );
}

/** Handrails: up the open side of the stairs and round the stairwell. */
function Rails() {
  const length = STAIRS.east - STAIRS.west;
  const slope = Math.atan2(LOUNGE_FLOOR, length);
  const mid = (STAIRS.west + STAIRS.east) / 2;
  const posts = Array.from({ length: 8 }, (_, i) => STAIRS.west + 0.7 + i * ((length - 0.9) / 7));
  const RAIL_H = 0.95;
  return (
    <group>
      <mesh position={[-mid, LOUNGE_FLOOR / 2 + RAIL_H, STAIRS.north]} rotation={[0, 0, -slope]} castShadow>
        <boxGeometry args={[Math.hypot(length, LOUNGE_FLOOR) - 0.8, 0.08, 0.08]} />
        <meshStandardMaterial color={TRIM} roughness={0.5} />
      </mesh>
      {posts.map((r) => {
        const step = ((r - STAIRS.west) / length) * LOUNGE_FLOOR;
        return (
          <group key={r}>
            <Box r={r} f={STAIRS.north} y={step + RAIL_H / 2} size={[0.05, RAIL_H, 0.05]} color={TRIM} />
            <Box r={r} f={STAIRS.north + 0.05} y={LOUNGE_FLOOR + RAIL_H / 2} size={[0.05, RAIL_H, 0.05]} color={TRIM} />
          </group>
        );
      })}
      <Box r={mid} f={STAIRS.north + 0.05} y={LOUNGE_FLOOR + RAIL_H} size={[length, 0.08, 0.08]} color={TRIM} rough={0.5} />
      <Box r={STAIRS.west - 0.05} f={(STAIRS.south + STAIRS.north) / 2} y={LOUNGE_FLOOR + RAIL_H} size={[0.08, 0.08, STAIRS.north - STAIRS.south + 0.1]} color={TRIM} rough={0.5} />
      {[0.1, 0.9].map((k) => (
        <Box key={k} r={STAIRS.west - 0.05} f={STAIRS.south + k * (STAIRS.north - STAIRS.south)} y={LOUNGE_FLOOR + RAIL_H / 2} size={[0.05, RAIL_H, 0.05]} color={TRIM} />
      ))}
    </group>
  );
}

/** Faces west-to-east: you sit looking at the screen on the east wall. */
function Sofa({ r, f }: { r: number; f: number }) {
  return (
    <group position={[-r, LOUNGE_FLOOR, f]}>
      <Box r={0} f={0} y={SEAT_H / 2 + 0.03} size={[0.95, SEAT_H - 0.06, SOFA_W]} color={LEATHER} rough={0.55} />
      <Box r={-0.42} f={0} y={0.58} size={[0.24, 0.72, SOFA_W]} color={LEATHER} rough={0.55} />
      {[-1, 1].map((s) => (
        <Box key={s} r={0} f={s * (SOFA_W / 2 - 0.1)} y={0.38} size={[0.98, 0.64, 0.22]} color={LEATHER} rough={0.55} />
      ))}
    </group>
  );
}

/** A plaque on the side of the stairs, so the lounge is easy to find. */
function LoungeSign({ on }: { on: boolean }) {
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 256;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { canvas: c, texture: t };
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(() => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#1d120b';
    ctx.fillRect(0, 0, 768, 256);
    ctx.strokeStyle = '#c9a24a';
    ctx.lineWidth = 10;
    ctx.strokeRect(12, 12, 744, 232);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f4c46a';
    ctx.font = 'bold 76px Georgia, serif';
    ctx.fillText('Lounge & arcade ↑', 384, 100, 680);
    ctx.fillStyle = on ? '#a8c98a' : '#e8dcc0';
    ctx.font = 'italic 42px Georgia, serif';
    ctx.fillText(on ? 'Something is showing now' : 'Films and games, up the stairs', 384, 182, 680);
    texture.needsUpdate = true;
  }, [canvas, texture, on]);
  return (
    <mesh position={[-8.2, 1.7, STAIRS.north + 0.02]}>
      <planeGeometry args={[2.1, 0.7]} />
      <meshStandardMaterial map={texture} emissiveMap={texture} emissive="#ffffff" emissiveIntensity={0.35} roughness={0.7} />
    </mesh>
  );
}

export function PubLounge() {
  const lightsOn = useBarLightsOn();
  const showing = !!usePubScreen()?.videoId;
  const midR = (LOUNGE.west + LOUNGE.east) / 2;
  const width = LOUNGE.east - LOUNGE.west;
  const depth = LOUNGE.north - LOUNGE.south;
  const wallY = LOUNGE_FLOOR + LOUNGE_WALL_H / 2;
  const D = THREE.DoubleSide;
  return (
    <group>
      <LoungeSign on={showing} />
      <Still of={lightsOn}>
      <Stairs />
      <Rails />

      {/* The wall to the arcade, open at its doorway */}
      <Box r={0} f={(DOORWAY.north + LOUNGE.north) / 2} y={wallY} size={[T, LOUNGE_WALL_H, LOUNGE.north - DOORWAY.north]} color={WALL} side={D} />
      <Box r={0} f={(LOUNGE.south + DOORWAY.south) / 2} y={wallY} size={[T, LOUNGE_WALL_H, DOORWAY.south - LOUNGE.south]} color={WALL} side={D} />
      <Box r={0} f={(DOORWAY.south + DOORWAY.north) / 2} y={LOUNGE_FLOOR + (DOORWAY.height + LOUNGE_WALL_H) / 2} size={[T, LOUNGE_WALL_H - DOORWAY.height, DOORWAY.north - DOORWAY.south]} color={WALL} side={D} />
      <Box r={LOUNGE.east + T / 2} f={0} y={wallY} size={[T, LOUNGE_WALL_H, depth]} color={WALL} side={D} />
      <Box r={midR} f={LOUNGE.south - T / 2} y={wallY} size={[width + T * 2, LOUNGE_WALL_H, T]} color={WALL} side={D} />
      <Box r={midR} f={LOUNGE.north + T / 2} y={wallY} size={[width + T * 2, LOUNGE_WALL_H, T]} color={WALL} side={D} />
      <Box r={midR} f={0} y={LOUNGE_FLOOR + LOUNGE_WALL_H + 0.15} size={[width + T * 2, 0.3, depth + T * 2]} color={TRIM} side={D} />

      {/* Floorboards, laid round the stairwell */}
      {([
        [LOUNGE.west, LOUNGE.east, STAIRS.north, LOUNGE.north],
        [LOUNGE.west, STAIRS.west, LOUNGE.south, STAIRS.north],
        [STAIRS.east, LOUNGE.east, LOUNGE.south, STAIRS.north],
      ] as const).map(([w, e, s, n]) => (
        <mesh key={`${w}:${s}`} position={[-(w + e) / 2, LOUNGE_FLOOR + 0.006, (s + n) / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[e - w, n - s]} />
          <meshStandardMaterial color={FLOOR} roughness={0.8} />
        </mesh>
      ))}

      {/* Rug under the sofas */}
      <mesh position={[-5.4, LOUNGE_FLOOR + 0.014, SCREEN_F]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[7.4, 7]} />
        <meshStandardMaterial color="#1f4a35" roughness={1} />
      </mesh>
      {SOFAS.map((s) => <Sofa key={`${s.r}:${s.f}`} r={s.r} f={s.f} />)}

      {/* One warm lamp over the seats. */}
      <mesh position={[-4.6, LOUNGE_FLOOR + LOUNGE_WALL_H - 0.05, SCREEN_F]}>
        <cylinderGeometry args={[0.35, 0.35, 0.08, 18]} />
        <meshStandardMaterial color={lightsOn ? LAMP : TRIM} emissive={lightsOn ? LAMP : '#000'} emissiveIntensity={lightsOn ? 1.2 : 0} />
      </mesh>
      {lightsOn && (
        <Lamp position={[-4.6, LOUNGE_FLOOR + LOUNGE_WALL_H - 0.35, SCREEN_F]} color={LAMP} intensity={16} distance={18} decay={1.4} />
      )}
      </Still>
    </group>
  );
}
