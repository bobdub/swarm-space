/**
 * CellLifeLayer — the living cell colonies of the ocean nurseries.
 *
 * Which cells exist, and everything about them, comes from the pure
 * evolutionary kernel (`lib/brain/evolution`) on the shared Earth clock,
 * so every peer has the same colonies and nothing is sent. This layer only
 * realises the nurseries near the viewer and draws them: every shape,
 * colour, opacity and motion is a continuous function of a cell's
 * phenotype, there is no mesh per species. Real cells are micrometres
 * across, so they are drawn magnified. No text is shown about them.
 *
 * The manifold-stress governor decides how much this device does: a live
 * call or a struggling browser reduces the work and the drawing here, a
 * hidden tab stops it, and none of them changes the cells themselves.
 *
 * On the shores the same bodies walk: a head, eyes, legs, snout, horns, ears,
 * spines, spots and colour are drawn from the looks they inherit
 * (`evolution/traits.ts`), each a continuous size, never a mesh per species.
 *
 * In the meadows bodies are rooted: a stalk, with leaves as far as it makes its
 * own food and a cap as far as it absorbs it, so plant and mushroom are two ends
 * of one shape. In the village pond they stand on its bed under water: the more
 * buoyant a body, the nearer its stalk comes to the surface, and there its
 * leaves lie flat as pads.
 *
 * What the player has gathered or caught (`lib/world/evolvedHarvest.ts`) is left
 * out, and dragon-kin that hunt the player are drawn off their usual spot; both on
 * this device only.
 *
 * Five instanced meshes with fixed buffers (bodies, small round parts, tails,
 * legs, spikes); no per-cell React objects and nothing allocated per cell while
 * drawing. Far from every nursery the meshes draw nothing.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { EARTH_RADIUS, getEarthPose, getEarthPoseTime, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { pondDepthAt } from '@/lib/brain/nature/pondCarve';
import { isGroundCleared } from '@/lib/brain/nature/clearedGround';
import { renderGovernor } from '@/lib/brain/renderGovernor';
import { DISPLAY_MAX_M, DISPLAY_MIN_M, MAX_DRAWN, SPROUT_TICKS, TICK_SECONDS, VIEW_M } from '@/lib/brain/evolution/constants';
import {
  TRAITS, T_EARS, T_EYE_HUE, T_EYE_SIZE, T_HORNS, T_HUE, T_LEG_LENGTH, T_LEG_PAIRS, T_LIGHTNESS, T_NECK, T_PATTERN, T_PATTERN_HUE,
  T_SATURATION, T_SNOUT, T_SPINES, T_TAIL, eyeCount, legPairs,
} from '@/lib/brain/evolution/traits';
import { lifeClockAt } from '@/lib/brain/evolution/lifecycle';
import {
  D_CHEM, D_DENSITY, D_EFIS, D_HET, D_LIGHT, D_PHENO, D_RADIUS, DERIVED, liftOf,
} from '@/lib/brain/evolution/model';
import { arcM, getNurseries, type Nursery } from '@/lib/brain/evolution/nurseries';
import { getMeadows, getShores, lifeSitesNear } from '@/lib/brain/evolution/shore';
import { LIFE_BUDGETS, LifeRuntime, StressGovernor, type LifeLevel, type Realized } from '@/lib/brain/evolution/runtime';
import { followLife, isTaken, leanOf, publishLife, stepHunt } from '@/lib/world/evolvedHarvest';
import { readStressInputs } from '@/lib/brain/evolution/stressProbes';

/** Lobes a clustered body may show besides itself. */
const MAX_LOBES = 3;
const MAX_BODIES = MAX_DRAWN * (1 + MAX_LOBES);
/** Most legs, small round parts (nucleus, eyes, pupils, spots) and spikes one body shows. */
const MAX_LEGS = 8;
const MAX_DOTS = 18;
const MAX_SPIKES = 10;
/** Metres walked per full stride, as a multiple of leg length. */
const STRIDE_PER_LEG = 2.4;
/** Most leaves on one stalk; with its thorns they fit in MAX_SPIKES. */
const MAX_LEAVES = 7;
/** Pads one floating plant lays on the water. */
const PADS = 5;
/** Seconds between health readings and nursery picks. */
const POLL_S = 0.5;

