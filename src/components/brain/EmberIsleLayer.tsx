/**
 * EmberIsleLayer — the village of Ember's Brew traced on its island: roads,
 * streams and the outlines of its buildings marked on the ground, and a named
 * signpost at each place (`lib/brain/emberIsle/emberIslePlan.ts`).
 *
 * One vertex-coloured mesh for the marks and posts, one for the boards, whose
 * names share a single texture, and a few lanterns (`Lamp`), because the Sun
 * never rises this far south. Nothing is sent or stored.
 */
import { useCallback, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { EarthLocalGroup, at, frameQuat } from '@/components/brain/sea/JettyMesh';
import { paintSign } from '@/components/world/NameSign';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { registerClearedGround } from '@/lib/brain/nature/clearedGround';
import {
  EMBER_ISLE_NORTH, EMBER_PLACES, EMBER_TRACES, emberIsleNormal, onEmberTrace, planNormal, traceRuns, type TraceKind,
} from '@/lib/brain/emberIsle/emberIslePlan';
import { EMBER_ISLE_CENTRE } from '@/lib/brain/emberIsle/emberIsleSite';
import { Lamp } from './Lamp';
import { useCanvasTexture } from './canvasTexture';

const COLOR: Record<TraceKind, string> = {
  road: '#c9a86a', path: '#b08a55', water: '#4f9fd0', mountain: '#7d857c', building: '#f1ead6', field: '#8a5a2e',
};
const POST = '#6b4a2b';
/** The marks lie this far over the ground, each kind a little over the last (m). */
const LIFT_M = 0.08;
const POST_M = 2.1;
const BOARD_W = 2.6;
const BOARD_H = 0.65;
const ROW_PX = 128;
const SHEET_W = 512;

/** Positions are kept relative to the island's middle: 1700 m out, 32-bit floats are coarse. */
const middle = at(EMBER_ISLE_CENTRE, 0);

function buildMarks(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  const c = new THREE.Color();
  const p = new THREE.Vector3();
  EMBER_TRACES.forEach((t, order) => {
    c.set(COLOR[t.kind]);
    const loop = t.closed && !t.straight;
    for (const line of traceRuns(t)) {
      const last = line.length - 1;
      const base = pos.length / 3;
      line.forEach(([x, z], i) => {
        const before = i > 0 ? line[i - 1] : loop ? line[last - 1] : line[i];
        const after = i < last ? line[i + 1] : loop ? line[1] : line[i];
        const dx = after[0] - before[0], dz = after[1] - before[1];
        const l = Math.hypot(dx, dz) || 1;
        for (const s of [-1, 1]) {
          const w = (s * t.widthM) / 2;
          const n = emberIsleNormal(x + (dz / l) * w, z - (dx / l) * w);
          p.copy(at(n, groundElevationAt(n) + LIFT_M + order * 0.002)).sub(middle);
          pos.push(p.x, p.y, p.z);
          nor.push(...n);
          col.push(c.r, c.g, c.b);
        }
        if (i < last) { const k = base + i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      });
    }
  });
  c.set(POST);
  for (const place of EMBER_PLACES) {
    const matrix = postMatrix(place.at);
    const g = new THREE.CylinderGeometry(0.06, 0.08, POST_M + 0.4, 7).translate(0, (POST_M - 0.4) / 2, 0).applyMatrix4(matrix);
    const base = pos.length / 3;
    pos.push(...g.getAttribute('position').array);
    nor.push(...g.getAttribute('normal').array);
    for (let i = 0; i < g.getAttribute('position').count; i++) col.push(c.r, c.g, c.b);
    for (const i of g.index!.array) idx.push(base + i);
    g.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Stands a post at a place, its board facing up and down the plan. */
function postMatrix(where: (typeof EMBER_PLACES)[number]['at']): THREE.Matrix4 {
  const normal = planNormal(where);
  return new THREE.Matrix4().compose(
    at(normal, groundElevationAt(normal)).sub(middle), frameQuat(normal, EMBER_ISLE_NORTH), new THREE.Vector3(1, 1, 1),
  );
}

/** Each board's two faces, showing its own row of the shared sheet of names. */
function buildBoards(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  EMBER_PLACES.forEach((place, row) => {
    const matrix = postMatrix(place.at);
    for (const turn of [0, Math.PI]) {
      const g = new THREE.PlaneGeometry(BOARD_W, BOARD_H).translate(0, POST_M - BOARD_H / 2, 0.16).rotateY(turn).applyMatrix4(matrix);
      const base = pos.length / 3;
      pos.push(...g.getAttribute('position').array);
      nor.push(...g.getAttribute('normal').array);
      const u = g.getAttribute('uv');
      for (let i = 0; i < u.count; i++) uv.push(u.getX(i), 1 - (row + 1 - u.getY(i)) / EMBER_PLACES.length);
      for (const i of g.index!.array) idx.push(base + i);
      g.dispose();
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** The Sun never rises this far south, so these places have a lantern on their signpost. */
const LANTERNS = ['bar', 'well', 'farm', 'cane', 'sue', 'throne', 'frog-bridge', 'stand'];
const LANTERN = '#ffc56b';

function Lantern({ id }: { id: string }) {
  const position = useMemo(() => {
    const n = planNormal(EMBER_PLACES.find((p) => p.id === id)!.at);
    return at(n, groundElevationAt(n) + POST_M + 0.32).sub(middle);
  }, [id]);
  return (
    <group position={position}>
      <mesh>
        <sphereGeometry args={[0.15, 12, 8]} />
        <meshBasicMaterial color={LANTERN} />
      </mesh>
      <Lamp color={LANTERN} intensity={14} distance={24} decay={1.4} />
    </group>
  );
}

/** Lit like the ground they lie on, which keeps a quarter of its colour in the dark (`EarthBody`). */
function makeInks(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, emissive: '#ffffff', emissiveIntensity: 0.14,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= vColor.rgb;',
    );
  };
  return m;
}

export function EmberIsleLayer() {
  const marks = useMemo(buildMarks, []);
  const boards = useMemo(buildBoards, []);
  const inks = useMemo(makeInks, []);
  useEffect(() => () => { marks.dispose(); boards.dispose(); inks.dispose(); }, [marks, boards, inks]);
  // Trees and boulders keep off the roads and the signposts.
  useEffect(() => registerClearedGround(onEmberTrace), []);
  const names = useCanvasTexture(SHEET_W, ROW_PX * EMBER_PLACES.length, useCallback((ctx) => {
    EMBER_PLACES.forEach((place, row) => {
      ctx.save();
      ctx.translate(0, row * ROW_PX);
      paintSign(ctx, SHEET_W, ROW_PX, place.label);
      ctx.restore();
    });
  }, []));
  return (
    <EarthLocalGroup>
      <group position={middle}>
        <mesh geometry={marks} receiveShadow>
          <primitive object={inks} attach="material" />
        </mesh>
        {LANTERNS.map((id) => <Lantern key={id} id={id} />)}
        <mesh geometry={boards}>
          <meshStandardMaterial map={names} emissiveMap={names} emissive="#ffffff" emissiveIntensity={0.35} roughness={0.8} />
        </mesh>
      </group>
    </EarthLocalGroup>
  );
}
