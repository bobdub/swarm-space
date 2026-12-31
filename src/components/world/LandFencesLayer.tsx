/**
 * LandFencesLayer — a low picket fence round every private holding, with a
 * way in on every side and a small sign at one of them saying whose land it is.
 * Off the Earth, where there is no wood, it is a row of that world's own boulders.
 *
 * Always on (the coloured "Land" markers in `LandPlotsOverlay` stay a
 * toggle), so anyone can see where their own land is. Where the panels go
 * is `lib/world/landFences.ts`; this layer only draws those near the
 * viewer as instanced meshes held in one group fixed to
 * the world the viewer is at. The
 * fence marks a border, it does not block walking.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Text } from '@/components/brain/SafeText';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { getEarthPose } from '@/lib/brain/earth';
import {
  edgeBlocked,
  edgeMid,
  fencePanelMatrix,
  landHoldings,
  placementFootprint,
  type BuildFootprint,
  type FenceEdge,
  type LandHolding,
} from '@/lib/world/landFences';
import { groundVersion, onGroundReshaped } from '@/lib/brain/globe';
import { useLandOwnerName } from '@/lib/world/landOwnerName';
import { NPC_VILLAGE_NAME, NPC_VILLAGE_OWNER } from '@/lib/world/villageLand';
import { placeOnLandWorld } from '@/components/world/placeOnLandWorld';
import { chordMetres, landUnder, tangentDirection, type LandWorldId } from '@/lib/world/landGrid';
import { PLOT_CELL, loadLandPlots, subscribeLandPlots } from '@/lib/world/landPlots';
import { listPlacements, subscribePlacements } from '@/lib/world/worldPlacementsStore';

/** Draw distance (m) and most panels / signs drawn at once, nearest first. */
const VIEW_M = 90;
const SIGN_VIEW_M = 35;
const MAX_PANELS = 400;
const MAX_OPENINGS = 160;
const MAX_BOARDS = 48;
const MAX_SIGNS = 10;
/** Seconds between re-picking which panels are near. */
const PICK_EVERY_S = 0.5;

const PICKET_H = 0.5;
const PICKETS = 10;
/** An opening panel has no pickets or rails across this span: 1.25 m to walk through. */
const OPENING: [number, number] = [0.95, 2.2];
/** Sign board: centre along the panel, height, and size. */
const SIGN = { x: 0.5, y: 0.78, w: 0.8, h: 0.24 };

const WOOD = '#e6ddc8';
const BOARD = '#6b4528';

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.translate(x, y, z);
  return g;
}

/** One picket: a flat slat with a pointed top, reaching a little underground. */
function picket(x: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.045, -0.12);
  s.lineTo(0.045, -0.12);
  s.lineTo(0.045, PICKET_H - 0.06);
  s.lineTo(0, PICKET_H);
  s.lineTo(-0.045, PICKET_H - 0.06);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false });
  g.translate(x, 0, 0.02);
  return g.index ? g.toNonIndexed() : g;
}

function fenceGeometry(open: boolean): THREE.BufferGeometry {
  const spans: Array<[number, number]> = open
    ? [[0, OPENING[0]], [OPENING[1], PLOT_CELL]]
    : [[0, PLOT_CELL]];
  const inSpan = (x: number) => spans.some(([a, b]) => x > a && x < b);
  const parts: THREE.BufferGeometry[] = [box(0.08, PICKET_H + 0.18, 0.08, 0, PICKET_H / 2 - 0.03, 0)];
  if (open) {
    // Slightly taller posts either side of the way in.
    for (const x of OPENING) parts.push(box(0.08, 0.78, 0.08, x, 0.27, 0));
  }
  for (const [a, b] of spans) {
    for (const y of [0.14, 0.34]) parts.push(box(b - a, 0.05, 0.03, (a + b) / 2, y, 0));
  }
  for (let i = 0; i < PICKETS; i++) {
    const x = ((i + 0.5) / PICKETS) * PLOT_CELL;
    if (inSpan(x)) parts.push(picket(x));
  }
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return merged;
}

/** The sign: a board on two thin legs, standing against the pickets by the gate. */
function signGeometry(): THREE.BufferGeometry {
  const parts = [box(SIGN.w, SIGN.h, 0.03, SIGN.x, SIGN.y, 0.045)];
  for (const dx of [-0.3, 0.3]) parts.push(box(0.05, 0.8, 0.03, SIGN.x + dx, 0.3, 0.055));
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return merged;
}

