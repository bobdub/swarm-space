import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { SNACKS_MENU, type BarDrink } from '@/lib/blockchain/infinity/barTab';
import { useUpstairs } from '@/lib/pub/pubArcade';
import { LOUNGE_FLOOR } from '@/lib/pub/pubLounge';
import { SNACK_STANDS, STAND } from '@/lib/pub/snackStands';
import { fitText, useCanvasTexture } from './canvasTexture';

/**
 * SnackStands — the popcorn, soda and candy stands upstairs, drawn from
 * `lib/pub/snackStands.ts` in the same frame as `PubLounge`: +z forward and a
 * site position r at x = −r. They glow instead of having lamps, and like the
 * arcade's machines are drawn only while you are upstairs.
 */

const RED = '#c62828';
const CREAM = '#fff4dc';
const GOLD = '#f4c46a';
const STEEL = '#c9ced6';
type V3 = [number, number, number];

/** Something that shows its own colour in the dim rooms. */
function Glow({ color, by = 0.35 }: { color: string; by?: number }) {
  return <meshStandardMaterial color={color} emissive={color} emissiveIntensity={by} roughness={0.55} />;
}

/** A heap of small balls in a box `size` wide, always the same heap. */
function Heap({ size, count, radius, colors, at, bright = false }: { size: V3; count: number; radius: number; colors: readonly string[]; at: V3; bright?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const [w, h, d] = size;
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const place = new THREE.Matrix4();
    const color = new THREE.Color();
    // Steps that never line up, so it looks poured.
    const part = (i: number, by: number) => (i * by) % 1;
    for (let i = 0; i < count; i++) {
      const x = part(i, 0.618) - 0.5;
      const z = part(i, 0.7549) - 0.5;
      // Higher in the middle.
      const top = 1 - 1.4 * Math.max(Math.abs(x), Math.abs(z));
      place.makeTranslation(x * w, part(i, 0.5698) * top * h, z * d);
      mesh.setMatrixAt(i, place);
      mesh.setColorAt(i, color.set(colors[i % colors.length]));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [w, h, d, count, colors]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} position={at}>
      <icosahedronGeometry args={[radius, 0]} />
      {/* A white glow lifts popcorn out of the dark, but would wash the colour out of sweets. */}
      {bright ? <meshBasicMaterial /> : <meshStandardMaterial emissive="#ffffff" emissiveIntensity={0.12} roughness={0.8} />}
    </instancedMesh>
  );
}

const POPCORN = ['#fff6d8', '#ffe9a8', '#ffdf80'] as const;
const CANDY = ['#e0342f', '#7c5cff', '#4ade80', '#facc15', '#22d3ee', '#f472b6'] as const;

/** A red cart top with a glass box of popcorn. */
function PopcornMachine({ x }: { x: number }) {
  const y = STAND.height;
  return (
    <group position={[x, y, -0.05]}>
      <mesh position={[0, 0.06, 0]}><boxGeometry args={[0.62, 0.12, 0.5]} /><Glow color={RED} /></mesh>
      <Heap at={[0, 0.14, 0]} size={[0.5, 0.36, 0.4]} count={190} radius={0.032} colors={POPCORN} />
      {/* The kettle, hung from the top */}
      <mesh position={[0, 0.62, 0]}><cylinderGeometry args={[0.1, 0.08, 0.14, 16]} /><meshStandardMaterial color={STEEL} metalness={0.7} roughness={0.3} /></mesh>
      {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => (
        <mesh key={`${sx}${sz}`} position={[sx * 0.29, 0.44, sz * 0.23]}><boxGeometry args={[0.03, 0.66, 0.03]} /><Glow color={GOLD} /></mesh>
      )))}
      <mesh position={[0, 0.44, 0]}>
        <boxGeometry args={[0.57, 0.64, 0.45]} />
        <meshStandardMaterial color="#ffe7b0" emissive="#ffcf7a" emissiveIntensity={0.3} transparent opacity={0.14} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0.82, 0]}><boxGeometry args={[0.66, 0.12, 0.54]} /><Glow color={RED} /></mesh>
    </group>
  );
}

/** Two taps, one for each soda on the menu, and cups under them. */
function SodaFountain({ x }: { x: number }) {
  const sodas = SNACKS_MENU.filter((s) => s.snack?.kind === 'soda');
  return (
    <group position={[x, STAND.height, -0.05]}>
      <mesh position={[0, 0.35, -0.1]}><boxGeometry args={[0.6, 0.7, 0.28]} /><meshStandardMaterial color={STEEL} metalness={0.5} roughness={0.35} /></mesh>
      <mesh position={[0, 0.03, 0.12]}><boxGeometry args={[0.6, 0.06, 0.24]} /><meshStandardMaterial color="#4b5260" roughness={0.5} /></mesh>
      {sodas.map((soda, i) => {
        const at = (i - (sodas.length - 1) / 2) * 0.28;
        return (
          <group key={soda.id} position={[at, 0, 0]}>
            <mesh position={[0, 0.52, 0.045]}><boxGeometry args={[0.22, 0.24, 0.02]} /><Glow color={soda.snack!.color} by={0.6} /></mesh>
            <mesh position={[0, 0.35, 0.09]}><cylinderGeometry args={[0.018, 0.018, 0.1, 8]} /><meshStandardMaterial color="#20242c" /></mesh>
            <group position={[0, 0.17, 0.13]}><SnackProp kind="soda" color={soda.snack!.color} /></group>
          </group>
        );
      })}
    </group>
  );
}

