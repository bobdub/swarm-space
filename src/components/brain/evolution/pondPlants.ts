/**
 * The village pond's water plants: water lilies, cattails and waterweed.
 *
 * Which of them a body is comes from `evolution/pondHabit.ts`; its bloom's
 * colour, its size and its number of leaves are inherited. Drawn by
 * `lifeDrawing.ts` with fixed instanced meshes of its own. The water tints what is under it (`submerge`).
 */
import * as THREE from 'three';
import { sendInstances } from '@/components/brain/instanceUpload';
import { submerge } from '@/components/brain/sea/underwaterBinding';
import { MAX_CELLS } from '@/lib/brain/evolution/constants';
import {
  PAD_REACH_M, padRadius, placeShare, pondHabit, pondPlantHeight,
} from '@/lib/brain/evolution/pondHabit';

const MAX_PADS = 7;
const MAX_BLADES = 14;
/** Two rings of petals. */
const OUTER_PETALS = 9;
const INNER_PETALS = 6;
const GOLDEN = 2.399963;

export interface PondPlant {
  /** Where it stands on the bed, Earth-local (m), and the pond's frame. */
  foot: THREE.Vector3;
  frame: THREE.Quaternion;
  /** The same place on the pond's plane, in the frame's own x and z (m from the pond's middle). */
  x: number;
  z: number;
  /** Its colony's own coordinates, from which its habit and its small differences follow. */
  cx: number;
  cz: number;
  /** Water over the foot (m). */
  water: number;
  /** Trophic axis: 1 makes all its food, 0 absorbs it all. */
  makes: number;
  /** How far it has grown, in [0, 1]. */
  grown: number;
  /** Inherited, in [0, 1]. */
  spread: number;
  neck: number;
  leaves: number;
  pattern: number;
  own: THREE.Color;
  mark: THREE.Color;
}

/** A round leaf of radius 1 with the lily's notch, a little raised at the rim. */
function padGeometry(): THREE.BufferGeometry {
  const seg = 26, gap = 0.2;
  const pos: number[] = [0, 0, 0];
  const index: number[] = [];
  for (const [r, y] of [[0.88, 0], [1, 0.05]]) {
    for (let i = 0; i <= seg; i++) {
      const a = gap + (i / seg) * (Math.PI * 2 - 2 * gap);
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
    }
  }
  for (let i = 1; i <= seg; i++) {
    const o = i + seg + 1;
    index.push(0, i + 1, i, i, i + 1, o + 1, i, o + 1, o);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** A strap leaf one unit tall and wide, its foot at the origin, bending one unit along +Z at its tip. */
function bladeGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, 1, 8);
  g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setX(i, p.getX(i) * (y > 0.6 ? 1 - ((y - 0.6) / 0.4) ** 2 * 0.95 : 0.75 + 0.42 * y));
    p.setZ(i, y * y);
  }
  g.computeVertexNormals();
  return g;
}

/** A pointed, cupped petal one unit long, its foot at the origin, lying along +Y. */
function petalGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, 2, 6);
  g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), side = p.getX(i) * 2;
    p.setX(i, side * 0.5 * Math.sin(Math.PI * Math.min(0.98, 0.12 + 0.86 * y)));
    p.setZ(i, 0.1 * side * side + 0.12 * y * y);
  }
  g.computeVertexNormals();
  return g;
}

