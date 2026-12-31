/**
 * RavenShip — The Raven drawn in the live world, at full size, in the group
 * that moves with her. Her windows are openings: what you see through them is
 * the village, the sea and the sky themselves, because she stands in them.
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { CabinScene } from '@/lib/raven/boarding';
import type { SoftGlow } from '@/lib/brain/soft/softRenderer';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { getRaven, isRavenAnchored, subscribeRaven } from '@/lib/raven/ship/flight';
import { groundUnderShip, type Berth } from '@/lib/raven/ship/berth';
import { ANCHOR_BUTTON, BRIDGE_CLOCK, BULKHEADS, BULKHEAD_T, CEILING, CREW_SPOTS, DOOR_H, EPISODE_SCREEN, HOME_BUTTON, LOG_SCREEN, RAMP_HALF, SHIP_ROOMS, SHOWER, SIDE_CONSOLE, STERN_Z, TAVERN_DOOR, WALL_PANEL, WALL_T, hullHalfWidthAt } from '@/lib/raven/ship/shipLayout';
import { CalendarBoard } from './CalendarBoard';
import { WorldClockFace } from '@/components/brain/WorldClockFace';
import { EpisodeFilm, type ScreenState } from './EpisodeFilm';
import { bake, type Finish, type Part, type V3 } from './bake';
import { crewParts } from './crewParts';
import { DOOR_SIGN_AT, SHIP_TRAIL, doorLampParts, pawParts } from './tavernDoorParts';
import { Gallery } from './Gallery';
import { GaugeBoard, lamps as lampPower } from './GaugeBoard';
import { LOG_TURN, SHOWER_HEAD, anchorParts, chestParts, flyingParts, landingParts, shipParts } from './shipParts';

/** How much of a surface's own colour shows with no daylight on it: the lamps' share, indoors and out. */
const LAMPLIGHT = { metal: 1, hull: 0.3 } as const;

/**
 * Lit by the ship's own lamps as well as the sky, without point lights,
 * which every other surface in the world would have to pay for.
 */
