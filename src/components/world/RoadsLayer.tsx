/**
 * RoadsLayer — the paving of every road players lay (`lib/world/roads.ts`).
 *
 * Always drawn, unlike the coloured land markers. The blocks near the
 * viewer are one mesh laid over the terrain in Earth-local space, rebuilt
 * only when a road changes or the viewer has walked on.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { EARTH_RADIUS, getEarthPose, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { PLOT_CELL, subscribeLandPlots } from '@/lib/world/landPlots';
import { tangentToSurfaceLocal } from '@/lib/world/landPermissions';
import { normalToTangent } from '@/lib/world/structureFrame';

const VIEW_M = 180;
/** Walk this far before the near blocks are picked again. */
const REPICK_M = 30;
const MAX_BLOCKS = 1500;
/** Each block is this many quads a side, so it follows the ground. */
const DIV = 4;
const LIFT_M = 0.05;

/** Cobbles: one canvas tile per block, the same for every road. */
function pavingTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#6d675d';
    g.fillRect(0, 0, 256, 256);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let row = 0; row < 8; row++) {
      for (let i = -1; i < 6; i++) {
        const shade = 128 + Math.round(rnd() * 46);
        g.fillStyle = `rgb(${shade + 8},${shade + 2},${shade - 10})`;
        g.beginPath();
        g.roundRect?.(i * 51.2 + (row % 2) * 25.6 + 2, row * 32 + 2, 47, 28, 7);
        g.fill();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Paving over `cells`, relative to `origin` so floats stay precise. */
export function pavingGeometry(cells: ReadonlyArray<{ cx: number; cz: number }>, origin: Vec3): THREE.BufferGeometry {
  const side = DIV + 1;
  const pos = new Float32Array(cells.length * side * side * 3);
  const uv = new Float32Array(cells.length * side * side * 2);
  const index: number[] = [];
  cells.forEach(({ cx, cz }, k) => {
    const base = k * side * side;
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const p = tangentToSurfaceLocal((cx + i / DIV) * PLOT_CELL, (cz + j / DIV) * PLOT_CELL);
        const l = Math.hypot(p[0], p[1], p[2]);
        const n: Vec3 = [p[0] / l, p[1] / l, p[2] / l];
        const r = EARTH_RADIUS + groundElevationAt(n) + LIFT_M;
        const v = base + j * side + i;
        pos.set([n[0] * r - origin[0], n[1] * r - origin[1], n[2] * r - origin[2]], v * 3);
        uv.set([i / DIV, j / DIV], v * 2);
        if (i < DIV && j < DIV) index.push(v, v + 1, v + side + 1, v, v + side + 1, v + side);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export function RoadsLayer() {
  const groupRef = useRef<THREE.Group>(null);
  const material = useMemo(() => new THREE.MeshStandardMaterial({
    map: pavingTexture(), roughness: 0.95, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }), []);
  const mesh = useMemo(() => {
    const m = new THREE.Mesh(new THREE.BufferGeometry(), material);
    m.receiveShadow = true;
    m.visible = false;
    m.frustumCulled = false;
    return m;
  }, [material]);
  useEffect(() => () => {
    mesh.geometry.dispose();
    material.map?.dispose();
    material.dispose();
  }, [mesh, material]);

  const cells = useRef<Array<{ cx: number; cz: number }>>([]);
  const pickedAt = useRef<{ tx: number; tz: number } | null>(null);
  useEffect(() => subscribeLandPlots((plots) => {
    cells.current = plots.filter((p) => p.id.startsWith('road:')).flatMap(({ cellRect: r }) => {
      const out: Array<{ cx: number; cz: number }> = [];
      for (let cz = r.cz0; cz < r.cz1; cz++) for (let cx = r.cx0; cx < r.cx1; cx++) out.push({ cx, cz });
      return out;
    });
    pickedAt.current = null;
  }), []);

  useFrame(({ camera }) => {
    const g = groupRef.current;
    if (!g) return;
    const pose = getEarthPose();
    g.position.set(pose.center[0], pose.center[1], pose.center[2]);
    g.quaternion.set(pose.spinQuat[0], pose.spinQuat[1], pose.spinQuat[2], pose.spinQuat[3]);
    if (cells.current.length === 0) { mesh.visible = false; return; }
    const eye = normalToTangent(worldPosToLocalNormal([camera.position.x, camera.position.y, camera.position.z], pose) as Vec3);
    const last = pickedAt.current;
    if (last && Math.hypot(eye.tx - last.tx, eye.tz - last.tz) < REPICK_M) return;
    pickedAt.current = eye;
    const near = cells.current
      .map((c) => ({ c, d: Math.hypot((c.cx + 0.5) * PLOT_CELL - eye.tx, (c.cz + 0.5) * PLOT_CELL - eye.tz) }))
      .filter((x) => x.d < VIEW_M)
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_BLOCKS)
      .map((x) => x.c);
    mesh.visible = near.length > 0;
    if (near.length === 0) return;
    const origin = tangentToSurfaceLocal(near[0].cx * PLOT_CELL, near[0].cz * PLOT_CELL);
    mesh.geometry.dispose();
    mesh.geometry = pavingGeometry(near, origin);
    mesh.position.set(origin[0], origin[1], origin[2]);
  });

  return <group ref={groupRef}><primitive object={mesh} /></group>;
}