/** `underWater`: seen through the pond's water, as they are in the world. */
export function makePondPlants(underWater = true) {
  const time = { value: 0 };
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 7);
  cylinder.translate(0, 0.5, 0);
  /**
   * Thin leaves let some light through (`glow`), so their far side is never
   * black. A strap sways from the foot up, each in its own time.
   */
  const material = (roughness: number, glow = 0, sways = false) => {
    const mat = new THREE.MeshStandardMaterial({ roughness, side: glow ? THREE.DoubleSide : THREE.FrontSide });
    if (!glow) return mat;
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          #if NUM_HEMI_LIGHTS > 0
            totalEmissiveRadiance += diffuseColor.rgb * dot(hemisphereLights[0].skyColor, vec3(0.333)) * ${glow.toFixed(2)};
          #endif`);
      if (!sways) return;
      shader.uniforms.uPlantTime = time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uPlantTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.z *= 1.0 + 0.7 * sin(uPlantTime * 0.9 + dot(instanceMatrix[3].xyz, vec3(2.1, 1.3, 1.7)) + position.y * 2.5);`);
    };
    mat.customProgramCacheKey = () => `pond-leaf-${glow}-${sways}`;
    return mat;
  };

  const make = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
    if (underWater) submerge(mat);
    const m = new THREE.InstancedMesh(geo, mat, count);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    return m;
  };
  const pad = make(padGeometry(), material(0.45, 0.15), MAX_CELLS * MAX_PADS);
  const blade = make(bladeGeometry(), material(0.7, 0.3, true), MAX_CELLS * MAX_BLADES);
  const petal = make(petalGeometry(), material(0.5, 0.6), MAX_CELLS * (OUTER_PETALS + INNER_PETALS));
  // Stalks, a cattail's brown heads and a lily's yellow middle.
  const stalk = make(cylinder, material(0.75), MAX_CELLS * (MAX_PADS + 1));
  const all: THREE.InstancedMesh[] = [pad, blade, petal, stalk];
  const used = new Map(all.map((m) => [m, 0]));

  const group = new THREE.Group();
  group.add(...all);

  const at = new THREE.Vector3(), size = new THREE.Vector3(), q = new THREE.Quaternion(), m4 = new THREE.Matrix4();
  const turn = new THREE.Quaternion(), tilt = new THREE.Quaternion(), dir = new THREE.Vector3();
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
  const leaf = new THREE.Color(), tone = new THREE.Color(), bloom = new THREE.Color();
  const BROWN = new THREE.Color('#5b3416'), WHITE = new THREE.Color('#fff6f2'), YOLK = new THREE.Color('#f5b81f');

  const put = (
    mesh: THREE.InstancedMesh, p: PondPlant, x: number, y: number, z: number, sx: number, sy: number, sz: number,
    color: THREE.Color, rot?: THREE.Quaternion,
  ) => {
    const i = used.get(mesh)!;
    if (i >= mesh.instanceMatrix.count) return;
    used.set(mesh, i + 1);
    at.set(x, y, z).applyQuaternion(p.frame).add(p.foot);
    q.copy(p.frame);
    if (rot) q.multiply(rot);
    mesh.setMatrixAt(i, m4.compose(at, q, size.set(sx, sy, sz)));
    mesh.setColorAt(i, color);
  };
  /** Turned `yaw` about the stem, then leaning `lean` from upright. */
  const facing = (yaw: number, lean: number) =>
    turn.setFromAxisAngle(Y, yaw).multiply(tilt.setFromAxisAngle(X, lean));

  function lily(p: PondPlant, turnAt: number, tall: number) {
    const pads = 4 + Math.min(MAX_PADS - 4, Math.floor(p.leaves * 4));
    const R = padRadius(p.spread) * (0.25 + 0.75 * p.grown);
    leaf.setHSL(0.29, 0.62, 0.26).lerp(p.own, 0.06);
    for (let l = 0; l < pads; l++) {
      const a = turnAt + l * GOLDEN;
      const r = R * (0.78 + 0.24 * placeShare(p.cx, p.cz, l + 1));
      const out = R * (1.15 + 0.22 * l);
      let x = Math.cos(a) * out, z = Math.sin(a) * out;
      // Pads never lie on the bank.
      const far = Math.hypot(p.x + x, p.z + z), most = PAD_REACH_M - r;
      if (far > most) { x += (p.x + x) * (most / far - 1); z += (p.z + z) * (most / far - 1); }
      const y = tall + 0.012 + 0.004 * l + 0.012 * placeShare(p.cx, p.cz, 20);
      tone.copy(leaf).multiplyScalar(0.8 + 0.5 * placeShare(p.cx, p.cz, l + 9));
      put(pad, p, x, y, z, r, r, r, tone, facing(a * 1.7, 0));
      // Its own stalk, up from the root.
      const len = Math.hypot(x, y, z);
      put(stalk, p, 0, 0, 0, 0.011, len, 0.011, leaf, turn.setFromUnitVectors(Y, dir.set(x / len, y / len, z / len)));
    }
    // The bloom opens once the plant has grown; one plant in four only has a bud.
    const open = Math.max(0, p.grown * 2 - 1) * (placeShare(p.cx, p.cz, 30) < 0.75 ? 1 : 0.25);
    const long = R * (0.55 + 0.2 * p.pattern) * (0.5 + 0.5 * open);
    const y = tall + 0.035;
    bloom.copy(p.own).lerp(WHITE, 0.45);
    put(stalk, p, 0, 0, 0, 0.013, y, 0.013, leaf);
    for (let s = 0; s < OUTER_PETALS; s++) {
      put(petal, p, 0, y, 0, long * 0.42, long, long, bloom, facing(turnAt + (s * Math.PI * 2) / OUTER_PETALS, 0.15 + 1.05 * open));
    }
    if (p.pattern > 0.35) bloom.lerp(p.mark, 0.35);
    for (let s = 0; s < INNER_PETALS; s++) {
      put(petal, p, 0, y + 0.01, 0, long * 0.38, long * 0.85, long * 0.85, bloom, facing(turnAt + 0.3 + (s * Math.PI * 2) / INNER_PETALS, 0.1 + 0.55 * open));
    }
    put(stalk, p, 0, y, 0, long * 0.16, long * 0.3, long * 0.16, YOLK);
  }

  function cattail(p: PondPlant, turnAt: number, tall: number) {
    const blades = 7 + Math.floor(p.leaves * 5);
    leaf.setHSL(0.25, 0.5, 0.3).lerp(p.own, 0.06);
    for (let l = 0; l < blades; l++) {
      const a = turnAt + l * GOLDEN, u = placeShare(p.cx, p.cz, l + 1);
      const r = 0.05 + 0.1 * u, h = tall * (0.72 + 0.3 * u);
      tone.copy(leaf).multiplyScalar(0.8 + 0.45 * placeShare(p.cx, p.cz, l + 40));
      put(blade, p, Math.sin(a) * r, 0, Math.cos(a) * r, 0.045 + 0.02 * p.spread, h, h * (0.1 + 0.16 * u), tone, facing(a, 0.03));
    }
    const heads = 2 + (p.neck > 0.4 ? 1 : 0);
    bloom.copy(BROWN).lerp(p.own, 0.08);
    for (let s = 0; s < heads; s++) {
      const a = turnAt + 1 + s * GOLDEN, h = tall * (0.96 - 0.13 * s);
      const x = Math.sin(a) * 0.08, z = Math.cos(a) * 0.08, head = 0.2 * p.grown;
      const rot = facing(a, 0.05);
      put(stalk, p, x, 0, z, 0.011, h, 0.011, leaf, rot);
      dir.set(0, h - head * 1.35, 0).applyQuaternion(rot);
      put(stalk, p, x + dir.x, dir.y, z + dir.z, 0.032, head, 0.032, bloom, rot);
    }
  }

  function weed(p: PondPlant, turnAt: number, tall: number) {
    const ribbons = 8 + Math.min(MAX_BLADES - 8, Math.floor(p.leaves * 7));
    leaf.setHSL(0.27, 0.6, 0.34).lerp(p.own, 0.1);
    for (let l = 0; l < ribbons; l++) {
      const a = turnAt + l * GOLDEN, u = placeShare(p.cx, p.cz, l + 1);
      const r = 0.04 + 0.16 * u, h = tall * (0.55 + 0.45 * placeShare(p.cx, p.cz, l + 40));
      tone.copy(leaf).multiplyScalar(0.75 + 0.6 * u);
      put(blade, p, Math.sin(a) * r, 0, Math.cos(a) * r, 0.05 + 0.03 * p.spread, h, h * (0.16 + 0.2 * u), tone, facing(a, 0.05));
    }
  }

  return {
    group,
    meshes: all,
    /** Sways them. They stand still otherwise, so `begin` and `end` need not run each frame. */
    tick(t: number) { time.value = t % 100000; },
    begin() {
      for (const m of all) used.set(m, 0);
    },
    add(p: PondPlant) {
      const habit = pondHabit(p.water, p.makes, p.cx, p.cz);
      const tall = pondPlantHeight(habit, p.water, p.neck, p.grown);
      const turnAt = placeShare(p.cx, p.cz, 50) * Math.PI * 2;
      if (habit === 'lily') lily(p, turnAt, tall);
      else if (habit === 'cattail') cattail(p, turnAt, tall);
      else weed(p, turnAt, tall);
    },
    end() {
      for (const m of all) {
        sendInstances(m, used.get(m)!);
      }
    },
    hide() { for (const m of all) m.count = 0; },
    dispose() {
      for (const m of all) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); }
    },
  };
}
