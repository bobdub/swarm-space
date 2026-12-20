import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getEarthPose } from '@/lib/brain/earth';
import { COSMO_COMPOUNDS } from '@/lib/brain/cosmoChemistry';
import { skyCadenceAt } from '@/lib/brain/skyCadence';

const SUN_LIGHT_COLOR = COSMO_COMPOUNDS.sun.color;

/**
 * Strength of the sunlight that reaches the ground. The point light below
 * fades with the square of distance, and after the world was scaled up the
 * Sun sits ~10 km from the village, so on its own it lit standard materials
 * (trees, villagers, stations, homes) at ~0.00005 and they read as black.
 * Sunlight is parallel at that range, so this directional light carries it.
 */
const SUNLIGHT_INTENSITY = 2.2;
/** How far toward the Sun the directional light sits from the camera (m). Only its direction counts. */
const SUNLIGHT_OFFSET_M = 500;

const _toSun = new THREE.Vector3();

/**
 * The scene's real Sun. It is not static: it rides the solar system along
 * Earth's galactic orbit while Earth revolves around it, so its position
 * is read from the shared-epoch pose every frame.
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
  useFrame(({ camera }) => {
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
    dir.position.copy(camera.position).addScaledVector(_toSun, SUNLIGHT_OFFSET_M);
    // The planet casts no shadow here, so fade the light out as the Sun
    // sets at the camera, on the same local horizon the sky uses. Without
    // this, sun-facing walls would stay lit through the Earth at night.
    const { daylight } = skyCadenceAt(
      [camera.position.x, camera.position.y, camera.position.z],
      pose,
    );
    dir.intensity = SUNLIGHT_INTENSITY * daylight;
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
