/**
 * CellLifeLayer — the living cell colonies of the ocean nurseries, and of
 * the pools of Verdane while you are there (`evolution/planetSites.ts`).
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
import { getEarthPose, getEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { renderGovernor } from '@/lib/brain/renderGovernor';
import { VIEW_M } from '@/lib/brain/evolution/constants';
import { lifeClockAt } from '@/lib/brain/evolution/lifecycle';
import { getNurseries, type Nursery } from '@/lib/brain/evolution/nurseries';
import { EARTH_LIFE } from '@/lib/brain/evolution/lifeWorld';
import { getAllPlanetLife, lifeOn } from '@/lib/brain/evolution/planetSites';
import { getMeadows, getMushroomBeds, getNewcomerSites, getShores } from '@/lib/brain/evolution/shore';
import { LIFE_BUDGETS, LifeRuntime, StressGovernor, type LifeLevel } from '@/lib/brain/evolution/runtime';
import { earthEpoch, keptIn, onDeaths } from '@/lib/world/evolvedDeaths';
import { followLife, publishLife, stepHunt } from '@/lib/world/evolvedHarvest';
import { isPlanet, planetPose } from '@/lib/brain/planets';
import { landUnder, type LandWorldId } from '@/lib/brain/worldGround';
import { readStressInputs } from '@/lib/brain/evolution/stressProbes';
import { makeLifeDrawer } from './lifeDrawing';

/** Seconds between health readings and nursery picks. */
const POLL_S = 0.5;

export function CellLifeLayer() {
  const { camera } = useThree();
  const worldRef = useRef<THREE.Group>(null);
  const axes = useMemo(() => ({ m: new THREE.Matrix4(), x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3() }), []);
  const drawer = useMemo(() => makeLifeDrawer(), []);
  const runtime = useMemo(() => new LifeRuntime(keptIn), []);
  const governor = useMemo(() => new StressGovernor(), []);
  const state = useRef({ poll: Infinity, frame: 0, level: 0 as LifeLevel, near: [] as Nursery[], world: 'earth' as LandWorldId, life: EARTH_LIFE });

  // Finding the nurseries reads a lot of terrain: do it when the browser is idle, a kind of place at a time.
  const ready = useRef(false);
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const steps = [getNurseries, getShores, getMeadows, getMushroomBeds, getNewcomerSites];
    let id = 0;
    const next = () => { id = w.requestIdleCallback ? w.requestIdleCallback(run, { timeout: 4000 }) : window.setTimeout(run, 800); };
    const run = () => {
      try { steps.shift()!(); } catch (err) { console.warn('[cell-life] nurseries unavailable', err); return; }
      if (steps.length) next(); else ready.current = true;
    };
    next();
    return () => { if (w.cancelIdleCallback) w.cancelIdleCallback(id); else window.clearTimeout(id); };
  }, []);
  // A death is told by the Earth's count of epochs; each world's life has its own.
  useEffect(() => onDeaths((site, epoch) => {
    const world = getAllPlanetLife().find((s) => s.id === site)?.env.world;
    runtime.relive(site, epoch - earthEpoch(0, world));
  }), [runtime]);
  useEffect(() => () => {
    publishLife([], 0, 0, 0);
    runtime.release();
    drawer.dispose();
  }, [drawer, runtime]);

  useFrame((_s, delta) => {
    const pose = getEarthPose();
    const st = state.current;
    if (!ready.current) return;
    const g0 = performance.now();

    // Twice a second: read this device's health and which nurseries are near.
    st.poll += delta;
    if (st.poll >= POLL_S) {
      st.poll = 0;
      st.level = governor.update(readStressInputs());
      const { world, n } = landUnder([camera.position.x, camera.position.y, camera.position.z] as Vec3, pose);
      st.world = world;
      ({ near: st.near, life: st.life } = lifeOn(world, n, VIEW_M));
    }
    // The bodies are placed in the frame of the world they live on, which turns with its ground.
    const frame = worldRef.current;
    if (frame) {
      if (isPlanet(st.world)) {
        const { at, x, y, z } = planetPose(st.world, pose);
        frame.position.set(...at);
        frame.quaternion.setFromRotationMatrix(axes.m.makeBasis(axes.x.set(...x), axes.y.set(...y), axes.z.set(...z)));
      } else {
        frame.position.set(pose.center[0], pose.center[1], pose.center[2]);
        frame.quaternion.set(pose.spinQuat[0], pose.spinQuat[1], pose.spinQuat[2], pose.spinQuat[3]);
      }
    }
    const budget = LIFE_BUDGETS[st.level];
    if (st.level === 3 || st.near.length === 0) {
      // Suspended or nothing near: no evaluation and nothing drawn.
      drawer.hide();
      publishLife([], 0, 0, 0);
      return;
    }

    const t = getEarthPoseTime();
    const clock = lifeClockAt(t, st.life);
    const realized = runtime.step(clock, st.near, st.level, followLife);
    // What was taken is kept by the Earth's epochs, wherever you are.
    publishLife(realized, lifeClockAt(t).epoch, clock.fraction, budget.instances);
    // Dragon-kin hunt on the Earth alone so far.
    if (st.world === 'earth') stepHunt(delta, t);

    st.frame++;
    if (st.frame % budget.everyFrames === 0) drawer.draw(realized, clock.fraction, t, budget.instances);
    renderGovernor.observeSubsystem('cell-life', performance.now() - g0);
  });

  return (
    <group ref={worldRef}>
      {drawer.objects.map((o) => <primitive key={o.uuid} object={o} />)}
    </group>
  );
}

export default CellLifeLayer;
