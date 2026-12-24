/**
 * CarvedCellsLayer — renders every dug pit on the planet.
 *
 * A pit is a real opening: the ground is cut away over it
 * (`pitHoleBinding.ts`) and this draws what is below — coloured wall bands
 * for each Earth shell the hole has passed through, and a floor tinted with
 * the current shell. The walls meet the drawn ground all the way round, so
 * there is no rim laid on top. A pit being filled shows a Dirt floor, and one
 * grassing over a green floor that rises until the pit is gone. Salt scoops
 * are the same thing, shallow, until high water washes them away.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  PIT_RADIUS_M,
  carvedPits,
  listCarvedCells,
  hydrateCarvedCells,
  subscribeCarvedCells,
  settleCarvedCells,
  type CarvedCell,
} from '@/lib/world/carvedCellsStore';
import { EARTH_SHELLS } from '@/lib/brain/earthShells';
import { EARTH_RADIUS, earthLocalToWorld, getEarthPose, quatRotate, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { HORIZON_FADE_OUTER } from '@/lib/brain/horizonFade';
import { listSaltScoops, SCOOP_DEPTH_M, SCOOP_RADIUS_M, type SaltScoop } from '@/lib/world/saltScoops';
import { underwaterUniforms } from '@/components/brain/sea/underwaterBinding';
import { MAX_PIT_HOLES, pitHoleUniforms } from '@/components/world/pitHoleBinding';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';

const SIDES = 32;
/** The wall polygon is drawn just outside the round cut, so no gap shows. */
const WALL_FIT = 1 / Math.cos(Math.PI / SIDES);
const SAND = '#b5a077';
const WET_SAND = '#8f7b58';

/** Element-derived wall tint per shell id. */
export const SHELL_COLORS: Record<string, string> = {
  grass: '#5f9e4a',
  soil: '#7b5a34',
  dirt: '#5d422a',
  mixed_earth: '#6a5847',
  bedrock: '#8b8f99',
  coal: '#2b2b30',
  oil: '#241d16',
  mixed_minerals: '#7e6f8a',
  gold: '#d4a72c',
  platinum: '#cfd6df',
  diamond_upper: '#a8e6ef',
  aquifer: '#3f8fd0',
  obsidian: '#1b1622',
  lava: '#ff5a1f',
};

export function shellColor(shellId: string): string {
  return SHELL_COLORS[shellId] ?? '#6a5847';
}

interface Band { color: string; top: number; bottom: number }

/** One segment per shell the pit has crossed (depths below the mouth, m). */
function shellBands(depth: number): Band[] {
  const out: Band[] = [];
  for (const shell of EARTH_SHELLS) {
    if (shell.side !== 'outer' || shell.n === 0) continue;
    const top = (1 - shell.rOuterFrac) * EARTH_RADIUS;
    const bottom = (1 - shell.rInnerFrac) * EARTH_RADIUS;
    if (bottom <= 0 || top >= depth) continue;
    out.push({ color: shellColor(shell.id), top: Math.max(0, top), bottom: Math.min(depth, bottom) });
    if (bottom >= depth) break;
  }
  return out;
}

/**
 * The walls and floor of a hole, in a frame whose +Y is straight up at its
 * centre and whose origin is the ground there. The top edge follows the
 * drawn ground round the mouth.
 */
