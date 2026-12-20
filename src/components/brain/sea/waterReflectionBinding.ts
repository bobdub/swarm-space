import * as THREE from 'three';
import { getEarthPose, getEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { skyCadenceAt } from '@/lib/brain/skyCadence';
import { COSMO_COMPOUNDS, hexToRgb01 } from '@/lib/brain/cosmoChemistry';
import { listReflectables } from '@/lib/brain/mirrorReflectables';
import { renderGovernor } from '@/lib/brain/renderGovernor';
import { getVillageDockSite } from '@/lib/brain/sea/dockSite';
import { getFleet } from '@/lib/brain/sea/fleet';
import {
  MAX_REFLECTORS,
  REFLECTION_RANGE_M,
  SEA_WATER,
  WATER_REFLECTION_GLSL,
  boatReflectors,
  figureReflector,
  jettyReflectors,
  mediumR0,
  reflectionRangeFor,
  selectReflectors,
  type ReflectiveMedium,
  type Reflector,
} from '@/lib/brain/sea/waterReflection';

/**
 * The one place the sea material meets `waterReflection.ts`: the uniforms,
 * the two shader patches, and the per-draw update that lists what is near
 * enough to reflect. The host shader must provide `vec3 seaLocalNormal`
 * (Earth-local swell normal) and `varying float vSeaDist`.
 */

/** How fast the sight limit follows the governor (per second). */
const RANGE_EASE = 1.5;
/** A boat further than this past the sight limit is not even built (m). */
const BOAT_REACH_M = 12;

interface ShaderLike { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string }

export function bindWaterReflection(medium: ReflectiveMedium = SEA_WATER) {
  const uniforms = {
    uWrCam: { value: new THREE.Vector3(0, 1e6, 0) },
    uWrRange: { value: REFLECTION_RANGE_M },
    uWrR0: { value: mediumR0(medium) },
    uWrTint: { value: new THREE.Vector3(...medium.tint) },
    uWrAir: { value: 1 },
    uWrCount: { value: 0 },
    uWrCenter: { value: Array.from({ length: MAX_REFLECTORS }, () => new THREE.Vector3()) },
    uWrBasis: { value: Array.from({ length: MAX_REFLECTORS }, () => new THREE.Matrix3()) },
    uWrHalf: { value: Array.from({ length: MAX_REFLECTORS }, () => new THREE.Vector4(1, 1, 1, 0)) },
    uWrColor: { value: Array.from({ length: MAX_REFLECTORS }, () => new THREE.Vector3()) },
    uWrSun: { value: new THREE.Vector3(0, 1, 0) },
    uWrSkyTint: { value: new THREE.Vector3(...hexToRgb01(COSMO_COMPOUNDS.atmosphere.color)) },
    uWrDaylight: { value: 1 },
    uWrTwilight: { value: 0 },
  };

  function patch(shader: ShaderLike): void {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWrPos;`)
      .replace('#include <project_vertex>', `vWrPos = transformed;
        #include <project_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWrPos;
        ${WATER_REFLECTION_GLSL}`)
      .replace('#include <opaque_fragment>', `{
          vec4 wr = waterReflection(vWrPos, seaLocalNormal, vSeaDist);
          // The Sun's and Moon's glints ride on top of the reflected scene.
          outgoingLight = mix(outgoingLight - reflectedLight.directSpecular, wr.rgb, wr.a)
            + reflectedLight.directSpecular;
          diffuseColor.a = mix(diffuseColor.a, 1.0, wr.a);
        }
        #include <opaque_fragment>`);
  }

  let jetty: Reflector[] | null = null;
  let lastMs = 0;
  const camWorld = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const all: Reflector[] = [];

  function onBeforeRender(this: THREE.Object3D, _r: unknown, _s: unknown, camera: THREE.Camera): void {
    const cam = uniforms.uWrCam.value;
    camWorld.setFromMatrixPosition(camera.matrixWorld);
    this.worldToLocal(cam.copy(camWorld));

    const pose = getEarthPose();
    const cadence = skyCadenceAt([camWorld.x, camWorld.y, camWorld.z], pose);
    uniforms.uWrDaylight.value = cadence.daylight;
    uniforms.uWrTwilight.value = cadence.twilight;
    // From orbit the sea keeps its own colour: no sky rim round the planet.
    const air = 1 - cadence.spaceMix;
    uniforms.uWrAir.value = air;
    this.worldToLocal(tmp.set(pose.sun[0], pose.sun[1], pose.sun[2]));
    uniforms.uWrSun.value.copy(tmp.sub(cam).normalize());

    // The governor sets the sight limit; ease toward it so nothing pops.
    const now = performance.now();
    const dt = lastMs ? Math.min(0.25, (now - lastMs) / 1000) : 0;
    lastMs = now;
    const target = reflectionRangeFor(renderGovernor.pressure());
    const range = uniforms.uWrRange.value + (target - uniforms.uWrRange.value) * Math.min(1, dt * RANGE_EASE);
    uniforms.uWrRange.value = range;
    if (range < 0.5 || air <= 0) { uniforms.uWrCount.value = 0; return; }

    const eye: Vec3 = [cam.x, cam.y, cam.z];
    all.length = 0;
    if (!jetty) {
      const site = getVillageDockSite();
      jetty = site ? jettyReflectors(site) : [];
    }
    for (const j of jetty) all.push(j);
    const t = getEarthPoseTime();
    for (const boat of getFleet().list()) {
      if (!boat.visible) continue;
      const v = boat.vessel;
      const { n, heading } = v.motion;
      const waterline = v.waterlineAt(t);
      const r = Math.hypot(cam.x, cam.y, cam.z);
      if (Math.hypot(n[0] * r - cam.x, n[1] * r - cam.y, n[2] * r - cam.z) > range + BOAT_REACH_M) continue;
      const { roll, pitch } = v.tiltAt(t);
      for (const s of boatReflectors({ n, heading, waterline, roll, pitch })) all.push(s);
    }
    for (const entry of listReflectables()) {
      if (!entry.object.visible) continue;
      this.worldToLocal(tmp.setFromMatrixPosition(entry.object.matrixWorld));
      if (tmp.distanceTo(cam) > range + 2) continue;
      all.push(figureReflector([tmp.x, tmp.y, tmp.z], [entry.color.r, entry.color.g, entry.color.b]));
    }

    const picked = selectReflectors(all, eye, range);
    for (let i = 0; i < picked.length; i++) {
      const p = picked[i];
      uniforms.uWrCenter.value[i].set(p.center[0], p.center[1], p.center[2]);
      const [x, y, z] = p.basis;
      // Columns are the shape's axes.
      uniforms.uWrBasis.value[i].set(x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]);
      uniforms.uWrHalf.value[i].set(p.half[0], p.half[1], p.half[2], p.kind === 'ellipsoid' ? 1 : 0);
      uniforms.uWrColor.value[i].set(p.color[0], p.color[1], p.color[2]);
    }
    uniforms.uWrCount.value = picked.length;
  }

  return { uniforms, patch, onBeforeRender };
}
