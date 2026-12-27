/**
 * CellLifeLayer — the living cell colonies of the ocean nurseries.
 *
 * Which cells exist, and everything about them, comes from the pure
 * evolutionary kernel (`lib/brain/evolution`) on the shared Earth clock,
 * so every peer has the same colonies and nothing is sent. This layer only
 * realises the nurseries near the viewer and draws them: every shape,
 * colour, opacity and motion is a continuous function of a cell's
 * phenotype, there is no mesh per species. Real cells are micrometres
 * across, so they are drawn magnified. No text is shown about them here: the
 * Discovered wiki in the Builder panel is the only place that says anything.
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
 * of one shape. In the village pond they are water plants instead: lilies,
 * cattails and waterweed, with meshes of their own (`pondPlants.ts`).
 *
 * What the player has gathered or caught (`lib/world/evolvedHarvest.ts`) is left
 * out, and dragon-kin that hunt the player are drawn off their usual spot; both on
 * this device only.
 *
 * `lifeDrawing.ts` draws them, as five instanced meshes with fixed buffers
 * (bodies, small round parts, tails, legs, spikes); no per-cell React objects
 * and nothing allocated per cell while drawing. Far from every nursery the
 * meshes draw nothing.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getEarthPose, getEarthPoseTime, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { renderGovernor } from '@/lib/brain/renderGovernor';
import { VIEW_M } from '@/lib/brain/evolution/constants';
import { lifeClockAt } from '@/lib/brain/evolution/lifecycle';
import { getNurseries, type Nursery } from '@/lib/brain/evolution/nurseries';
import { getMeadows, getShores, lifeSitesNear } from '@/lib/brain/evolution/shore';
import { LIFE_BUDGETS, LifeRuntime, StressGovernor, type LifeLevel } from '@/lib/brain/evolution/runtime';
import { followLife, publishLife, stepHunt } from '@/lib/world/evolvedHarvest';
import { readStressInputs } from '@/lib/brain/evolution/stressProbes';
import { makeLifeDrawer } from './lifeDrawing';

/** Seconds between health readings and nursery picks. */
const POLL_S = 0.5;

export function CellLifeLayer() {
  const { camera } = useThree();
  const earthRef = useRef<THREE.Group>(null);
  const drawer = useMemo(() => makeLifeDrawer(), []);
  const runtime = useMemo(() => new LifeRuntime(), []);
  const governor = useMemo(() => new StressGovernor(), []);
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
    drawer.dispose();
  }, [drawer, runtime]);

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
    if (st.level === 3 || st.near.length === 0) {
      // Suspended or nothing near: no evaluation and nothing drawn.
      drawer.hide();
      publishLife([], 0, 0, 0);
      return;
    }

    const t = getEarthPoseTime();
    const clock = lifeClockAt(t);
    const realized = runtime.step(clock, st.near, st.level, followLife);
    publishLife(realized, clock.epoch, clock.fraction, budget.instances);
    stepHunt(delta, t);

    st.frame++;
    if (st.frame % budget.everyFrames === 0) drawer.draw(realized, clock.fraction, t, budget.instances);
    renderGovernor.observeSubsystem('cell-life', performance.now() - g0);
  });

  return (
    <group ref={earthRef}>
      {drawer.objects.map((o) => <primitive key={o.uuid} object={o} />)}
    </group>
  );
}

export default CellLifeLayer;
