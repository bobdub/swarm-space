/**
 * CellLifeLayer — the living cell colonies of the ocean nurseries.
 *
 * Which cells exist, and everything about them, comes from the pure
 * evolutionary kernel (`lib/brain/evolution`) on the shared Earth clock,
 * so every peer has the same colonies and nothing is sent. This layer only
 * realises the nurseries near the viewer and draws them: every shape,
 * colour, opacity and motion is a continuous function of a cell's
 * phenotype, there is no mesh per species. Real cells are micrometres
 * across, so they are drawn magnified (the readout says by how much).
 *
 * The manifold-stress governor decides how much this device does: a live
 * call, a hidden tab or a struggling browser reduces or stops the work and
 * the drawing here, and never changes the cells themselves.
 *
 * On the first shore the same bodies walk: they are drawn on the ground on
 * legs whose length and thickness follow the same phenotype.
 *
 * Four instanced meshes with fixed buffers (bodies and lobes, nuclei,
 * tails, legs); no per-cell React objects and nothing allocated per cell while
 * drawing. Far from every nursery the meshes draw nothing.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { EARTH_RADIUS, getEarthPose, getEarthPoseTime, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { renderGovernor } from '@/lib/brain/renderGovernor';
import { DISPLAY_MAX_M, DISPLAY_MIN_M, INSPECT_M, MAX_DRAWN, VIEW_M } from '@/lib/brain/evolution/constants';
import { setCellInspection, type CellInspection } from '@/lib/brain/evolution/inspectStore';
import { classify } from '@/lib/brain/evolution/landmarks';
import { lifeClockAt, type NurseryLife } from '@/lib/brain/evolution/lifecycle';
import { lineageName, speciesName } from '@/lib/brain/evolution/lineage';
import {
  D_CHEM, D_DENSITY, D_EFIS, D_HET, D_LIGHT, D_PHENO, D_RADIUS, DERIVED,
} from '@/lib/brain/evolution/model';
import { arcM, getNurseries, type Nursery } from '@/lib/brain/evolution/nurseries';
import { getFirstShore, lifeSitesNear } from '@/lib/brain/evolution/shore';
import { LIFE_BUDGETS, LifeRuntime, StressGovernor, type LifeLevel, type Realized } from '@/lib/brain/evolution/runtime';
import { readStressInputs } from '@/lib/brain/evolution/stressProbes';

/** Lobes a clustered body may show besides itself. */
const MAX_LOBES = 3;
const MAX_BODIES = MAX_DRAWN * (1 + MAX_LOBES);
const LEGS = 4;
/** Metres walked per full stride, as a multiple of leg length. */
const STRIDE_PER_LEG = 2.4;
/** Seconds between health readings, nursery picks and readout updates. */
const POLL_S = 0.5;

