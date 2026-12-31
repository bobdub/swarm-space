import * as THREE from 'three';
import { EARTH_RADIUS } from './earth';
import { DRAGON_MOUNTAIN_BASE_M, dragonHabitat } from './dragons';
import { getTerrainGrid, terrainHitAt } from './terrainMesh';
import { POND_RIM_M } from './nature/pond';
import { getPondCarve, pondBowlWeight, pondGroundAt, pondNormal } from './nature/pondCarve';
import { EMBER_GRID, STEP_M, emberWater } from './emberIsle/emberWater';
import { EMBER_ISLE_CENTRE } from './emberIsle/emberIsleSite';
import { EMBER_ISLE_NORTH, EMBER_ISLE_RIGHT, emberIsleNormal } from './emberIsle/emberIslePlan';
import { carvedGroundAt, getCraterCarve } from './craterCarve';
import { getVolcanoOrgan, SHARED_VOLCANO_ANCHOR_ID, sampleVolcanoElevation } from './volcanoOrgan';
import { sampleContinents } from './surfaceProfile';

/**
 * Earth geometry built from the baked terrain grid: a SphereGeometry
 * layout (same vertex order and triangle split as three.js) whose vertices
 * are already displaced to the heights physics walks on.
 */
export function buildTerrainGeometry(): THREE.BufferGeometry {
  const g = getTerrainGrid();
  const geom = new THREE.SphereGeometry(EARTH_RADIUS, g.W, g.H);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const continents = new Float32Array(count);
  const volcano = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const r = EARTH_RADIUS + g.lift[i];
    pos.setXYZ(i, g.dirs[i * 3] * r, g.dirs[i * 3 + 1] * r, g.dirs[i * 3 + 2] * r);
    continents[i] = g.continents[i];
    volcano[i] = g.volcano[i];
  }
  pos.needsUpdate = true;
  geom.setAttribute('aContinents', new THREE.BufferAttribute(continents, 1));
  geom.setAttribute('aVolcano', new THREE.BufferAttribute(volcano, 1));
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

/** The copy lies this far over the ground (m); `DragonLayer` also draws it nearer in depth. */
const SKIN_M = 0.4;

/**
 * The dragons' mountain: the Earth mesh's own triangles there, taken out as a mesh
 * of their own. Its top stands above the drawn air, whose shell would hide it by
 * day, so `DragonLayer` draws these once more after the sky.
 */