/** Three jars of sweets. */
function CandyJars({ x }: { x: number }) {
  return (
    <group position={[x, STAND.height, 0]}>
      {[-0.27, 0, 0.27].map((dx, i) => (
        <group key={dx} position={[dx, 0, 0]}>
          <Heap at={[0, 0.03, 0]} size={[0.16, 0.24, 0.16]} count={60} radius={0.024} colors={i === 0 ? CANDY.slice(0, 1) : i === 1 ? CANDY : CANDY.slice(1, 3)} bright />
          <mesh position={[0, 0.16, 0]}>
            <cylinderGeometry args={[0.115, 0.115, 0.32, 18]} />
            <meshStandardMaterial color="#e8f4ff" transparent opacity={0.1} depthWrite={false} />
          </mesh>
          <mesh position={[0, 0.34, 0]}><cylinderGeometry args={[0.12, 0.12, 0.05, 18]} /><Glow color={RED} /></mesh>
        </group>
      ))}
    </group>
  );
}

/** What you carry away: also shown beside whoever ordered it (`PubDrinkProps`). */
export function SnackProp({ kind, color }: NonNullable<BarDrink['snack']>) {
  const popped = useMemo(() => [color, CREAM], [color]);
  if (kind === 'popcorn') {
    return (
      <group>
        <mesh rotation={[0, Math.PI / 4, 0]}><cylinderGeometry args={[0.12, 0.085, 0.2, 4]} /><Glow color={RED} /></mesh>
        <mesh position={[0, -0.01, 0]} rotation={[0, Math.PI / 4, 0]}><cylinderGeometry args={[0.114, 0.1, 0.08, 4]} /><Glow color={CREAM} /></mesh>
        <Heap at={[0, 0.1, 0]} size={[0.15, 0.09, 0.15]} count={34} radius={0.026} colors={popped} />
      </group>
    );
  }
  if (kind === 'soda') {
    return (
      <group>
        <mesh><cylinderGeometry args={[0.065, 0.05, 0.19, 16]} /><Glow color={color} by={0.25} /></mesh>
        <mesh position={[0, 0.015, 0]}><cylinderGeometry args={[0.068, 0.061, 0.07, 16]} /><Glow color={CREAM} /></mesh>
        <mesh position={[0, 0.1, 0]}><cylinderGeometry args={[0.072, 0.072, 0.015, 16]} /><Glow color="#ffffff" /></mesh>
        <mesh position={[0.02, 0.16, 0]} rotation={[0, 0, -0.18]}><cylinderGeometry args={[0.008, 0.008, 0.14, 6]} /><Glow color={RED} /></mesh>
      </group>
    );
  }
  return (
    <group rotation={[0, 0, 0.35]}>
      <mesh><sphereGeometry args={[0.07, 16, 12]} /><Glow color={color} /></mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.1, 0, 0]} rotation={[0, 0, s * Math.PI / 2]}><coneGeometry args={[0.05, 0.08, 8]} /><Glow color={CREAM} /></mesh>
      ))}
    </group>
  );
}

function Stand({ spot }: (typeof SNACK_STANDS)[number]) {
  const front = useCanvasTexture(1040, 400, useMemo(() => (ctx) => {
    for (let i = 0; i < 13; i++) {
      ctx.fillStyle = i % 2 ? CREAM : RED;
      ctx.fillRect(i * 80, 0, 80, 400);
    }
  }, []));
  const sign = useCanvasTexture(1040, 416, useMemo(() => (ctx) => {
    ctx.fillStyle = '#5a1212';
    ctx.fillRect(0, 0, 1040, 416);
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 12;
    ctx.strokeRect(14, 14, 1012, 388);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = GOLD;
    fitText(ctx, 'POPCORN · SODA · CANDY', 520, 78, 74, 940);
    SNACKS_MENU.forEach((s, i) => {
      const left = i % 2 ? 550 : 50;
      const y = 178 + Math.floor(i / 2) * 82;
      ctx.textAlign = 'left';
      ctx.fillStyle = CREAM;
      ctx.font = '600 34px system-ui, sans-serif';
      ctx.fillText(s.name, left, y, 350);
      ctx.textAlign = 'right';
      ctx.fillStyle = GOLD;
      ctx.fillText(String(s.price), left + 440, y);
    });
  }, []));
  return (
    <group position={[-spot.r, LOUNGE_FLOOR, spot.f]} rotation={[0, spot.yaw, 0]}>
      <mesh position={[0, STAND.height / 2, 0]}>
        <boxGeometry args={[STAND.width, STAND.height, STAND.depth]} />
        <Glow color={RED} by={0.25} />
      </mesh>
      <mesh position={[0, STAND.height / 2, STAND.depth / 2 + 0.005]}>
        <planeGeometry args={[STAND.width, STAND.height]} />
        <meshStandardMaterial map={front} emissiveMap={front} emissive="#ffffff" emissiveIntensity={0.35} roughness={0.7} />
      </mesh>
      <mesh position={[0, STAND.height, 0]}><boxGeometry args={[STAND.width + 0.06, 0.05, STAND.depth + 0.06]} /><Glow color={GOLD} by={0.2} /></mesh>
      <PopcornMachine x={-0.85} />
      <SodaFountain x={0} />
      <CandyJars x={0.85} />
      <mesh position={[0, 2.62, -STAND.depth / 2 - 0.05]}>
        <planeGeometry args={[2.6, 1.04]} />
        <meshBasicMaterial map={sign} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function SnackStands() {
  if (!useUpstairs()) return null;
  return <>{SNACK_STANDS.map((stand) => <Stand key={stand.room} {...stand} />)}</>;
}