/** Displayed radius (m) of a cell from its mass axis and how full of energy it is. */
function displayRadius(mass: number, fullness: number): number {
  return (DISPLAY_MIN_M + (DISPLAY_MAX_M - DISPLAY_MIN_M) * Math.sqrt(mass)) * (0.8 + 0.3 * fullness);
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
    nucleus: make(nucleusGeo, new THREE.MeshStandardMaterial({ roughness: 0.6 }), MAX_DRAWN),
    tail: make(cone, new THREE.MeshStandardMaterial({ roughness: 0.5 }), MAX_DRAWN),
    leg: make(limb, new THREE.MeshStandardMaterial({ roughness: 0.7 }), MAX_DRAWN * LEGS),
    dispose() {
      sphere.dispose(); cone.dispose(); limb.dispose(); nucleusGeo.dispose();
      membrane.dispose();
      (this.nucleus.material as THREE.Material).dispose();
      (this.tail.material as THREE.Material).dispose();
      (this.leg.material as THREE.Material).dispose();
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
    off: new THREE.Vector3(),
  }), []);
  const state = useRef({ poll: Infinity, frame: 0, level: 0 as LifeLevel, near: [] as Nursery[], viewN: [0, 1, 0] as Vec3 });

  // Finding the nurseries reads a lot of terrain: do it when the browser is idle.
  const ready = useRef(false);
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const run = () => { try { getNurseries(); getFirstShore(); ready.current = true; } catch (err) { console.warn('[cell-life] nurseries unavailable', err); } };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(run, { timeout: 4000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(run, 800);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => () => {
    runtime.release();
    meshes.dispose();
    setCellInspection(null);
  }, [meshes, runtime]);

  const draw = useMemo(() => (list: Realized<Nursery>[], fraction: number, time: number, cap: number) => {
    let b = 0, k = 0, tl = 0, lg = 0;
    const { body, nucleus, tail, leg, opacity } = meshes;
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
        const x = c.x[i] - c.vx[i] * back + (land ? 0 : 0.05 * Math.sin(wob * 0.7));
        const z = c.z[i] - c.vz[i] * back + (land ? 0 : 0.05 * Math.cos(wob * 0.9));
        const depth = 0.25 + Math.min(1.1, Math.max(0, (c.derived[o + D_DENSITY] - 0.85) * 4)) + 0.06 * Math.sin(wob * 0.5);
        tmp.p.set(
          n.home[0] + (n.e1[0] * x + n.e2[0] * z) / EARTH_RADIUS,
          n.home[1] + (n.e1[1] * x + n.e2[1] * z) / EARTH_RADIUS,
          n.home[2] + (n.e1[2] * x + n.e2[2] * z) / EARTH_RADIUS,
        ).normalize();
        const legLen = land ? rd * (0.6 + 0.6 * rigid) : 0;
        if (land) {
          // On the ground, held up by its legs.
          const g = groundElevationAt([tmp.p.x, tmp.p.y, tmp.p.z]);
          tmp.p.multiplyScalar(EARTH_RADIUS + g + legLen + rd * 0.6);
        } else {
          tmp.p.multiplyScalar(EARTH_RADIUS - depth);
        }
        // Head along the way it last moved.
        const heading = Math.atan2(-c.vx[i], -c.vz[i] * sign) + (land ? 0.06 : 0.25) * Math.sin(wob);
        tmp.spin.setFromAxisAngle(tmp.yAxis, heading);
        tmp.q.copy(nq).multiply(tmp.spin);

        // Colour: what it lives on (light green, chemicals amber, others magenta).
        const sP = c.derived[o + D_LIGHT], sC = c.derived[o + D_CHEM], sH = c.derived[o + D_HET];
        const sum = sP + sC + sH + 1e-6;
        const glow = (land ? 0.8 : asleep ? 0.45 : 0.7) + 0.3 * full;
        tmp.c.setRGB(
          ((0.25 * sP + 0.95 * sC + 0.9 * sH) / sum) * glow,
          ((0.85 * sP + 0.62 * sC + 0.2 * sH) / sum) * glow,
          ((0.35 * sP + 0.18 * sC + 0.75 * sH) / sum) * glow,
        );
        // A little of its species in the hue, so lineages can be told apart.
        tmp.c.offsetHSL(((c.species[i] & 255) / 255 - 0.5) * 0.08, 0, 0);
        // Skin that holds water in is not see-through; in the sea it is a membrane.
        const alpha = land ? 1 : (0.42 + 0.5 * rigid) * (asleep ? 0.75 : 1);

        // Body: rounder when rigid, longer when it swims.
        tmp.s.set(rd * (1 - 0.15 * loc), rd * (0.85 + 0.15 * rigid), rd * (1 + 0.9 * loc));
        tmp.m.compose(tmp.p, tmp.q, tmp.s);
        body.setMatrixAt(b, tmp.m);
        body.setColorAt(b, tmp.c);
        opacity.array[b] = alpha;
        b++;
        // Lobes: bodies that hold together bud smaller bodies round themselves.
        const lobes = Math.min(MAX_LOBES, Math.floor(symb * 2.2 + mass * 6));
        for (let l = 0; l < lobes; l++) {
          const a = ph + (l * Math.PI * 2) / lobes + 0.2 * Math.sin(wob + l);
          if (land) {
            // A walker carries them in line: a head in front, the rest behind.
            tmp.off.set(0, (l === 0 ? 0.35 : 0.05) * rd, (l === 0 ? -1.25 : 0.55 + 0.45 * l) * rd * (1 + 0.5 * loc));
          } else {
            tmp.off.set(Math.cos(a) * rd * 0.85, 0.1 * rd * Math.sin(wob + l * 2), Math.sin(a) * rd * 0.85);
          }
          tmp.off.applyQuaternion(tmp.q).add(tmp.p);
          const lr = rd * (0.45 + 0.25 * mass);
          tmp.m.compose(tmp.off, tmp.q, tmp.s.set(lr, lr, lr));
          body.setMatrixAt(b, tmp.m);
          body.setColorAt(b, tmp.c);
          opacity.array[b] = alpha;
          b++;
        }
        if (land) tmp.c.multiplyScalar(0.7);
        // Nucleus.
        const nr = rd * 0.36;
        tmp.m.compose(tmp.p, tmp.q, tmp.s.set(nr, nr, nr));
        nucleus.setMatrixAt(k, tmp.m);
        if (!land) tmp.c.multiplyScalar(0.45);
        nucleus.setColorAt(k, tmp.c);
        // Legs: a diagonal trot, swung by the ground it covers.
        if (land) {
          const step = Math.hypot(c.vx[i], c.vz[i]);
          const swing = step > 0.01 ? 0.55 * Math.min(1, step / legLen) : 0;
          const stride = ph + (fraction * step * Math.PI * 2) / (STRIDE_PER_LEG * legLen);
          const thick = rd * (0.1 + 0.12 * rigid);
          for (let l = 0; l < LEGS; l++) {
            const side = l & 1 ? 1 : -1;
            const front = l < 2 ? -1 : 1;
            const pair = side * front > 0 ? 0 : Math.PI;
            tmp.off.set(side * rd * 0.6, -rd * 0.35, front * rd * 0.65 * (1 + 0.5 * loc)).applyQuaternion(tmp.q).add(tmp.p);
            tmp.spin.setFromAxisAngle(tmp.xAxis, swing * Math.sin(stride + pair));
            tmp.gait.copy(tmp.q).multiply(tmp.spin);
            tmp.m.compose(tmp.off, tmp.gait, tmp.s.set(thick, legLen + rd * 0.25, thick));
            leg.setMatrixAt(lg, tmp.m);
            leg.setColorAt(lg, tmp.c);
            lg++;
          }
        }
        // Tail: only those that move themselves have one.
        if (loc > 0.1) {
          tmp.spin.setFromAxisAngle(tmp.yAxis, (land ? 0.2 : 0.5) * Math.sin(time * (land ? 1.5 : 4 + 6 * loc) + ph));
          tmp.off.set(0, 0, rd * (1 + 0.9 * loc) * 0.9).applyQuaternion(tmp.q).add(tmp.p);
          tmp.m.compose(tmp.off, tmp.q.multiply(tmp.spin), tmp.s.set(rd * 0.6, rd * 0.6, rd * (0.8 + 2.4 * loc)));
          tail.setMatrixAt(tl, tmp.m);
          tail.setColorAt(tl, tmp.c);
          tl++;
        }
      }
    }
    body.count = b;
    nucleus.count = k;
    tail.count = tl;
    leg.count = lg;
    body.instanceMatrix.needsUpdate = true;
    nucleus.instanceMatrix.needsUpdate = true;
    tail.instanceMatrix.needsUpdate = true;
    leg.instanceMatrix.needsUpdate = true;
    opacity.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    if (nucleus.instanceColor) nucleus.instanceColor.needsUpdate = true;
    if (tail.instanceColor) tail.instanceColor.needsUpdate = true;
    if (leg.instanceColor) leg.instanceColor.needsUpdate = true;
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
    const polled = st.poll >= POLL_S;
    if (polled) {
      st.poll = 0;
      st.level = governor.update(readStressInputs());
      st.viewN = worldPosToLocalNormal([camera.position.x, camera.position.y, camera.position.z], pose);
      st.near = lifeSitesNear(st.viewN, VIEW_M);
    }
    const budget = LIFE_BUDGETS[st.level];
    const hide = () => { meshes.body.count = 0; meshes.nucleus.count = 0; meshes.tail.count = 0; meshes.leg.count = 0; };
    if (st.level === 3 || st.near.length === 0) {
      // Suspended or nothing near: no evaluation and nothing drawn.
      hide();
      if (polled) {
        const beside = st.near.length > 0 && arcM(st.viewN, st.near[0].home) <= INSPECT_M;
        setCellInspection(beside ? restingInspection() : null);
      }
      return;
    }

    const t = getEarthPoseTime();
    const clock = lifeClockAt(t);
    const realized = runtime.step(clock, st.near, st.level);

    st.frame++;
    if (st.frame % budget.everyFrames === 0) draw(realized, clock.fraction, t, budget.instances);
    if (polled) setCellInspection(inspect(realized, st.viewN));
    renderGovernor.observeSubsystem('cell-life', performance.now() - g0);
  });

  return (
    <group ref={earthRef}>
      <primitive object={meshes.body} />
      <primitive object={meshes.nucleus} />
      <primitive object={meshes.tail} />
      <primitive object={meshes.leg} />
    </group>
  );
}

