import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getEarthPose } from '@/lib/brain/earth';
import { COSMO_COMPOUNDS } from '@/lib/brain/cosmoChemistry';
import { footingAt, worldToEarthLocal } from '@/lib/brain/footing';
import { renderGovernor } from '@/lib/brain/renderGovernor';
import { isLightBuilderMode } from '@/lib/brain/builderRenderModeStore';
import {
  MOONLIGHT_INTENSITY,
  SUNLIGHT_INTENSITY,
  celestialRayAt,
  moonlightColor,
} from '@/lib/brain/celestialRay';
import {
  SUN_SHADOW_DEPTH_BIAS,
  SUN_SHADOW_DEPTH_M,
  SUN_SHADOW_HALF_M,
  SUN_SHADOW_MAP_SIZE,
  SUN_SHADOW_MAP_SIZE_COARSE,
  SUN_SHADOW_NORMAL_BIAS_M,
  SUN_SHADOW_STANDOFF_M,
  StrainLatch,
  sunShadowActive,
} from '@/lib/brain/sunShadow';
import { markSubmerged, updateUnderwater } from './sea/underwaterBinding';
import { celestialRayUniforms, markSunShadows, sunShadowUniforms } from './sunShadowBinding';

const SUN_LIGHT_COLOR = COSMO_COMPOUNDS.sun.color;
/** Seconds between looks for new bodies standing in the light. */
const MARK_EVERY_S = 0.5;
/** The ground shader's direct-light gain per unit of scene light (1.1 at full sun). */
const GROUND_GAIN = 1.1 / SUNLIGHT_INTENSITY;

const _moonLinear = new THREE.Color();

/**
 * The world's one direct ray of light (`lib/brain/celestialRay.ts`): the
 * Sun's by day, and by night the Sun's light again, scattered back off the
 * Moon's regolith, scaled by the lunar phase and gone in an eclipse. Dusk
 * and dawn hand the ray from one body to the other at the instant it
 * carries no light, so nothing jumps.
 *
 * Its parallel rays are also the world's shadows (`lib/brain/sunShadow.ts`):
 * one directional light records the first surface each ray meets in a box
 * that follows the viewer, and everything lit (water, ground, decks,
 * walls, people) loses the direct ray behind it, under the Sun or the
 * Moon alike. No object is listed by hand. The sea is Phong, so its glint
 * is this same light's highlight, masked by the same map: solar glint by
 * day, lunar glint by night, dark where a hull stands in the way.
 *
 * The Sun's point light stays for the planet seen from space; the ground
 * shader reads the Sun, the Moon and this map through `sunShadowUniforms`
 * and `celestialRayUniforms`.
 *
 * Visual only: nothing in physics, the field engine or game logic reads
 * these lights. Every position comes from `EarthPose` on the shared clock,
 * so every peer sees the same light.
 */
