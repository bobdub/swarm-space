import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getEarthPose } from '@/lib/brain/earth';
import { COSMO_COMPOUNDS } from '@/lib/brain/cosmoChemistry';
import { skyCadenceAt } from '@/lib/brain/skyCadence';
import { renderGovernor } from '@/lib/brain/renderGovernor';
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
import { markSunShadows, sunShadowUniforms } from './sunShadowBinding';

const SUN_LIGHT_COLOR = COSMO_COMPOUNDS.sun.color;

/**
 * Strength of the sunlight that reaches the ground. The point light below
 * fades with the square of distance, and after the world was scaled up the
 * Sun sits ~10 km from the village, so on its own it lit standard materials
 * (trees, villagers, stations, homes) at ~0.00005 and they read as black.
 * Sunlight is parallel at that range, so this directional light carries it.
 */
const SUNLIGHT_INTENSITY = 2.2;
/** Seconds between looks for new bodies standing in the light. */
const MARK_EVERY_S = 0.5;

const _toSun = new THREE.Vector3();

/**
 * The scene's real Sun. It is not static: it rides the solar system along
 * Earth's galactic orbit while Earth revolves around it, so its position
 * is read from the shared-epoch pose every frame.
 *
 * Its parallel rays are also the world's shadows (`lib/brain/sunShadow.ts`):
 * the light records the first surface each ray meets in a box that follows
 * the viewer, and everything lit (water, ground, decks, walls, people)
 * loses the direct ray behind it. No object is listed by hand.
 *
 * Visual only: nothing in physics, the field engine or game logic reads
 * these lights. Both follow `EarthPose.sun`, the same source the terrain
 * shader uses, and the directional light fades with the sky's local
 * daylight, so lit objects and the ground agree on day and night.
 */
export function SunLight() {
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
    const was = { enabled: gl.shadowMap.enabled, type: gl.shadowMap.type };
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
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
      gl.shadowMap.enabled = was.enabled;
      gl.shadowMap.type = was.type;
    };
  }, [gl]);

  useFrame(({ camera, scene }, dt) => {
    const pose = getEarthPose();
    const sun = pose.sun;
    pointRef.current?.position.set(sun[0], sun[1], sun[2]);
    const dir = dirRef.current;
    if (!dir) return;
    // Aim from the Sun toward what the camera sees, so the light's
    // direction matches the terrain shader's per-pixel `uSunPos - pos`.
    _toSun.set(sun[0], sun[1], sun[2]).sub(camera.position).normalize();
    target.position.copy(camera.position);
    target.updateMatrixWorld();
    dir.position.copy(camera.position).addScaledVector(_toSun, SUN_SHADOW_STANDOFF_M);
    // The planet itself is not in the traced box, so fade the light out as
    // the Sun sets at the camera, on the same local horizon the sky uses.
    // Without this, sun-facing walls would stay lit through the Earth at night.
    const { daylight, spaceMix } = skyCadenceAt(
      [camera.position.x, camera.position.y, camera.position.z],
      pose,
    );
    dir.intensity = SUNLIGHT_INTENSITY * daylight;

    // New bodies take their place in the light.
    markIn.current -= dt;
    if (markIn.current <= 0) { markIn.current = MARK_EVERY_S; markSunShadows(scene); }

    // Trace the rays only while there is sunlight to block.
    const resting = latch.step(dt, renderGovernor.pressure() === 'strained');
    const active = sunShadowActive({ daylight, spaceMix, resting });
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