function lamplit(kind: keyof typeof LAMPLIGHT): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.1, roughness: 0.65, side: THREE.DoubleSide });
  const k = LAMPLIGHT[kind];
  // The same for a browser that can't run it (lib/brain/soft).
  m.userData.softGlow = { colour: [k, 0.86 * k, 0.68 * k], power: lampPower } satisfies SoftGlow;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uLamps = lampPower;
    shader.fragmentShader = `uniform float uLamps;\n${shader.fragmentShader}`;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vColor.rgb * vec3(1.0, 0.86, 0.68) * ${k.toFixed(2)} * uLamps;`,
    );
  };
  m.customProgramCacheKey = () => `raven-${kind}`;
  return m;
}

let materials: Record<Finish | 'glass', THREE.Material> | null = null;
function shipMaterials() {
  materials ??= {
    metal: lamplit('metal'),
    hull: lamplit('hull'),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    glass: new THREE.MeshBasicMaterial({ color: '#ffd9a0', transparent: true, opacity: 0.045, depthWrite: false, side: THREE.DoubleSide }),
  };
  return materials;
}

const FINISHES: readonly Finish[] = ['metal', 'hull', 'glow'];

function useBaked(build: () => Part[], deps: unknown[]) {
  const baked = useMemo(() => {
    const parts = build();
    return FINISHES.map((finish) => ({ finish, geometry: bake(parts.filter((p) => (p.finish ?? 'metal') === finish)) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => () => baked.forEach((b) => b.geometry?.dispose()), [baked]);
  return baked;
}

export function Baked({ build, deps }: { build: () => Part[]; deps: unknown[] }) {
  const baked = useBaked(build, deps);
  const m = shipMaterials();
  return (
    <>
      {baked.map(({ finish, geometry }) => geometry && (
        <mesh key={finish} geometry={geometry} material={m[finish]} castShadow={finish !== 'glow'} receiveShadow={finish !== 'glow'} />
      ))}
    </>
  );
}

const STAR = { green: '#5fe08a', silver: '#d9dde8', gold: '#ffcf4a' } as const;
/** The stars your own goals have earned, on the chart in the starboard bunk room. */
function starChart(scene: CabinScene): Part[] {
  return scene.chart.map((colour, i) => ({
    shape: new THREE.CircleGeometry(0.045 * (scene.chartRanks[i] === 3 ? 1.5 : scene.chartRanks[i] === 1 ? 0.8 : 1), 5),
    colour: STAR[colour],
    at: [2.95 - (i % 5) * 0.27, 2.15 - Math.floor(i / 5) * 0.32 + ((i * 7) % 3) * 0.04, 5.83] as V3,
    turn: [0, Math.PI, 0] as V3,
    finish: 'glow' as const,
  }));
}
/** One lamp on the console for each bridge job done. */
const jobLamps = (lit: number): Part[] => [0, 1, 2].map((i) => ({
  shape: new THREE.SphereGeometry(0.06, 12, 8), colour: i < lit ? '#ffc24a' : '#4a3a20', at: [0.75 + i * 0.3, 1.22, -17.3] as V3, finish: i < lit ? 'glow' : 'metal',
}));

/** `landed` is where she stands on her legs, or null in the air. `showering` runs the water; `screen` is what the DWMW screen is doing. */
export function RavenShip({ landed, scene, motion, showering, screen, onScreen }: {
  landed: Berth | null; scene: CabinScene | null; motion: boolean; showering: boolean; screen: ScreenState; onScreen: (screen: ScreenState) => void;
}) {
  const drawing = useMemo(shipParts, []);
  const { glass } = shipMaterials();
  const chart = scene ? `${scene.chart.join()}|${scene.chartRanks.join()}` : '';
  const chestOpen = scene?.chestOpen ?? false;
  const lamps = scene?.bridgeLamps ?? 0;
  const trail = scene?.pawTrail ?? false;
  const anchored = useSyncExternalStore(subscribeRaven, isRavenAnchored);
  return (
    <group name="the-raven">
      <Baked build={() => drawing.parts} deps={[drawing]} />
      <Baked build={() => (landed ? landingParts((x, z) => groundUnderShip(landed.pose, x, z, landed.world), landed.rampLength) : flyingParts())} deps={[landed]} />
      <Baked build={() => anchorParts(anchored, landed && ((x, z) => groundUnderShip(landed.pose, x, z, landed.world)))} deps={[anchored, landed]} />
      {showering && <Water motion={motion} />}
      <Baked build={() => chestParts(chestOpen)} deps={[chestOpen]} />
      <Baked build={() => [...(scene ? starChart(scene) : []), ...jobLamps(lamps)]} deps={[chart, lamps]} />
      {trail && <Baked build={() => pawParts(SHIP_TRAIL, 0.022)} deps={[]} />}
      <group position={[TAVERN_DOOR.x, 0, TAVERN_DOOR.z]} rotation-y={TAVERN_DOOR.turn} name="tavern-door">
        <Baked build={() => doorLampParts(trail)} deps={[trail]} />
        <Sign text="TAVERN" at={DOOR_SIGN_AT} width={1.3} />
      </group>
      {drawing.glass.map((g, i) => (
        <mesh key={i} position={g.at} rotation-y={g.turnY} material={glass}>
          <planeGeometry args={[g.width, g.height]} />
        </mesh>
      ))}
      <Sign text="THE RAVEN" at={[0, DOOR_H + 0.16, STERN_Z + WALL_T + 0.12]} width={RAMP_HALF * 1.7} />
      {BULKHEADS.map((z) => (
        // Each names the room you walk into, from either side.
        <group key={z}>
          <Sign text={SHIP_ROOMS.find((r) => r.to === z)!.name} at={[0, CEILING - 0.18, z + BULKHEAD_T / 2 + 0.07]} width={1.5} />
          <Sign text={SHIP_ROOMS.find((r) => r.from === z)!.name} at={[0, CEILING - 0.18, z - BULKHEAD_T / 2 - 0.07]} width={1.5} turnY={Math.PI} />
        </group>
      ))}
      <Sign text="SHOWER" at={[SHOWER.x + SHOWER.t / 2 + 0.07, CEILING - 0.18, (SHOWER.door.from + SHOWER.door.to) / 2]} width={1.3} turnY={Math.PI / 2} />
      <Sign text="GYM" at={[-hullHalfWidthAt(-3.6) + 0.04, 1.7, -3.6]} width={0.9} turnY={Math.PI / 2} />
      <Sign text="STAR CHART" at={[2.4, 2.6, 5.83]} width={1.2} turnY={Math.PI} />
      <Sign text="LIFE SUPPORT" at={[WALL_PANEL.x1 + 0.02, 2.02, 7.1]} width={1.1} turnY={Math.PI / 2} />
      <Sign text="ENGINES" at={[WALL_PANEL.x1 + 0.02, 2.02, 12.1]} width={0.9} turnY={Math.PI / 2} />
      <Sign text="NAVIGATOR" at={[-SIDE_CONSOLE.inner + 0.02, 0.66, -12]} width={0.8} turnY={Math.PI / 2} />
      <Sign text="CO-PILOT" at={[-SIDE_CONSOLE.inner + 0.02, 0.66, -13.8]} width={0.75} turnY={Math.PI / 2} />
      <Sign text="LOOKOUT" at={[SIDE_CONSOLE.inner - 0.02, 0.66, -13.6]} width={0.7} turnY={-Math.PI / 2} />
      {/* Only on the ground does it lead home: once she is off it, the way through is out on the rope. */}
      <Sign text={landed ? 'VILLAGE' : 'SPACEWALK'} at={[HOME_BUTTON.x, HOME_BUTTON.y + 0.32, STERN_Z - 0.075]} width={0.62} turnY={Math.PI} />
      <Sign text={anchored ? 'ANCHOR DOWN' : 'ANCHOR'} at={[ANCHOR_BUTTON.x + 0.075, ANCHOR_BUTTON.y + 0.32, ANCHOR_BUTTON.z]} width={0.62} turnY={Math.PI / 2} />
      <LogPage />
      <EpisodeScreen screen={screen} onScreen={onScreen} />
      {/* The ship's chronometer: on the bridge, beside the door to the galley, where the log screen does not hide it from the pilot. */}
      <group position={[BRIDGE_CLOCK.x, BRIDGE_CLOCK.y, BRIDGE_CLOCK.z]} rotation-y={Math.PI}>
        <WorldClockFace width={0.95} look="ship" />
      </group>
      <GaugeBoard />
      <CalendarBoard />
      <Gallery />
      <Bob motion={motion} />
      {CREW_SPOTS.map((c, i) => c.id !== 'bob' && (
        <group key={c.id} position={[c.x, c.y, c.z]} rotation-y={c.turn} name={`crew-${c.id}`}>
          <Breathing motion={motion} phase={i * 1.3}>
            <Baked build={() => crewParts(c.id)} deps={[c.id]} />
          </Breathing>
        </group>
      ))}
    </group>
  );
}

/** Bob, asleep on whatever you wanted to use, or on her way to the next place. */
function Bob({ motion }: { motion: boolean }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }, delta) => {
    const g = ref.current;
    const raven = getRaven();
    if (!g || !raven) return;
    const at = raven.cat.at(getEarthPoseTime(), !motion);
    const step = at.walking ? clock.getElapsedTime() * 13 : 0;
    g.position.set(at.x, at.y + Math.abs(Math.sin(step)) * 0.05, at.z);
    const off = Math.atan2(Math.sin(at.turn - g.rotation.y), Math.cos(at.turn - g.rotation.y));
    g.rotation.y += off * (1 - Math.exp(-10 * delta));
    g.rotation.x = Math.sin(step) * 0.08;
  });
  return (
    <group ref={ref} name="crew-bob">
      <Breathing motion={motion} phase={2.6}>
        <Baked build={() => crewParts('bob')} deps={[]} />
      </Breathing>
    </group>
  );
}

const DROPS = 90;
const FALL_M = 2.3;
/** Hot water from the shower head, while someone holds the taps. */
function Water({ motion }: { motion: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const m = useMemo(() => new THREE.Matrix4(), []);
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh) return;
    const t = motion ? clock.getElapsedTime() : 0;
    for (let i = 0; i < DROPS; i++) {
      const a = i * 2.4;
      const fall = (i / DROPS + t * 1.6) % 1;
      const r = 0.1 * Math.sqrt(((i * 7) % DROPS) / DROPS) * (1 + fall * 2.2);
      mesh.setMatrixAt(i, m.makeTranslation(SHOWER_HEAD[0] + Math.cos(a) * r, SHOWER_HEAD[1] - 0.06 - fall * FALL_M, SHOWER_HEAD[2] + Math.sin(a) * r));
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, DROPS]} frustumCulled={false}>
      <boxGeometry args={[0.012, 0.16, 0.012]} />
      <meshBasicMaterial color="#cfeef5" transparent opacity={0.6} depthWrite={false} />
    </instancedMesh>
  );
}

function Breathing({ motion, phase, children }: { motion: boolean; phase: number; children: React.ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g) return;
    const t = motion ? clock.getElapsedTime() + phase : 0;
    g.scale.y = 1 + Math.sin(t * 1.5) * 0.008;
    g.rotation.y = Math.sin(t * 0.35) * 0.07;
  });
  return <group ref={ref}>{children}</group>;
}

export function canvasTexture(width: number, height: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture | null {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d');
  if (!g) return null;
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function Sign({ text, at, width, turnY = 0 }: { text: string; at: V3; width: number; turnY?: number }) {
  const map = useMemo(() => canvasTexture(512, 88, (g) => {
    g.fillStyle = '#170f08';
    g.fillRect(0, 0, 512, 88);
    g.fillStyle = '#ffc56a';
    g.font = '600 54px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text.split('').join('\u200a'), 256, 47, 480);
  }), [text]);
  useEffect(() => () => map?.dispose(), [map]);
  return (
    <mesh position={at} rotation-y={turnY}>
      <planeGeometry args={[width, (width * 88) / 512]} />
      <meshBasicMaterial map={map} toneMapped={false} />
    </mesh>
  );
}

/** The lit page of the ship log, on its stand on the bridge. */
function LogPage() {
  const map = useMemo(() => canvasTexture(512, 340, (g) => {
    g.fillStyle = '#1b0f05';
    g.fillRect(0, 0, 512, 340);
    g.fillStyle = '#ffc56a';
    g.textAlign = 'center';
    g.font = '600 60px system-ui, sans-serif';
    g.fillText('SHIP LOG', 256, 82);
    g.fillRect(56, 108, 400, 3);
    for (let i = 0; i < 4; i++) {
      g.globalAlpha = 0.9;
      g.strokeStyle = '#ffc56a';
      g.lineWidth = 4;
      g.strokeRect(62, 138 + i * 46, 24, 24);
      g.globalAlpha = 0.55;
      g.fillRect(106, 144 + i * 46, 330 - ((i * 67) % 130), 12);
    }
  }), []);
  useEffect(() => () => map?.dispose(), [map]);
  return (
    <mesh position={[LOG_SCREEN.x + Math.sin(LOG_TURN) * 0.012, 1.45, LOG_SCREEN.z + Math.cos(LOG_TURN) * 0.012]} rotation-y={LOG_TURN}>
      <planeGeometry args={[0.92, 0.61]} />
      <meshBasicMaterial map={map} toneMapped={false} />
    </mesh>
  );
}

/** The DWMW screen in the bunk room: a still of the ship and a play button until the prompt is held, then the film itself (`EpisodeFilm`). */
function EpisodeScreen({ screen, onScreen }: { screen: ScreenState; onScreen: (screen: ScreenState) => void }) {
  const { x, y, z, width, height } = EPISODE_SCREEN;
  const still = useMemo(() => {
    const t = new THREE.TextureLoader().load('/raven/scenes/raven-hull.webp');
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  useEffect(() => () => still.dispose(), [still]);
  const play = useMemo(() => new THREE.Shape([[-0.13, -0.17], [0.19, 0], [-0.13, 0.17]].map(([a, b]) => new THREE.Vector2(a, b))), []);
  return (
    <group position={[x, y, z + 0.07]} name="episode-screen">
      {screen !== 'off' ? <EpisodeFilm width={width} height={height} max={screen === 'max'} onScreen={onScreen} /> : (
        <>
          <mesh>
            <planeGeometry args={[width, height]} />
            <meshBasicMaterial map={still} toneMapped={false} />
          </mesh>
          <mesh position={[0, 0, 0.01]}>
            <circleGeometry args={[0.3, 32]} />
            <meshBasicMaterial color="#140e08" transparent opacity={0.75} />
          </mesh>
          <mesh position={[0, 0, 0.02]}>
            <shapeGeometry args={[play]} />
            <meshBasicMaterial color="#ffc56a" toneMapped={false} />
          </mesh>
        </>
      )}
      <Sign text="WATCH DWMW" at={[0, height / 2 + 0.24, 0]} width={1.5} />
    </group>
  );
}