function restingInspection(): CellInspection {
  return {
    state: 'resting', onLand: false, firstSpecies: false, species: '', lineage: '', generation: 0, energy: 0, dormant: false,
    resemblance: '', novel: false, magnification: 0, cells: 0, lineages: 0,
  };
}

/** The cell nearest the viewer, when the viewer is beside a nursery. */
function inspect(list: Realized<Nursery>[], viewN: Vec3): CellInspection | null {
  for (const r of list) {
    const n = r.nursery;
    if (arcM(viewN, n.home) > INSPECT_M) continue;
    if (!r.ready) return { ...restingInspection(), state: 'waking' };
    const life: NurseryLife = r.life;
    const col = life.colony;
    if (col.count === 0) return null;
    // Viewer's place in the nursery's plane (m).
    const dx = viewN[0] - n.home[0], dy = viewN[1] - n.home[1], dz = viewN[2] - n.home[2];
    const vx = (dx * n.e1[0] + dy * n.e1[1] + dz * n.e1[2]) * EARTH_RADIUS;
    const vz = (dx * n.e2[0] + dy * n.e2[1] + dz * n.e2[2]) * EARTH_RADIUS;
    const c = col.cells;
    let best = 0, bd = Infinity;
    for (let i = 0; i < col.count; i++) {
      const d = (c.x[i] - vx) * (c.x[i] - vx) + (c.z[i] - vz) * (c.z[i] - vz);
      if (d < bd) { bd = d; best = i; }
    }
    const o = best * DERIVED;
    const like = classify(c.derived, o + D_PHENO);
    const full = Math.min(1, c.energy[best] / c.derived[o + D_EFIS]);
    const shown = displayRadius(c.derived[o + D_PHENO + 5], full);
    const mag = shown / c.derived[o + D_RADIUS];
    return {
      state: 'live',
      onLand: n.env.land === true,
      firstSpecies: c.species[best] === n.env.founder?.speciesId,
      species: speciesName(c.species[best]),
      lineage: lineageName(c.lineage[best]),
      generation: c.generation[best],
      energy: full,
      dormant: c.dormant[best] > 0,
      resemblance: like.novel
        ? `Novel form (nearest known: ${like.nearest.name}, ${like.distance.toFixed(2)} away)`
        : `Resembles ${like.nearest.name} (${like.distance.toFixed(2)} away)`,
      novel: like.novel,
      // Two significant figures: the exact number would flicker as it feeds.
      magnification: Number(mag.toPrecision(2)),
      cells: col.count,
      lineages: life.checkpoint.lineages.length,
    };
  }
  return null;
}

export default CellLifeLayer;
