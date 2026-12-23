/**
 * bake — many simple coloured shapes into a few meshes. The Raven is
 * several hundred plates, panels and fittings; baked, she costs the GPU a
 * handful of draw calls instead of hundreds.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type V3 = [number, number, number];

/** `metal` is anything lamplit indoors, `hull` the dark outside of the ship, `glow` a lamp or a lit screen. */
export type Finish = 'metal' | 'hull' | 'glow';

export interface Part {
  shape: THREE.BufferGeometry;
  colour: string;
  at?: V3;
  turn?: V3;
  scale?: V3;
  finish?: Finish;
}

export const box = (size: V3, colour: string, at?: V3, turn?: V3, finish?: Finish): Part => ({
  shape: new THREE.BoxGeometry(...size), colour, at, turn, finish,
});
export const ball = (r: number, colour: string, at?: V3, scale?: V3, finish?: Finish): Part => ({
  shape: new THREE.SphereGeometry(r, 14, 10), colour, at, scale, finish,
});
export const tube = (top: number, bottom: number, height: number, colour: string, at?: V3, turn?: V3, finish?: Finish): Part => ({
  shape: new THREE.CylinderGeometry(top, bottom, height, 14), colour, at, turn, finish,
});

/** Move, turn and scale a group of parts as one. */
export function place(parts: Part[], at: V3, turnY = 0, scale = 1): Part[] {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...at),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turnY),
    new THREE.Vector3(scale, scale, scale),
  );
  return parts.map((p) => ({ shape: shaped(p).applyMatrix4(m), colour: p.colour, finish: p.finish }));
}

function shaped(p: Part): THREE.BufferGeometry {
  const g = p.shape.index ? p.shape.toNonIndexed() : p.shape;
  g.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(...(p.at ?? [0, 0, 0])),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...(p.turn ?? [0, 0, 0]))),
    new THREE.Vector3(...(p.scale ?? [1, 1, 1])),
  ));
  return g;
}

/** How much light a face gets from lamps overhead, by which way it looks: floors most, undersides least. */
function overhead(nx: number, ny: number, nz: number): number {
  return 0.74 + 0.26 * ny + 0.1 * Math.abs(nz) - 0.06 * Math.abs(nx);
}

/** One geometry with a colour on every corner, or null when there is nothing to draw. */
export function bake(parts: Part[]): THREE.BufferGeometry | null {
  if (!parts.length) return null;
  const colour = new THREE.Color();
  const shapes = parts.map((p) => {
    const g = shaped(p);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    const n = g.getAttribute('position').count;
    const c = new Float32Array(n * 3);
    colour.set(p.colour);
    const normal = g.getAttribute('normal');
    for (let i = 0; i < n; i++) {
      const light = p.finish === 'glow' ? 1 : overhead(normal.getX(i), normal.getY(i), normal.getZ(i));
      c[i * 3] = colour.r * light;
      c[i * 3 + 1] = colour.g * light;
      c[i * 3 + 2] = colour.b * light;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  });
  const merged = mergeGeometries(shapes);
  shapes.forEach((g) => g.dispose());
  return merged;
}

/** A skin stretched over rings: `rings` run bow to stern, each the same number of points. */
export function loft(rings: V3[][]): THREE.BufferGeometry {
  const pos: number[] = [];
  const tri = (a: V3, b: V3, c: V3) => pos.push(...a, ...b, ...c);
  for (let i = 0; i + 1 < rings.length; i++) {
    const a = rings[i];
    const b = rings[i + 1];
    for (let j = 0; j < a.length; j++) {
      const k = (j + 1) % a.length;
      tri(a[j], b[j], a[k]);
      tri(a[k], b[j], b[k]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
