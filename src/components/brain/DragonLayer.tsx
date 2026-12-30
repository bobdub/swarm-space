import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { EARTH_RADIUS, earthLocalToWorld, getEarthPose, getEarthPoseTime } from '@/lib/brain/earth';
import { dragonFlightAt, dragonHabitat, dragonLivesAt, dragonRoostElevation, DRAGON_ROOST_TOP_M } from '@/lib/brain/dragons';
import { confineDragonMonument, dragonMonumentTop, monumentCameraReach, DRAGON_NEST_XZ } from '@/lib/brain/dragonRoost';
import { seaLevelAt } from '@/lib/brain/sea/seaSurface';
import { SWIM_FEET_DEPTH } from '@/lib/brain/groundHeight';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { buildDragonMountainGeometry } from '@/lib/brain/terrainGeometry';
import { OBSERVATION_PALETTES, detectDefaultChannel } from '@/lib/brain/observationBias';
import { useGovernedFrame } from './useGovernedFrame';
import { buildDragonGeometry } from './dragonGeometry';
import { buildDragonRoostGeometry, buildRoostStoneMaterial } from './dragonRoostGeometry';

/** The mountain is in sight this far off (m): from all of the island of Ember's Brew. */
const VIEW_M = 1700;
/** Drawn after the sky (−1), whose shell of air is lower than the summit and would cover it.
 *  Only transparent materials keep this order. */
const OVER_SKY = 1;