/** Displayed radius (m) of a cell from its mass axis and how full of energy it is. */
function displayRadius(mass: number, fullness: number): number {
  return (DISPLAY_MIN_M + (DISPLAY_MAX_M - DISPLAY_MIN_M) * Math.sqrt(mass)) * (0.8 + 0.3 * fullness);
}

/** 0 at `a`, 1 at `b`, smooth between. */
function ramp(a: number, b: number, v: number): number {
  const u = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

export function makeCellMeshes() {
  const sphere = new THREE.SphereGeometry(1, 14, 10);
  const cone = new THREE.ConeGeometry(0.22, 1, 5);
  // Tail: base at the origin, tip trailing along +Z.
  cone.rotateX(Math.PI / 2);
  cone.translate(0, 0, 0.5);

  // Leg: hip at the origin, hanging down one unit and tapering to the foot.
  const limb = new THREE.CylinderGeometry(1, 0.6, 1, 6);
  limb.translate(0, -0.5, 0);

  // Spike: base at the origin, pointing up; horns, ears, spines and snouts.
  const cusp = new THREE.ConeGeometry(1, 1, 7);
  cusp.translate(0, 0.5, 0);

  const opacity = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BODIES).fill(1), 1);
  opacity.setUsage(THREE.DynamicDrawUsage);
  sphere.setAttribute('aCellOpacity', opacity);

  // Membrane: translucent, with opacity per cell from its rigidity.
  const membrane = new THREE.MeshStandardMaterial({
    roughness: 0.35, metalness: 0, transparent: true, depthWrite: false, emissive: new THREE.Color('#0b1a14'),
  });
  membrane.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aCellOpacity;\nvarying float vCellOpacity;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCellOpacity = aCellOpacity;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vCellOpacity;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vCellOpacity;');
  };
  const make = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
    const m = new THREE.InstancedMesh(geo, mat, count);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    return m;
  };
  const nucleusGeo = new THREE.SphereGeometry(1, 8, 6);
  return {
    opacity,
    body: make(sphere, membrane, MAX_BODIES),
    nucleus: make(nucleusGeo, new THREE.MeshStandardMaterial({ roughness: 0.35 }), MAX_DRAWN * MAX_DOTS),
    tail: make(cone, new THREE.MeshStandardMaterial({ roughness: 0.5 }), MAX_DRAWN),
    leg: make(limb, new THREE.MeshStandardMaterial({ roughness: 0.7 }), MAX_DRAWN * MAX_LEGS),
    spike: make(cusp, new THREE.MeshStandardMaterial({ roughness: 0.55 }), MAX_DRAWN * MAX_SPIKES),
    dispose() {
      sphere.dispose(); cone.dispose(); limb.dispose(); cusp.dispose(); nucleusGeo.dispose();
      membrane.dispose();
      (this.nucleus.material as THREE.Material).dispose();
      (this.tail.material as THREE.Material).dispose();
      (this.leg.material as THREE.Material).dispose();
      (this.spike.material as THREE.Material).dispose();
    },
  };
}

/**
 * World-from-nursery rotation (Y up along the normal, X along e1), and
 * whether the frame's Z runs with the nursery's second tangent (+1) or
 * against it (−1).
 */
function nurseryFrame(n: Nursery): { q: THREE.Quaternion; sign: number } {
  const x = new THREE.Vector3(n.e1[0], n.e1[1], n.e1[2]);
  const y = new THREE.Vector3(n.home[0], n.home[1], n.home[2]);
  const z = new THREE.Vector3().crossVectors(x, y).normalize();
  x.crossVectors(y, z).normalize();
  const sign = z.x * n.e2[0] + z.y * n.e2[1] + z.z * n.e2[2] >= 0 ? 1 : -1;
  return { q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)), sign };
}