/** Off the Earth: the rock lying about on each world, and the slab the owner's name is cut in. */
const ROCK: Record<Exclude<LandWorldId, 'earth'>, string> = { moon: '#8f8d88', cindra: '#54423f', verdane: '#6f6a52', nivara: '#a9c4d6' };
const SLAB = '#34343a';
/** Boulders along a side, as [along it (m), radius (m)]. The way in is left clear, as in a fence. */
const BOULDERS = {
  panelA: [[0.1, 0.27], [0.62, 0.2], [1.12, 0.33], [1.68, 0.18], [2.12, 0.26]],
  panelB: [[0.05, 0.2], [0.5, 0.31], [1.08, 0.19], [1.55, 0.29], [2.18, 0.22]],
  opening: [[0.08, 0.24], [0.6, 0.34], [2.42, 0.3]],
} as const;

/** One rough boulder, a third of it in the ground so that a slope never shows under it. */
function boulder(x: number, r: number, seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // By place, not by number: corners that touch must move together.
    const bump = 1 + 0.16 * Math.sin(v.x * 17 + seed * 2.3) * Math.cos(v.z * 13 - seed) + 0.1 * Math.sin(v.y * 19 + seed * 5);
    p.setXYZ(i, v.x * bump * 1.1, v.y * bump * 0.85, v.z * bump);
  }
  g.rotateY(seed * 1.7);
  g.translate(x, r * 0.3, 0.06 * Math.sin(seed * 3.1));
  g.computeVertexNormals();
  return g.index ? g.toNonIndexed() : g;
}

function boulderGeometry(row: ReadonlyArray<readonly [number, number]>, seed: number): THREE.BufferGeometry {
  const parts = row.map(([x, r], i) => boulder(x, r, seed + i));
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return merged;
}

/** The owner's sign off the Earth: a slab of rock stood on end. Its face is where the board's is. */
function slabGeometry(): THREE.BufferGeometry {
  const top = SIGN.y + SIGN.h / 2 + 0.05;
  return box(SIGN.w + 0.1, top + 0.3, 0.03, SIGN.x, (top - 0.3) / 2, 0.045);
}

function instanced(g: THREE.BufferGeometry, color: string, count: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.9 }), count);
  m.frustumCulled = false;
  m.castShadow = true;
  m.receiveShadow = true;
  m.count = 0;
  return m;
}