/** Two fixed slots; no React updates, peer messages, wildlife changes or new lights. */
export function DragonLayer() {
  const root = useRef<THREE.Group>(null);
  const dragons = useRef<(THREE.Group | null)[]>([]);
  const wings = useRef<(THREE.Group | null)[]>([]);
  const egg = useRef<THREE.Mesh>(null);
  const habitat = useMemo(dragonHabitat, []);
  const rotation = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...habitat)), [habitat]);
  const geometry = useMemo(buildDragonGeometry, []);
  const mountain = useMemo(buildDragonMountainGeometry, []);
  /** The mountain is in Earth-local axes; the rest stands on the pole. */
  const unturn = useMemo(() => rotation.clone().invert(), [rotation]);
  const ice = useMemo(() => new THREE.Color().setRGB(...OBSERVATION_PALETTES[detectDefaultChannel()].ice, THREE.SRGBColorSpace), []);
  const roost = useMemo(buildDragonRoostGeometry, []);
  const stone = useMemo(buildRoostStoneMaterial, []);
  const gleam = useMemo(() => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true }), []);
  const aura = useMemo(() => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false }), []);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83, transparent: true, side: THREE.DoubleSide }), []);
  const position = useMemo(() => new THREE.Vector3(), []);
  const poseQ = useMemo(() => new THREE.Quaternion(), []);
  useEffect(() => {
    const clean = [
      registerDeckSurface({
        id: 'polar-dragon-roost',
        solid: true,
        elevationAt: n => {
          const h = dragonRoostElevation(n, habitat);
          return h !== null && h >= seaLevelAt(n) - SWIM_FEET_DEPTH ? h : null;
        },
        confine: (n, feet, radius) => confineDragonMonument(n, habitat, feet, radius),
      }),
      registerDeckSurface({
        id: 'polar-dragon-monument',
        elevationAt: n => dragonMonumentTop(n, habitat),
        cameraReach: (from, to, feet) => monumentCameraReach(from, to, habitat, feet),
      }),
    ];
    return () => clean.forEach(unregister => unregister());
  }, [habitat]);
  useEffect(() => () => { geometry.body.dispose(); geometry.wing.dispose(); mountain.dispose(); material.dispose(); roost.rock.dispose(); roost.light.dispose(); roost.halo.dispose(); roost.throne.dispose(); stone.dispose(); gleam.dispose(); aura.dispose(); }, [geometry, mountain, material, roost, stone, gleam, aura]);

  // Every frame, like the Earth's own mesh: the mountain lies on it, and a late pose would show through.
  useFrame(({ camera }) => {
    if (!root.current) return;
    const pose = getEarthPose();
    const p = earthLocalToWorld(habitat.map(v => v * EARTH_RADIUS) as [number, number, number], pose);
    position.set(...p);
    // No animal work or draw calls beyond the polar region, or in a hidden tab.
    root.current.visible = !document.hidden && camera.position.distanceToSquared(position) < VIEW_M * VIEW_M;
    if (!root.current.visible) return;
    root.current.position.copy(position);
    poseQ.set(...pose.spinQuat).multiply(rotation);
    root.current.quaternion.copy(poseQ);
  });
  useGovernedFrame('ambiance', 'polar-dragons', () => {
    if (!root.current?.visible) return;
    const t = getEarthPoseTime();
    const lives = dragonLivesAt(t);
    for (let slot = 0; slot < 2; slot++) {
      const group = dragons.current[slot];
      const life = lives[slot];
      if (!group) continue;
      group.visible = !!life?.alive;
      if (!life?.alive) continue;
      const flight = dragonFlightAt(life, t);
      group.position.set(flight.x, flight.y, flight.z);
      group.rotation.set(0, flight.heading, flight.bank);
      group.scale.setScalar(flight.scale);
      for (let side = 0; side < 2; side++) {
        const wing = wings.current[slot * 2 + side];
        if (wing) wing.rotation.z = (side === 0 ? -1 : 1) * flight.wing;
      }
    }
    if (egg.current) egg.current.visible = lives.some(l => l.egg);
  });
  return <group ref={root} visible={false} name="Polar dragons">
    {/* The mountain is ground (`terrainMesh.ts`), drawn again here over the sky. */}
    <mesh geometry={mountain} quaternion={unturn} renderOrder={OVER_SKY} dispose={null}>
      <meshStandardMaterial color={ice} emissive={ice} emissiveIntensity={0.12} roughness={0.95} transparent polygonOffset polygonOffsetFactor={-10} polygonOffsetUnits={-40} />
    </mesh>
    {/* The Magical Eye on its summit: Ember's Throne. */}
    <mesh geometry={roost.rock} material={stone} renderOrder={OVER_SKY} dispose={null} />
    <mesh geometry={roost.throne} material={stone} renderOrder={OVER_SKY} dispose={null} />
    <mesh geometry={roost.light} material={gleam} renderOrder={OVER_SKY} dispose={null} userData={{ sunShadow: false }} />
    <mesh geometry={roost.halo} material={aura} renderOrder={OVER_SKY + 1} dispose={null} userData={{ sunShadow: false }} />
    <mesh position={[DRAGON_NEST_XZ[0], DRAGON_ROOST_TOP_M + 0.4, DRAGON_NEST_XZ[1]]} rotation={[Math.PI / 2, 0, 0]} renderOrder={OVER_SKY} receiveShadow>
      <torusGeometry args={[5.5, 0.55, 6, 24]} />
      <meshStandardMaterial color="#636d76" roughness={1} emissive="#3a3444" emissiveIntensity={0.7} transparent />
    </mesh>
    <mesh ref={egg} position={[DRAGON_NEST_XZ[0], DRAGON_ROOST_TOP_M + 1.7, DRAGON_NEST_XZ[1]]} scale={[1.15, 1.7, 1.15]} renderOrder={OVER_SKY} visible={false}>
      <sphereGeometry args={[1, 20, 14]} />
      <meshStandardMaterial color="#b9c8cb" roughness={0.85} emissive="#6f6a86" emissiveIntensity={0.6} transparent />
    </mesh>
    {[0, 1].map(slot => <group key={slot} ref={g => { dragons.current[slot] = g; }}>
      <mesh geometry={geometry.body} material={material} renderOrder={OVER_SKY} dispose={null} />
      {[-1, 1].map((side, i) => <group key={side} position={[side * 2, 0.5, -1.5]} ref={g => { wings.current[slot * 2 + i] = g; }}>
        <mesh geometry={geometry.wing} material={material} renderOrder={OVER_SKY} scale={[side, 1, 1]} dispose={null} />
      </group>)}
    </group>)}
  </group>;
}