export function buildDragonMountainGeometry(): THREE.BufferGeometry {
  const g = getTerrainGrid();
  const pole = dragonHabitat();
  const rings = Math.ceil((DRAGON_MOUNTAIN_BASE_M / EARTH_RADIUS / Math.PI) * g.H);
  const south = pole[1] < 0;
  const first = south ? g.H - rings : 0;
  const pos = new Float32Array((rings + 1) * (g.W + 1) * 3);
  const idx: number[] = [];
  const id = (ring: number, ix: number) => ring * (g.W + 1) + ix;
  for (let ring = 0; ring <= rings; ring++) for (let ix = 0; ix <= g.W; ix++) {
    const from = (first + ring) * (g.W + 1) + ix;
    const r = EARTH_RADIUS + g.lift[from] + SKIN_M;
    for (let k = 0; k < 3; k++) pos[id(ring, ix) * 3 + k] = g.dirs[from * 3 + k] * r - pole[k] * EARTH_RADIUS;
    if (ring === rings || ix === g.W) continue;
    // Split as three.js splits a sphere; the pole's own ring has one triangle a segment.
    const [a, b, c, d] = [id(ring, ix + 1), id(ring, ix), id(ring + 1, ix), id(ring + 1, ix + 1)];
    if (first + ring !== 0) idx.push(a, b, d);
    if (first + ring !== g.H - 1) idx.push(b, c, d);
  }
  // Only what is dry: the sea covers the rest.
  const lift = (i: number) => g.lift[first * (g.W + 1) + i];
  const dry: number[] = [];
  for (let i = 0; i < idx.length; i += 3) if (Math.min(lift(idx[i]), lift(idx[i + 1]), lift(idx[i + 2])) > 1) dry.push(idx[i], idx[i + 1], idx[i + 2]);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setIndex(dry);
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

/** Rings across the crater bowl, neck to rim (≈0.55 m apart). */
export const CRATER_PATCH_RINGS = 40;
/** Segments around the crater; the conduit sleeve uses the same count so
 *  its top ring meets the bowl's neck vertex for vertex. */
export const CRATER_PATCH_SEGMENTS = 96;

/**
 * The carved summit crater (`craterCarve.ts`) as Earth-local geometry, with
 * the same attributes as the Earth mesh so it is drawn by the same shader.
 * An annulus from the vent's neck to the rim; the vent itself is open (the
 * conduit sleeve continues it downward). Ring vertex k sits at angle
 * φ = 2πk/S about the vent, measured like three.js LatheGeometry in the
 * crater frame (+y along the vent normal): (sin φ, 0, cos φ).
 */
export function buildCraterPatchGeometry(): THREE.BufferGeometry {
  const k = getCraterCarve();
  const organ = getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID);
  const n = new THREE.Vector3(...k.center);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
  const ex = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const ez = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const R = CRATER_PATCH_RINGS;
  const S = CRATER_PATCH_SEGMENTS;
  const positions = new Float32Array((R + 1) * S * 3);
  const continents = new Float32Array((R + 1) * S);
  const volcano = new Float32Array((R + 1) * S);
  const t = new THREE.Vector3();
  let i = 0;
  for (let r = 0; r <= R; r++) {
    const s = k.neckR + ((k.rimR - k.neckR) * r) / R;
    const ang = s / EARTH_RADIUS;
    for (let j = 0; j < S; j++, i++) {
      const phi = (j / S) * Math.PI * 2;
      t.copy(ex).multiplyScalar(Math.sin(phi)).addScaledVector(ez, Math.cos(phi));
      const d: [number, number, number] = [
        n.x * Math.cos(ang) + t.x * Math.sin(ang),
        n.y * Math.cos(ang) + t.y * Math.sin(ang),
        n.z * Math.cos(ang) + t.z * Math.sin(ang),
      ];
      // The neck ring is exactly the floor level; the rim ring is exactly
      // the baked Earth surface it hands over to.
      const e = r === 0 ? k.floorElev : carvedGroundAt(d);
      const rad = EARTH_RADIUS + e;
      positions[i * 3] = d[0] * rad;
      positions[i * 3 + 1] = d[1] * rad;
      positions[i * 3 + 2] = d[2] * rad;
      continents[i] = sampleContinents(d);
      volcano[i] = sampleVolcanoElevation(organ, d);
    }
  }
  const index: number[] = [];
  for (let r = 0; r < R; r++) {
    const a0 = r * S;
    const b0 = (r + 1) * S;
    for (let j = 0; j < S; j++) {
      const j1 = (j + 1) % S;
      // Wound to face outward (up the vent normal), like the Earth mesh.
      index.push(a0 + j, b0 + j, a0 + j1, a0 + j1, b0 + j, b0 + j1);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('aContinents', new THREE.BufferAttribute(continents, 1));
  geom.setAttribute('aVolcano', new THREE.BufferAttribute(volcano, 1));
  geom.setIndex(index);
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

/** Rings from the pond's centre to its rim (≈ 0.28 m apart), and segments round it. */
export const POND_PATCH_RINGS = 24;
export const POND_PATCH_SEGMENTS = 72;

/**
 * The pond's carved bed and bank (`nature/pondCarve.ts`) as Earth-local
 * geometry with the Earth mesh's attributes, so the same shader draws it.
 * `earth` is the drawn Earth mesh: the rim takes its interpolated corners
 * (height, normal, land values), so the meadow runs into the bank unseen.
 */
export function buildPondPatchGeometry(earth: THREE.BufferGeometry): THREE.BufferGeometry {
  const k = getPondCarve();
  const R = POND_PATCH_RINGS;
  const S = POND_PATCH_SEGMENTS;
  const count = 1 + R * S;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const continents = new Float32Array(count);
  const volcano = new Float32Array(count);
  const at = {
    normal: earth.getAttribute('normal'),
    continents: earth.getAttribute('aContinents'),
    volcano: earth.getAttribute('aVolcano'),
  };
  const right = new THREE.Vector3(...k.right);
  const forward = new THREE.Vector3(...k.forward);
  const n = new THREE.Vector3();
  const corner = new THREE.Vector3();

  const put = (i: number, s: number, phi: number) => {
    const c = Math.cos(phi), sn = Math.sin(phi);
    const d = pondNormal(k, c * s, sn * s);
    const hit = terrainHitAt(d)!;
    const baked = hit.t - EARTH_RADIUS;
    const r = EARTH_RADIUS + (pondGroundAt(d) ?? baked);
    positions.set([d[0] * r, d[1] * r, d[2] * r], i * 3);
    n.set(0, 0, 0);
    hit.ids.forEach((id, j) => {
      const w = hit.weights[j];
      n.addScaledVector(corner.fromBufferAttribute(at.normal, id), w);
      continents[i] += w * at.continents.getX(id);
      volcano[i] += w * at.volcano.getX(id);
    });
    // The meadow's own normal, tilted by the slope of the hollow.
    const h = 0.05;
    const slope = ((k.floor - baked) * (pondBowlWeight(s + h) - pondBowlWeight(Math.max(0, s - h)))) / (2 * h);
    n.normalize().addScaledVector(right, -slope * c).addScaledVector(forward, -slope * sn).normalize();
    normals.set([n.x, n.y, n.z], i * 3);
  };

  put(0, 0, 0);
  for (let ring = 1; ring <= R; ring++) {
    for (let j = 0; j < S; j++) put(1 + (ring - 1) * S + j, (POND_RIM_M * ring) / R, (j / S) * Math.PI * 2);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('aContinents', new THREE.BufferAttribute(continents, 1));
  geom.setAttribute('aVolcano', new THREE.BufferAttribute(volcano, 1));
  geom.setIndex(discIndex(R, S, outwardDisc(k)));
  geom.computeBoundingSphere();
  return geom;
}

/** Whether counting round from `right` to `forward` runs anticlockwise seen from above. */
function outwardDisc(k: { center: number[]; right: number[]; forward: number[] }): boolean {
  const [a, b, c] = [k.right, k.forward, k.center];
  return (a[1] * b[2] - a[2] * b[1]) * c[0] + (a[2] * b[0] - a[0] * b[2]) * c[1] + (a[0] * b[1] - a[1] * b[0]) * c[2] > 0;
}

/** Triangles of a disc: vertex 0 in the middle, then `rings` rings of `segments`, facing up. */
function discIndex(rings: number, segments: number, anticlockwise: boolean): number[] {
  const index: number[] = [];
  const tri = (a: number, b: number, c: number) => { index.push(a, ...(anticlockwise ? [b, c] : [c, b])); };
  for (let j = 0; j < segments; j++) {
    const j1 = (j + 1) % segments;
    tri(0, 1 + j, 1 + j1);
    for (let r = 0; r < rings - 1; r++) {
      const a = 1 + r * segments;
      const b = a + segments;
      tri(a + j, b + j, a + j1);
      tri(a + j1, b + j, b + j1);
    }
  }
  return index;
}

/**
 * The pond's water surface, in the same Earth-local frame: level, and
 * ending just inside the bank all the way round, so no edge of it shows.
 */
export function buildPondSurfaceGeometry(): THREE.BufferGeometry {
  const k = getPondCarve();
  const S = POND_PATCH_SEGMENTS;
  const RINGS = 6;
  const r = EARTH_RADIUS + k.level;
  const positions = new Float32Array((1 + RINGS * S) * 3);
  const put = (i: number, s: number, phi: number) => {
    const d = pondNormal(k, Math.cos(phi) * s, Math.sin(phi) * s);
    positions.set([d[0] * r, d[1] * r, d[2] * r], i * 3);
  };
  put(0, 0, 0);
  for (let j = 0; j < S; j++) {
    const phi = (j / S) * Math.PI * 2;
    // Where the bank comes up through the water on this bearing.
    let wet = 0, dry = POND_RIM_M;
    for (let i = 0; i < 24; i++) {
      const mid = (wet + dry) / 2;
      const ground = pondGroundAt(pondNormal(k, Math.cos(phi) * mid, Math.sin(phi) * mid));
      if (ground !== null && ground < k.level) wet = mid; else dry = mid;
    }
    const shore = Math.min(POND_RIM_M, dry + 0.06);
    for (let ring = 1; ring <= RINGS; ring++) put(1 + (ring - 1) * S + j, (shore * ring) / RINGS, phi);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(discIndex(RINGS, S, outwardDisc(k)));
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

/** The grid squares of Ember's Brew's water that `keep` wants, as triangles facing up over the nodes they need. */
function emberSquares(keep: (ids: readonly number[]) => boolean): { nodes: number[]; index: number[] } {
  const { index: grid } = emberWater();
  const nodes: number[] = [], index: number[] = [];
  const known = new Map<number, number>();
  const id = (node: number) => {
    let at = known.get(node);
    if (at === undefined) { known.set(node, at = nodes.length); nodes.push(node); }
    return at;
  };
  // East then north is anticlockwise from above when east × north points up.
  const [r, f, u] = [EMBER_ISLE_RIGHT, EMBER_ISLE_NORTH, EMBER_ISLE_CENTRE].map((v) => new THREE.Vector3(...v));
  const ccw = r.cross(f).dot(u) > 0;
  const tri = (a: number, b: number, c: number) => index.push(id(a), id(ccw ? b : c), id(ccw ? c : b));
  for (let j = 0; j < EMBER_GRID - 1; j++) for (let i = 0; i < EMBER_GRID - 1; i++) {
    const at = j * EMBER_GRID + i;
    const [a, b, c, d] = [grid[at], grid[at + 1], grid[at + EMBER_GRID], grid[at + EMBER_GRID + 1]];
    if (a < 0 || b < 0 || c < 0 || d < 0 || !keep([a, b, c, d])) continue;
    tri(a, b, c);
    tri(d, c, b);
  }
  return { nodes, index };
}

/**
 * The beds and banks of the lake and rivers on Ember's Brew
 * (`emberIsle/emberWater.ts`), with the Earth mesh's attributes and the depth
 * of water over each corner (`aWater`, m). Earth-local, like `pondCarve`'s.
 */
export function buildEmberBedGeometry(earth: THREE.BufferGeometry): THREE.BufferGeometry {
  const w = emberWater();
  const { nodes, index } = emberSquares((ids) => ids.some((i) => w.weight[i] > 0));
  const count = nodes.length;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  const continents = new Float32Array(count), volcano = new Float32Array(count), depth = new Float32Array(count);
  const at = { normal: earth.getAttribute('normal'), continents: earth.getAttribute('aContinents'), volcano: earth.getAttribute('aVolcano') };
  const right = new THREE.Vector3(...EMBER_ISLE_RIGHT), north = new THREE.Vector3(...EMBER_ISLE_NORTH);
  const n = new THREE.Vector3(), corner = new THREE.Vector3();
  const half = (EMBER_GRID - 1) / 2;
  const cutAt = (x: number, z: number, di: number, dj: number) => {
    const k = w.index[(Math.round(z / STEP_M) + half + dj) * EMBER_GRID + Math.round(x / STEP_M) + half + di];
    return k < 0 ? 0 : w.ground[k] - w.baked[k];
  };
  nodes.forEach((node, i) => {
    const [x, z] = [w.x[node], w.z[node]];
    const d = emberIsleNormal(x, z);
    const r = EARTH_RADIUS + w.ground[node];
    positions.set([d[0] * r, d[1] * r, d[2] * r], i * 3);
    const hit = terrainHitAt(d)!;
    n.set(0, 0, 0);
    hit.ids.forEach((id, j) => {
      const share = hit.weights[j];
      n.addScaledVector(corner.fromBufferAttribute(at.normal, id), share);
      continents[i] += share * at.continents.getX(id);
      volcano[i] += share * at.volcano.getX(id);
    });
    n.normalize()
      .addScaledVector(right, (cutAt(x, z, -1, 0) - cutAt(x, z, 1, 0)) / (2 * STEP_M))
      .addScaledVector(north, (cutAt(x, z, 0, -1) - cutAt(x, z, 0, 1)) / (2 * STEP_M)).normalize();
    normals.set([n.x, n.y, n.z], i * 3);
    depth[i] = w.weight[node] > 0 ? w.level[node] - w.ground[node] : -1;
  });
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('aContinents', new THREE.BufferAttribute(continents, 1));
  geom.setAttribute('aVolcano', new THREE.BufferAttribute(volcano, 1));
  geom.setAttribute('aWater', new THREE.BufferAttribute(depth, 1));
  geom.setIndex(index);
  geom.computeBoundingSphere();
  return geom;
}

/** The surface of that water. It runs on under the bank, which hides its edge. */
export function buildEmberSurfaceGeometry(): THREE.BufferGeometry {
  const w = emberWater();
  const { nodes, index } = emberSquares((ids) => ids.some((i) => w.level[i] > w.ground[i]) && ids.every((i) => w.weight[i] > 0 || w.baked[i] > w.level[i]));
  const positions = new Float32Array(nodes.length * 3);
  nodes.forEach((node, i) => {
    const d = emberIsleNormal(w.x[node], w.z[node]), r = EARTH_RADIUS + w.level[node];
    positions.set([d[0] * r, d[1] * r, d[2] * r], i * 3);
  });
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(index);
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

/** Where the Earth mesh is cut open for it: 1 well inside a bank, 0 outside, a texel a grid square. */
export function buildEmberWaterMask(): THREE.DataTexture {
  const w = emberWater();
  const data = new Uint8Array(EMBER_GRID * EMBER_GRID);
  w.index.forEach((node, i) => { if (node >= 0) data[i] = Math.round(255 * Math.min(1, w.weight[node] * 20)); });
  const mask = new THREE.DataTexture(data, EMBER_GRID, EMBER_GRID, THREE.RedFormat);
  mask.minFilter = mask.magFilter = THREE.LinearFilter;
  mask.unpackAlignment = 1;
  mask.needsUpdate = true;
  return mask;
}