function buildHoleGeometry(normal: Vec3, radius: number, depth: number, bands: Band[], floor: string): THREE.BufferGeometry {
  const turn = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(...normal),
  );
  const e1 = new THREE.Vector3(1, 0, 0).applyQuaternion(turn);
  const e2 = new THREE.Vector3(0, 0, 1).applyQuaternion(turn);
  const centreR = EARTH_RADIUS + groundElevationAt(normal);
  const wall = radius * WALL_FIT;
  const rim = Array.from({ length: SIDES }, (_, i) => {
    const a = (i / SIDES) * Math.PI * 2;
    const x = Math.cos(a) * wall;
    const z = Math.sin(a) * wall;
    const at = new THREE.Vector3(...normal).multiplyScalar(centreR).addScaledVector(e1, x).addScaledVector(e2, z).normalize();
    const r = EARTH_RADIUS + groundElevationAt([at.x, at.y, at.z]);
    const y = at.multiplyScalar(r).dot(new THREE.Vector3(...normal)) - centreR;
    return { x, z, y: Math.max(y, -depth) };
  });

  const positions: number[] = [];
  const colors: number[] = [];
  const tint = new THREE.Color();
  const vertex = (x: number, y: number, z: number) => {
    positions.push(x, y, z);
    colors.push(tint.r, tint.g, tint.b);
  };
  bands.forEach((band, b) => {
    tint.set(band.color);
    for (let i = 0; i < SIDES; i++) {
      const p = rim[i];
      const q = rim[(i + 1) % SIDES];
      const top = (v: { y: number }) => (b === 0 ? v.y : Math.min(v.y, -band.top));
      const bottom = (v: { y: number }) => Math.min(v.y, -band.bottom);
      vertex(p.x, top(p), p.z); vertex(q.x, top(q), q.z); vertex(q.x, bottom(q), q.z);
      vertex(p.x, top(p), p.z); vertex(q.x, bottom(q), q.z); vertex(p.x, bottom(p), p.z);
    }
  });
  tint.set(floor);
  for (let i = 0; i < SIDES; i++) {
    const p = rim[i];
    const q = rim[(i + 1) % SIDES];
    vertex(0, -depth, 0); vertex(q.x, -depth, q.z); vertex(p.x, -depth, p.z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

interface Opening { normal: Vec3; radius: number; lift: number }

const world = new THREE.Vector3();

export function CarvedCellsLayer() {
  const [cells, setCells] = useState<CarvedCell[]>([]);
  const [scoops, setScoops] = useState<SaltScoop[]>([]);
  const nearest = useRef<Opening[]>([]);
  const nextSort = useRef(0);

  useEffect(() => {
    hydrateCarvedCells();
    setCells(listCarvedCells());
    return subscribeCarvedCells(() => setCells(listCarvedCells()));
  }, []);

  // Filled pits grass over by themselves: raise their floors every few
  // seconds (a no-op when none are growing).
  useEffect(() => {
    const id = window.setInterval(() => { settleCarvedCells(); }, 5000);
    return () => window.clearInterval(id);
  }, []);

  // New salt marks appear, and high water takes old ones.
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = listSaltScoops();
      setScoops((prev) => (prev.length === next.length && prev.every((s, i) => s.id === next[i].id) ? prev : next));
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  // Close every opening when the layer goes.
  useEffect(() => () => {
    for (const v of pitHoleUniforms.uPitHoles.value) v.w = 0;
    for (const v of underwaterUniforms.uUwPits.value) v.w = 0;
  }, []);

  const openings = useMemo<Opening[]>(() => [
    ...cells.map((c) => ({ normal: c.normal, radius: PIT_RADIUS_M, lift: groundElevationAt(c.normal) })),
    ...scoops.map((s) => ({ normal: s.normal, radius: SCOOP_RADIUS_M, lift: groundElevationAt(s.normal) })),
  ], [cells, scoops]);
  useEffect(() => { nextSort.current = 0; }, [openings]);

  useFrame(({ camera, clock }) => {
    // The walker stands in the same holes that are drawn.
    getBrainPhysics().setPits(carvedPits);
    const pose = getEarthPose();
    if (clock.elapsedTime >= nextSort.current) {
      nextSort.current = clock.elapsedTime + 0.25;
      nearest.current = openings
        .map((o) => {
          const r = EARTH_RADIUS + o.lift;
          const w = earthLocalToWorld([o.normal[0] * r, o.normal[1] * r, o.normal[2] * r], pose);
          return { o, d: camera.position.distanceToSquared(world.set(w[0], w[1], w[2])) };
        })
        .sort((a, b) => a.d - b.d)
        .slice(0, MAX_PIT_HOLES)
        .map((e) => e.o);
    }
    const holes = pitHoleUniforms.uPitHoles.value;
    for (let i = 0; i < holes.length; i++) {
      const o = nearest.current[i];
      if (o) holes[i].set(o.normal[0], o.normal[1], o.normal[2], o.radius);
      else holes[i].w = 0;
    }
    // The water keeps out of the nearest holes; theirs is a world direction.
    const deep = nearest.current.filter((o) => o.radius === PIT_RADIUS_M);
    const dry = underwaterUniforms.uUwPits.value;
    for (let i = 0; i < dry.length; i++) {
      const o = deep[i];
      if (!o) { dry[i].w = 0; continue; }
      const n = quatRotate(pose.spinQuat, o.normal);
      dry[i].set(n[0], n[1], n[2], o.radius * WALL_FIT * 1.02);
    }
  });

  return (
    <>
      {cells.map((cell) => <Pit key={cell.cellKey} cell={cell} />)}
      {scoops.map((scoop) => <Scoop key={scoop.id} scoop={scoop} />)}
    </>
  );
}

/** Keeps a hole's mesh welded to the turning ground, and hides it over the horizon. */
function Hole({ normal, geometry }: { normal: Vec3; geometry: THREE.BufferGeometry }) {
  const mesh = useRef<THREE.Mesh>(null);
  const lift = useMemo(() => groundElevationAt(normal), [normal]);
  const turn = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...normal)),
    [normal],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame(({ camera }) => {
    const m = mesh.current;
    if (!m) return;
    const pose = getEarthPose();
    const r = EARTH_RADIUS + lift;
    const at = earthLocalToWorld([normal[0] * r, normal[1] * r, normal[2] * r], pose);
    m.position.set(at[0], at[1], at[2]);
    // The planet's turn, then the hole's own, so its edge never slips round.
    m.quaternion.set(pose.spinQuat[0], pose.spinQuat[1], pose.spinQuat[2], pose.spinQuat[3]).multiply(turn);
    m.visible = camera.position.distanceTo(m.position) < HORIZON_FADE_OUTER;
  });

  return (
    <mesh ref={mesh} geometry={geometry}>
      <meshStandardMaterial vertexColors roughness={0.95} side={THREE.DoubleSide} />
    </mesh>
  );
}

function Pit({ cell }: { cell: CarvedCell }) {
  const geometry = useMemo(
    () => buildHoleGeometry(cell.normal, PIT_RADIUS_M, cell.depth, shellBands(cell.depth), shellColor(cell.shellId)),
    [cell.normal, cell.depth, cell.shellId],
  );
  return <Hole normal={cell.normal} geometry={geometry} />;
}

function Scoop({ scoop }: { scoop: SaltScoop }) {
  const geometry = useMemo(
    () => buildHoleGeometry(
      scoop.normal,
      SCOOP_RADIUS_M,
      SCOOP_DEPTH_M,
      [{ color: SAND, top: 0, bottom: SCOOP_DEPTH_M }],
      WET_SAND,
    ),
    [scoop.normal],
  );
  return <Hole normal={scoop.normal} geometry={geometry} />;
}

export default CarvedCellsLayer;