export function CellLifeLayer() {
  const { camera } = useThree();
  const earthRef = useRef<THREE.Group>(null);
  const meshes = useMemo(makeCellMeshes, []);
  const runtime = useMemo(() => new LifeRuntime(), []);
  const governor = useMemo(() => new StressGovernor(), []);
  const frames = useMemo(() => new Map<string, { q: THREE.Quaternion; sign: number }>(), []);
  const tmp = useMemo(() => ({
    p: new THREE.Vector3(), s: new THREE.Vector3(), q: new THREE.Quaternion(), spin: new THREE.Quaternion(), gait: new THREE.Quaternion(),
    m: new THREE.Matrix4(), c: new THREE.Color(), yAxis: new THREE.Vector3(0, 1, 0), xAxis: new THREE.Vector3(1, 0, 0),
    off: new THREE.Vector3(), zAxis: new THREE.Vector3(0, 0, 1),
    own: new THREE.Color(), dark: new THREE.Color(), mark: new THREE.Color(), iris: new THREE.Color(),
    white: new THREE.Color('#f4f1e8'), bone: new THREE.Color('#d9cfb4'),
  }), []);
  const state = useRef({ poll: Infinity, frame: 0, level: 0 as LifeLevel, near: [] as Nursery[], viewN: [0, 1, 0] as Vec3 });

  // Finding the nurseries reads a lot of terrain: do it when the browser is idle.
  const ready = useRef(false);
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const run = () => { try { getNurseries(); getShores(); getMeadows(); ready.current = true; } catch (err) { console.warn('[cell-life] nurseries unavailable', err); } };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(run, { timeout: 4000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(run, 800);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => () => {
    publishLife([], 0, 0, 0);
    runtime.release();
    meshes.dispose();
  }, [meshes, runtime]);

  const draw = useMemo(() => (list: Realized<Nursery>[], fraction: number, time: number, cap: number) => {
    let b = 0, k = 0, tl = 0, lg = 0, dt = 0, sp = 0;
    const { body, nucleus, tail, leg, spike, opacity } = meshes;
    for (const r of list) {
      if (!r.ready) continue;
      const n = r.nursery;
      let fr = frames.get(n.id);
      if (!fr) { fr = nurseryFrame(n); frames.set(n.id, fr); }
      const nq = fr.q;
      const sign = fr.sign;
      const land = n.env.land === true;
      const col = r.life.colony;
      const c = col.cells;
      for (let i = 0; i < col.count && k < cap; i++, k++) {
        if (isTaken(n.id, c.id[i])) continue;
        const o = i * DERIVED;
        const loc = c.derived[o + D_PHENO];
        const rigid = c.derived[o + D_PHENO + 2];
        const symb = c.derived[o + D_PHENO + 4];
        const mass = c.derived[o + D_PHENO + 5];
        const full = Math.min(1, c.energy[i] / c.derived[o + D_EFIS]);
        const rd = displayRadius(mass, full);
        const asleep = c.dormant[i] > 0;
        // Smooth the last tick's step, and let the cell bob and tumble.
        const back = 1 - fraction;
        const ph = c.phase[i] * Math.PI * 2;
        const wob = time * (0.35 + 0.9 * loc) + ph;
        const lean = leanOf(n.id, c.id[i]);
        const running = lean !== undefined && Math.hypot(lean.vx, lean.vz) > 0.1;
        /** Metres it covers per tick, and which way. */
        const mvx = running ? lean.vx * TICK_SECONDS : c.vx[i];
        const mvz = running ? lean.vz * TICK_SECONDS : c.vz[i];
        const x = c.x[i] - c.vx[i] * back + (lean?.x ?? 0) + (land ? 0 : 0.05 * Math.sin(wob * 0.7));
        const z = c.z[i] - c.vz[i] * back + (lean?.z ?? 0) + (land ? 0 : 0.05 * Math.cos(wob * 0.9));
        const depth = 0.25 + Math.min(1.1, Math.max(0, (c.derived[o + D_DENSITY] - 0.85) * 4)) + 0.06 * Math.sin(wob * 0.5);
        tmp.p.set(
          n.home[0] + (n.e1[0] * x + n.e2[0] * z) / EARTH_RADIUS,
          n.home[1] + (n.e1[1] * x + n.e2[1] * z) / EARTH_RADIUS,
          n.home[2] + (n.e1[2] * x + n.e2[2] * z) / EARTH_RADIUS,
        ).normalize();
        const tr = i * TRAITS;
        const look = c.traits;
        /** Water over a rooted body's foot (m); 0 on dry land. */
        let water = 0;
        const legLen = land ? rd * (0.45 + 1.3 * look[tr + T_LEG_LENGTH]) : 0;
        if (n.env.rooted) {
          const at: Vec3 = [tmp.p.x, tmp.p.y, tmp.p.z];
          // Nothing grows through a building's floor.
          if (isGroundCleared(at, 'flower')) continue;
          if (n.env.wet) water = pondDepthAt(at);
          tmp.p.multiplyScalar(EARTH_RADIUS + groundElevationAt(at));
        } else if (land) {
          // On the ground, held up by its legs.
          const g = groundElevationAt([tmp.p.x, tmp.p.y, tmp.p.z]);
          tmp.p.multiplyScalar(EARTH_RADIUS + g + legLen + rd * 0.6);
        } else {
          tmp.p.multiplyScalar(EARTH_RADIUS - depth);
        }
        // Head along the way it last moved.
        const heading = Math.atan2(-mvx, -mvz * sign) + (land ? 0.06 : 0.25) * Math.sin(wob);
        tmp.spin.setFromAxisAngle(tmp.yAxis, heading);
        tmp.q.copy(nq).multiply(tmp.spin);

        const put = (
          mesh: THREE.InstancedMesh, at: number, x0: number, y0: number, z0: number, sx: number, sy: number, sz: number,
          color: THREE.Color, turn?: THREE.Quaternion,
        ) => {
          tmp.off.set(x0, y0, z0).applyQuaternion(tmp.q).add(tmp.p);
          if (turn) tmp.gait.copy(tmp.q).multiply(turn);
          else tmp.gait.copy(tmp.q);
          mesh.setMatrixAt(at, tmp.m.compose(tmp.off, tmp.gait, tmp.s.set(sx, sy, sz)));
          mesh.setColorAt(at, color);
        };
        // Its own inherited colour.
        tmp.own.setHSL(look[tr + T_HUE], 0.1 + 0.8 * look[tr + T_SATURATION], 0.2 + 0.55 * look[tr + T_LIGHTNESS]);
        if (n.env.rooted) {
          const makes = c.derived[o + D_PHENO + 1];
          const leafy = ramp(0.35, 0.6, makes), capped = 1 - ramp(0.4, 0.62, makes);
          const spread = look[tr + T_EARS], pattern = look[tr + T_PATTERN], thorns = look[tr + T_SPINES];
          const grown = ramp(0, SPROUT_TICKS, c.age[i] + fraction);
          const R = displayRadius(mass, 0.7) * (0.2 + 0.8 * grown);
          let tall = R * (1.3 + 3.2 * look[tr + T_NECK]);
          let pads = 0;
          if (n.env.wet) {
            // Water carries the stalk up as far as the body is buoyant, and no further than its surface.
            tall = Math.min(tall, water * 0.85);
            tall += (water - tall) * ramp(0.05, 0.4, liftOf(c.derived[o + D_DENSITY])) * grown;
            pads = leafy * ramp(0.75, 1, tall / water);
          }
          const turnAt = (c.x[i] * 2.3 + c.z[i] * 3.7) % (Math.PI * 2);
          // Rooted, it only sways.
          tmp.spin.setFromAxisAngle(tmp.xAxis, 0.05 * (1 - pads) * Math.sin(time * 0.9 + turnAt));
          tmp.q.copy(nq).multiply(tmp.spin);
          tmp.dark.setHSL(0.31, 0.65, 0.27).lerp(tmp.own, 0.15);
          tmp.c.copy(tmp.bone).lerp(tmp.dark, leafy);
          tmp.mark.setHSL(look[tr + T_PATTERN_HUE], 0.35 + 0.55 * look[tr + T_SATURATION], look[tr + T_LIGHTNESS] > 0.5 ? 0.35 : 0.72);
          // Stalk, thicker under a cap.
          const thick = R * (0.09 + 0.08 * rigid + 0.16 * capped);
          tmp.spin.setFromAxisAngle(tmp.xAxis, Math.PI);
          put(leg, lg++, 0, 0, 0, thick, tall, thick, tmp.c, tmp.spin);
          if (capped > 0.05) {
            const w = R * (0.65 + 0.9 * spread) * capped, h = R * 0.6 * capped;
            opacity.array[b] = 1;
            put(body, b++, 0, tall, 0, w, h, w, tmp.own);
            // Gills: a paler disc just under the rim.
            opacity.array[b] = 1;
            put(body, b++, 0, tall - h * 0.4, 0, w * 0.9, h * 0.45, w * 0.9, tmp.bone);
            if (pattern > 0.35) {
              for (let s = 0; s < 6; s++) {
                const a = turnAt + s * 2.4, u = 0.2 + 0.11 * s;
                const sr = w * (0.06 + 0.12 * pattern);
                put(nucleus, dt++, Math.cos(a) * u * w, tall + h * Math.sqrt(1 - u * u), Math.sin(a) * u * w, sr, sr * 0.5, sr, tmp.mark);
              }
            }
          }
          if (leafy > 0.05) {
            const leaves = Math.min(MAX_LEAVES, 3 + Math.floor(look[tr + T_LEG_PAIRS] * 5));
            for (let l = 0; l < leaves; l++) {
              tmp.spin.setFromAxisAngle(tmp.yAxis, turnAt + l * 2.4);
              tmp.gait.setFromAxisAngle(tmp.zAxis, -(1.15 - (0.5 * l) / leaves));
              tmp.spin.multiply(tmp.gait);
              put(spike, sp++, 0, tall * (0.12 + (0.7 * l) / leaves), 0, R * 0.1, R * (0.8 + 1.3 * spread) * leafy, R * 0.42, tmp.dark, tmp.spin);
            }
            // Pads round the top, just out of the water.
            for (let l = 0; pads > 0.05 && l < PADS; l++) {
              const a = turnAt + l * 2.4;
              const pr = R * (0.45 + 0.6 * spread) * pads * (1 - 0.09 * l);
              put(nucleus, dt++, Math.cos(a) * pr * 1.15, tall + 0.012 + 0.004 * l, Math.sin(a) * pr * 1.15, pr, 0.012, pr, tmp.dark);
            }
            // A bud, and petals round it once it has a pattern to show.
            const bud = R * 0.3 * leafy;
            put(nucleus, dt++, 0, tall, 0, bud, bud, bud, tmp.own);
            if (pattern > 0.35) {
              for (let s = 0; s < 5; s++) {
                const a = turnAt + (s * Math.PI * 2) / 5;
                put(nucleus, dt++, Math.cos(a) * bud * 1.4, tall, Math.sin(a) * bud * 1.4, bud * (0.6 + pattern), bud * 0.4, bud * (0.6 + pattern), tmp.mark);
              }
            }
          }
          if (thorns > 0.3) {
            for (let s = 0; s < 3; s++) {
              tmp.spin.setFromAxisAngle(tmp.yAxis, turnAt + 1 + s * 2.1);
              tmp.gait.setFromAxisAngle(tmp.zAxis, -1.3);
              tmp.spin.multiply(tmp.gait);
              put(spike, sp++, 0, tall * (0.25 + 0.2 * s), 0, R * 0.05, thick + R * 0.35 * thorns, R * 0.05, tmp.bone, tmp.spin);
            }
          }
          continue;
        }
        const eyes = eyeCount(look, tr);
        const eyeR = 0.22 + 0.26 * look[tr + T_EYE_SIZE];
        /** Eyes in pairs on a ball of radius `r` centred at (0, cy, cz), looking forward and out. */
        const drawEyes = (cy: number, cz: number, r: number) => {
          for (let e = 0; e < eyes; e++) {
            const row = e >> 1;
            const side = eyes === 1 ? 0 : e & 1 ? 1 : -1;
            const er = r * eyeR * (1 - 0.18 * row);
            const dx = side * (0.55 + 0.08 * row), dy = 0.35 + 0.3 * row, dz = -0.72 + 0.3 * row;
            const n3 = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const ux = dx / n3, uy = dy / n3, uz = dz / n3;
            put(nucleus, dt++, ux * r * 0.88, cy + uy * r * 0.88, cz + uz * r * 0.88, er, er, er, tmp.white);
            tmp.iris.setHSL(look[tr + T_EYE_HUE], 0.7, 0.14);
            const out = r * 0.88 + er * 0.62;
            // The pupil looks a little more forward than the eye does.
            put(nucleus, dt++, ux * out, cy + uy * out - er * 0.05, cz + uz * out - er * 0.2, er * 0.55, er * 0.55, er * 0.55, tmp.iris);
          }
        };

        if (!land) {
          // Colour: what it lives on (light green, chemicals amber, others magenta), and its own.
          const sP = c.derived[o + D_LIGHT], sC = c.derived[o + D_CHEM], sH = c.derived[o + D_HET];
          const sum = sP + sC + sH + 1e-6;
          tmp.c.setRGB(
            (0.25 * sP + 0.95 * sC + 0.9 * sH) / sum,
            (0.85 * sP + 0.62 * sC + 0.2 * sH) / sum,
            (0.35 * sP + 0.18 * sC + 0.75 * sH) / sum,
          ).lerp(tmp.own, 0.5).multiplyScalar((asleep ? 0.45 : 0.7) + 0.3 * full);
          const alpha = (0.42 + 0.5 * rigid) * (asleep ? 0.75 : 1);
          // Body: rounder when rigid, longer when it swims.
          opacity.array[b] = alpha;
          put(body, b++, 0, 0, 0, rd * (1 - 0.15 * loc), rd * (0.85 + 0.15 * rigid), rd * (1 + 0.9 * loc), tmp.c);
          // Lobes: bodies that hold together bud smaller bodies round themselves.
          const lobes = Math.min(MAX_LOBES, Math.floor(symb * 2.2 + mass * 6));
          for (let l = 0; l < lobes; l++) {
            const a = ph + (l * Math.PI * 2) / lobes + 0.2 * Math.sin(wob + l);
            const lr = rd * (0.45 + 0.25 * mass);
            opacity.array[b] = alpha;
            put(body, b++, Math.cos(a) * rd * 0.85, 0.1 * rd * Math.sin(wob + l * 2), Math.sin(a) * rd * 0.85, lr, lr, lr, tmp.c);
          }
          drawEyes(0, -0.9 * loc * rd * 0.6, rd * 0.85);
          tmp.c.multiplyScalar(0.45);
          put(nucleus, dt++, 0, 0, 0, rd * 0.36, rd * 0.36, rd * 0.36, tmp.c);
        } else {
          const long = 1 + 0.5 * loc;
          const wide = rd * (0.8 + 0.2 * symb);
          tmp.c.copy(tmp.own);
          tmp.dark.copy(tmp.own).multiplyScalar(0.6);
          tmp.mark.setHSL(look[tr + T_PATTERN_HUE], 0.25 + 0.6 * look[tr + T_SATURATION], look[tr + T_LIGHTNESS] > 0.5 ? 0.24 : 0.68);
          // Body, neck and head.
          opacity.array[b] = 1;
          put(body, b++, 0, 0, 0, wide, rd * 0.85, rd * long, tmp.c);
          const neck = look[tr + T_NECK];
          const hz = -rd * (long + 0.2), hy = rd * (0.3 + 1.1 * neck);
          const hr = rd * 0.55;
          opacity.array[b] = 1;
          put(body, b++, 0, hy * 0.5, hz * 0.72, rd * 0.34, rd * (0.4 + 0.5 * neck), rd * 0.4, tmp.c);
          opacity.array[b] = 1;
          put(body, b++, 0, hy, hz, hr, hr, hr * 1.1, tmp.c);
          drawEyes(hy, hz, hr);
          // Snout or beak.
          tmp.spin.setFromAxisAngle(tmp.xAxis, -Math.PI / 2);
          const snout = look[tr + T_SNOUT];
          put(spike, sp++, 0, hy - hr * 0.15, hz - hr * 0.75, hr * 0.42, hr * (0.45 + 1.5 * snout), hr * 0.34, tmp.dark, tmp.spin);
          // Ears stand to the sides, horns between them, once they are more than a bump.
          const ears = look[tr + T_EARS], horns = look[tr + T_HORNS];
          for (let s = -1; s <= 1; s += 2) {
            if (ears > 0.2) {
              tmp.spin.setFromAxisAngle(tmp.zAxis, -s * 0.55);
              put(spike, sp++, s * hr * 0.6, hy + hr * 0.6, hz + hr * 0.25, hr * 0.28, hr * 1.7 * ears, hr * 0.12, tmp.dark, tmp.spin);
            }
            if (horns > 0.35) {
              tmp.spin.setFromAxisAngle(tmp.zAxis, -s * 0.22);
              put(spike, sp++, s * hr * 0.32, hy + hr * 0.75, hz - hr * 0.15, hr * 0.16, hr * 1.6 * horns, hr * 0.16, tmp.bone, tmp.spin);
            }
          }
          // Spines along the back.
          const spines = look[tr + T_SPINES];
          if (spines > 0.3) {
            for (let s = 0; s < 5; s++) {
              const u = (s - 2) / 2.6;
              put(spike, sp++, 0, rd * 0.8 * Math.sqrt(1 - u * u), u * rd * long, rd * 0.09, rd * 0.75 * spines * (1 - 0.4 * u * u), rd * 0.17, tmp.mark);
            }
          }
          // Spots on both flanks, placed by its species so relatives match.
          const pattern = look[tr + T_PATTERN];
          if (pattern > 0.35) {
            for (let s = 0; s < 5; s++) {
              const h = (c.species[i] >>> (s * 5)) & 31;
              const u = (s - 2) * 0.32 + (h / 31 - 0.5) * 0.16;
              const v = 0.15 + 0.6 * ((h * 7) % 32) / 32;
              const ring = Math.sqrt(1 - u * u);
              const sx = (s & 1 ? 1 : -1) * wide * ring * Math.sqrt(1 - v * v) * 0.93;
              const sr = rd * (0.1 + 0.2 * pattern);
              put(nucleus, dt++, sx, rd * 0.85 * ring * v * 0.95, u * rd * long, sr * 0.6, sr, sr, tmp.mark);
            }
          }
          // Legs: neighbours swing in turn, by the ground they cover.
          const step = Math.hypot(mvx, mvz);
          const swing = step > 0.01 ? 0.55 * Math.min(1, step / legLen) : 0;
          const stride = ph + (fraction * step * Math.PI * 2) / (STRIDE_PER_LEG * legLen);
          const thick = rd * (0.1 + 0.12 * rigid);
          const pairs = legPairs(look, tr);
          for (let l = 0; l < pairs * 2; l++) {
            const side = l & 1 ? 1 : -1;
            const row = l >> 1;
            const lz = pairs === 1 ? 0 : (row / (pairs - 1) - 0.5) * 1.3 * rd * long;
            tmp.spin.setFromAxisAngle(tmp.xAxis, swing * Math.sin(stride + ((l & 1) !== (row & 1) ? Math.PI : 0)));
            put(leg, lg++, side * wide * 0.62, -rd * 0.35, lz, thick, legLen + rd * 0.25, thick, tmp.dark, tmp.spin);
          }
        }
        // Tail: swimmers beat it, walkers sway the one they inherit.
        const tailLen = land ? 2.6 * look[tr + T_TAIL] : loc > 0.1 ? 0.8 + 2.4 * loc : 0;
        if (tailLen > 0.25) {
          tmp.spin.setFromAxisAngle(tmp.yAxis, (land ? 0.2 : 0.5) * Math.sin(time * (land ? 1.5 : 4 + 6 * loc) + ph));
          const wideTail = rd * (land ? 1.1 : 0.6);
          put(tail, tl++, 0, 0, rd * (1 + (land ? 0.5 : 0.9) * loc) * 0.9, wideTail, wideTail, rd * tailLen, land ? tmp.dark : tmp.c, tmp.spin);
        }
      }
    }
    body.count = b;
    nucleus.count = dt;
    tail.count = tl;
    leg.count = lg;
    spike.count = sp;
    body.instanceMatrix.needsUpdate = true;
    nucleus.instanceMatrix.needsUpdate = true;
    tail.instanceMatrix.needsUpdate = true;
    leg.instanceMatrix.needsUpdate = true;
    spike.instanceMatrix.needsUpdate = true;
    opacity.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    if (nucleus.instanceColor) nucleus.instanceColor.needsUpdate = true;
    if (tail.instanceColor) tail.instanceColor.needsUpdate = true;
    if (leg.instanceColor) leg.instanceColor.needsUpdate = true;
    if (spike.instanceColor) spike.instanceColor.needsUpdate = true;
  }, [meshes, frames, tmp]);

  useFrame((_s, delta) => {
    const pose = getEarthPose();
    const earth = earthRef.current;
    if (earth) {
      earth.position.set(pose.center[0], pose.center[1], pose.center[2]);
      earth.quaternion.set(pose.spinQuat[0], pose.spinQuat[1], pose.spinQuat[2], pose.spinQuat[3]);
    }
    if (!ready.current) return;
    const st = state.current;
    const g0 = performance.now();

    // Twice a second: read this device's health and which nurseries are near.
    st.poll += delta;
    if (st.poll >= POLL_S) {
      st.poll = 0;
      st.level = governor.update(readStressInputs());
      st.viewN = worldPosToLocalNormal([camera.position.x, camera.position.y, camera.position.z], pose);
      st.near = lifeSitesNear(st.viewN, VIEW_M);
    }
    const budget = LIFE_BUDGETS[st.level];
    const hide = () => { meshes.body.count = 0; meshes.nucleus.count = 0; meshes.tail.count = 0; meshes.leg.count = 0; meshes.spike.count = 0; };
    if (st.level === 3 || st.near.length === 0) {
      // Suspended or nothing near: no evaluation and nothing drawn.
      hide();
      publishLife([], 0, 0, 0);
      return;
    }

    const t = getEarthPoseTime();
    const clock = lifeClockAt(t);
    const realized = runtime.step(clock, st.near, st.level, followLife);
    publishLife(realized, clock.epoch, clock.fraction, budget.instances);
    stepHunt(delta, t);

    st.frame++;
    if (st.frame % budget.everyFrames === 0) draw(realized, clock.fraction, t, budget.instances);
    renderGovernor.observeSubsystem('cell-life', performance.now() - g0);
  });

  return (
    <group ref={earthRef}>
      <primitive object={meshes.body} />
      <primitive object={meshes.nucleus} />
      <primitive object={meshes.tail} />
      <primitive object={meshes.leg} />
      <primitive object={meshes.spike} />
    </group>
  );
}

export default CellLifeLayer;