export function CelestialLight() {
  const pointRef = useRef<THREE.PointLight>(null);
  const dirRef = useRef<THREE.DirectionalLight>(null);
  const target = useMemo(() => new THREE.Object3D(), []);
  const initial = getEarthPose().sun;
  const gl = useThree((s) => s.gl);
  const latch = useMemo(() => new StrainLatch(), []);
  const tracing = useRef<boolean | null>(null);
  const markIn = useRef(0);

  useLayoutEffect(() => {
    const dir = dirRef.current;
    if (!dir) return;
    // The renderer's shadow switch belongs to the Canvas (`shadows`
    // prop in BrainUniverseScene): r3f re-applies it on every Canvas
    // render, so a value set here would be undone and the map would
    // freeze while the Earth moves on.
    const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    const size = coarse ? SUN_SHADOW_MAP_SIZE_COARSE : SUN_SHADOW_MAP_SIZE;
    const sh = dir.shadow;
    dir.castShadow = true;
    sh.mapSize.set(size, size);
    sh.camera.left = -SUN_SHADOW_HALF_M;
    sh.camera.right = SUN_SHADOW_HALF_M;
    sh.camera.top = SUN_SHADOW_HALF_M;
    sh.camera.bottom = -SUN_SHADOW_HALF_M;
    sh.bias = -SUN_SHADOW_DEPTH_BIAS;
    sh.normalBias = SUN_SHADOW_NORMAL_BIAS_M;
    // The pass is asked for frame by frame (below), never left running.
    sh.autoUpdate = false;
    sunShadowUniforms.uSunShadowTexel.value = 1 / size;
    sunShadowUniforms.uSunShadowMatrix.value = sh.matrix;
    return () => {
      sunShadowUniforms.uSunShadowOn.value = 0;
      sunShadowUniforms.uSunShadowMap.value = null;
      celestialRayUniforms.uMoonLight.value.set(0, 0, 0);
    };
  }, [gl]);

  useFrame(({ camera, scene }, dt) => {
    const pose = getEarthPose();
    const sun = pose.sun;
    pointRef.current?.position.set(sun[0], sun[1], sun[2]);

    const ray = celestialRayAt([camera.position.x, camera.position.y, camera.position.z], pose);

    // The ground shader lights itself: hand it the Moon and its light.
    celestialRayUniforms.uRayMoon.value = ray.source === 'moon' ? 1 : 0;
    celestialRayUniforms.uMoonPos.value.set(pose.moon[0], pose.moon[1], pose.moon[2]);
    celestialRayUniforms.uEarthCenter.value.set(pose.center[0], pose.center[1], pose.center[2]);
    const [mr, mg, mb] = moonlightColor();
    _moonLinear.setRGB(mr, mg, mb, THREE.SRGBColorSpace);
    celestialRayUniforms.uMoonLight.value
      .set(_moonLinear.r, _moonLinear.g, _moonLinear.b)
      .multiplyScalar(MOONLIGHT_INTENSITY * ray.moonOutput * GROUND_GAIN);

    updateUnderwater(camera.position, ray);

    const dir = dirRef.current;
    if (!dir) return;
    // Aim from the active body toward what the camera sees, so the light's
    // direction matches the ground shader's per-pixel direction.
    target.position.copy(camera.position);
    target.updateMatrixWorld();
    dir.position.copy(camera.position);
    dir.position.x += ray.toSource[0] * SUN_SHADOW_STANDOFF_M;
    dir.position.y += ray.toSource[1] * SUN_SHADOW_STANDOFF_M;
    dir.position.z += ray.toSource[2] * SUN_SHADOW_STANDOFF_M;
    // The planet itself is not in the traced box, so the ray fades as its
    // body sets at the camera, on the same local horizon the sky uses.
    dir.intensity = ray.intensity;
    dir.color.setRGB(ray.color[0], ray.color[1], ray.color[2], THREE.SRGBColorSpace);

    // New bodies take their place in the light.
    markIn.current -= dt;
    if (markIn.current <= 0) { markIn.current = MARK_EVERY_S; markSunShadows(scene); markSubmerged(scene, camera.position); }

    // Trace the rays only while there is light to block.
    const resting = latch.step(dt, renderGovernor.pressure() === 'strained');
    // Out of the air there is still something to trace on the Moon and aboard a ship.
    const grounded = ray.spaceMix > 0 && !!footingAt(worldToEarthLocal([camera.position.x, camera.position.y, camera.position.z], pose), pose);
    // Without the renderer's shadow pass the map is never redrawn, and an
    // old map would leave shadows behind as the Earth moves: trace nothing.
    const light = isLightBuilderMode();
    // Also spares every lit surface its look into the map.
    dir.castShadow = !light;
    const active = !light && gl.shadowMap.enabled
      && sunShadowActive({ light: ray.intensity, spaceMix: grounded ? 0 : ray.spaceMix, resting });
    const sh = dir.shadow;
    if (active !== tracing.current) {
      tracing.current = active;
      // At rest the box is closed to nothing, so the last map holds no
      // shadow at all rather than a stale one.
      sh.camera.near = active ? SUN_SHADOW_STANDOFF_M - SUN_SHADOW_DEPTH_M : 0.01;
      sh.camera.far = active ? SUN_SHADOW_STANDOFF_M + SUN_SHADOW_DEPTH_M : 0.02;
      sh.camera.updateProjectionMatrix();
      sh.needsUpdate = true;
    } else if (active) {
      sh.needsUpdate = true;
    }
    sunShadowUniforms.uSunShadowMap.value = sh.map ? sh.map.texture : null;
    sunShadowUniforms.uSunShadowOn.value = active && sh.map ? 1 : 0;
  });
  return (
    <>
      <pointLight
        ref={pointRef}
        position={initial}
        intensity={4500}
        decay={2}
        color={SUN_LIGHT_COLOR}
      />
      <primitive object={target} />
      <directionalLight
        ref={dirRef}
        target={target}
        intensity={SUNLIGHT_INTENSITY}
        color={SUN_LIGHT_COLOR}
      />
    </>
  );
}