export function LandFencesLayer() {
  const groundRef = useRef<THREE.Group>(null);
  const [signs, setSigns] = useState<FenceEdge[]>([]);

  const meshes = useMemo(() => ({
    panel: instanced(fenceGeometry(false), WOOD, MAX_PANELS),
    opening: instanced(fenceGeometry(true), WOOD, MAX_OPENINGS),
    board: instanced(signGeometry(), BOARD, MAX_BOARDS),
    rocksA: instanced(boulderGeometry(BOULDERS.panelA, 1), ROCK.moon, MAX_PANELS),
    rocksB: instanced(boulderGeometry(BOULDERS.panelB, 7), ROCK.moon, MAX_PANELS),
    rocksOpen: instanced(boulderGeometry(BOULDERS.opening, 13), ROCK.moon, MAX_OPENINGS),
    slab: instanced(slabGeometry(), SLAB, MAX_BOARDS),
  }), []);
  useEffect(() => () => {
    for (const m of Object.values(meshes)) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
  }, [meshes]);

  // Land and builds change rarely: rebuild what they decide only then.
  const world = useRef<{ holdings: LandHolding[]; builds: BuildFootprint[] }>({ holdings: [], builds: [] });
  const matrices = useRef(new Map<string, THREE.Matrix4>());
  const pickedAt = useRef(-Infinity);
  const pickedOn = useRef<LandWorldId>('earth');
  useEffect(() => {
    const readLand = () => {
      world.current.holdings = landHoldings(loadLandPlots());
      pickedAt.current = -Infinity;
    };
    readLand();
    return subscribeLandPlots(readLand);
  }, []);
  useEffect(() => subscribePlacements(() => {
    world.current.builds = listPlacements().flatMap((r) => {
      const prefab = getPrefab(r.prefabId);
      const print = prefab && placementFootprint(r, prefab);
      return print ? [print] : [];
    });
    pickedAt.current = -Infinity;
  }), []);

  useEffect(() => onGroundReshaped(() => {
    matrices.current.clear();
    pickedAt.current = -Infinity;
  }), []);

  useFrame(({ camera }) => {
    const pose = getEarthPose();
    const { world: on, n: eye } = landUnder([camera.position.x, camera.position.y, camera.position.z], pose);
    if (groundRef.current) placeOnLandWorld(groundRef.current, on, pose);
    const now = performance.now() / 1000;
    if (on === pickedOn.current && now - pickedAt.current < PICK_EVERY_S) return;
    pickedAt.current = now;
    pickedOn.current = on;

    const { holdings, builds } = world.current;
    const near: Array<{ e: FenceEdge; d: number }> = [];
    for (const h of holdings) {
      if (h.world !== on) continue;
      for (const e of h.edges) {
        const m = edgeMid(e);
        const d = chordMetres(tangentDirection(m.tx, m.tz), eye, on);
        if (d <= VIEW_M) near.push({ e, d });
      }
    }
    near.sort((a, b) => a.d - b.d);

    const rocky = on !== 'earth';
    if (on !== 'earth') for (const m of [meshes.rocksA, meshes.rocksB, meshes.rocksOpen]) (m.material as THREE.MeshStandardMaterial).color.set(ROCK[on]);
    for (const m of Object.values(meshes)) m.count = 0;
    let panels = 0;
    let openings = 0;
    let boards = 0;
    const put = (mesh: THREE.InstancedMesh, m: THREE.Matrix4) => mesh.setMatrixAt(mesh.count++, m);
    const named: FenceEdge[] = [];
    for (const { e, d } of near) {
      // The gate always stands: its sign is what says whose land this is.
      if (!e.gate && edgeBlocked(e, builds)) continue;
      const m = panelMatrix(e, matrices.current);
      if (e.open && openings++ < MAX_OPENINGS) put(rocky ? meshes.rocksOpen : meshes.opening, m);
      if (!e.open && panels++ < MAX_PANELS) put(!rocky ? meshes.panel : (e.cx + e.cz) % 2 ? meshes.rocksA : meshes.rocksB, m);
      if (e.gate && boards++ < MAX_BOARDS) {
        put(rocky ? meshes.slab : meshes.board, m);
        if (d <= SIGN_VIEW_M && named.length < MAX_SIGNS) named.push(e);
      }
    }
    for (const m of Object.values(meshes)) m.instanceMatrix.needsUpdate = true;
    named.sort((a, b) => (a.key < b.key ? -1 : 1));
    setSigns((prev) => (
      prev.length === named.length && prev.every((p, i) => p.key === named[i].key && p.ownerId === named[i].ownerId)
        ? prev : named
    ));
  });

  return (
    <group ref={groundRef}>
      {Object.entries(meshes).map(([name, m]) => <primitive key={name} object={m} />)}
      {signs.map((e) => <OwnerSign key={`${e.key}:${e.ownerId}`} edge={e} />)}
    </group>
  );
}

/** Ground under a panel seldom changes, so its transform is worked out once and again when ground was reshaped. */
function panelMatrix(e: FenceEdge, cache: Map<string, THREE.Matrix4>): THREE.Matrix4 {
  let m = cache.get(e.key);
  if (!m) {
    m = new THREE.Matrix4().fromArray(fencePanelMatrix(e));
    cache.set(e.key, m);
  }
  return m;
}

/** The owner's name painted on both faces of the board. */
function OwnerSign({ edge }: { edge: FenceEdge }) {
  const name = useLandOwnerName(edge.ownerId);
  const ground = useSyncExternalStore(onGroundReshaped, groundVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the panel stands on the ground
  const matrix = useMemo(() => new THREE.Matrix4().fromArray(fencePanelMatrix(edge)), [edge, ground]);
  const text = edge.ownerId === NPC_VILLAGE_OWNER ? NPC_VILLAGE_NAME : name ? `${name}'s land` : `Private land\n${edge.ownerId.replace(/^peer-/, '').slice(0, 8)}`;
  // Long names shrink to stay on the board.
  const longest = Math.max(...text.split('\n').map((l) => l.length));
  const fontSize = Math.min(0.09, (SIGN.w - 0.08) / (longest * 0.56));
  const face = {
    fontSize,
    color: '#fbeecb',
    anchorX: 'center' as const,
    anchorY: 'middle' as const,
    textAlign: 'center' as const,
  };
  return (
    <group matrixAutoUpdate={false} matrix={matrix}>
      <Text position={[SIGN.x, SIGN.y, 0.064]} {...face}>{text}</Text>
      <Text position={[SIGN.x, SIGN.y, 0.026]} rotation={[0, Math.PI, 0]} {...face}>{text}</Text>
    </group>
  );
}

export default LandFencesLayer;
