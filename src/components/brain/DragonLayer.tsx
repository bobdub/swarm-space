import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { EARTH_RADIUS, earthLocalToWorld, getEarthPose, getEarthPoseTime } from '@/lib/brain/earth';
import { dragonFlightAt, dragonHabitat, dragonLivesAt, dragonRoostElevation, DRAGON_ROOST_RADIUS_M, DRAGON_ROOST_TOP_M } from '@/lib/brain/dragons';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { buildDragonMountainGeometry } from '@/lib/brain/terrainGeometry';
import { OBSERVATION_PALETTES, detectDefaultChannel } from '@/lib/brain/observationBias';
import { useGovernedFrame } from './useGovernedFrame';
import { EMBER_ISLE_CENTRE } from '@/lib/brain/emberIsle/emberIsleSite';
import { buildDragonGeometry } from './dragonGeometry';
import { buildEmberThrone } from './emberThroneGeometry';

/** The mountain is in sight this far off (m): from all of the island of Ember's Brew. */
const VIEW_M = 1700;
/** Drawn after the sky (−1), whose shell of air is lower than the summit and would cover it. */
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
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83, transparent: true, side: THREE.DoubleSide }), []);
  const throne = useMemo(buildEmberThrone, []);
  const mountain = useMemo(buildDragonMountainGeometry, []);
  /** The mountain is in Earth-local axes; the rest stands on the pole. */
  const unturn = useMemo(() => rotation.clone().invert(), [rotation]);
  const ice = useMemo(() => new THREE.Color().setRGB(...OBSERVATION_PALETTES[detectDefaultChannel()].ice, THREE.SRGBColorSpace), []);
  /** Turns the castle's gate towards the island. */
  const gateYaw = useMemo(() => {
    const v = new THREE.Vector3(...EMBER_ISLE_CENTRE).applyQuaternion(rotation.clone().invert());
    return Math.atan2(v.x, v.z);
  }, [rotation]);
  const position = useMemo(() => new THREE.Vector3(), []);
  const poseQ = useMemo(() => new THREE.Quaternion(), []);
  useEffect(() => registerDeckSurface({ id: 'polar-dragon-roost', elevationAt: n => dragonRoostElevation(n, habitat) }), [habitat]);
  useEffect(() => () => { geometry.body.dispose(); geometry.wing.dispose(); throne.dispose(); mountain.dispose(); material.dispose(); }, [geometry, throne, mountain, material]);

  useGovernedFrame('ambiance', 'polar-dragons', ({ camera }) => {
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
    <mesh geometry={mountain} quaternion={unturn} renderOrder={OVER_SKY} dispose={null}>
      <meshStandardMaterial color={ice} emissive={ice} emissiveIntensity={0.12} roughness={0.95} transparent polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-16} />
    </mesh>
    {/* The mountain is ground (`terrainMesh.ts`); this is its flat, walkable summit. */}
    <mesh position={[0, DRAGON_ROOST_TOP_M - 20, 0]} renderOrder={OVER_SKY}>
      <cylinderGeometry args={[DRAGON_ROOST_RADIUS_M, 32, 40, 48]} />
      <meshStandardMaterial color="#c2d4dc" roughness={0.93} transparent />
    </mesh>
    <mesh position={[0, DRAGON_ROOST_TOP_M + 0.4, 0]} rotation={[Math.PI / 2, 0, 0]} renderOrder={OVER_SKY}>
      <torusGeometry args={[5.5, 0.55, 6, 24]} />
      <meshStandardMaterial color="#636d76" roughness={1} transparent />
    </mesh>
    <mesh ref={egg} position={[0, DRAGON_ROOST_TOP_M + 1.7, 0]} scale={[1.15, 1.7, 1.15]} renderOrder={OVER_SKY} visible={false}>
      <sphereGeometry args={[1, 20, 14]} />
      <meshStandardMaterial color="#b9c8cb" roughness={0.85} transparent />
    </mesh>
    <mesh geometry={throne} position={[0, DRAGON_ROOST_TOP_M, 0]} rotation={[0, gateYaw, 0]} renderOrder={OVER_SKY} dispose={null}>
      <meshStandardMaterial vertexColors roughness={0.7} transparent />
    </mesh>
    {[0, 1].map(slot => <group key={slot} ref={g => { dragons.current[slot] = g; }}>
      <mesh geometry={geometry.body} material={material} renderOrder={OVER_SKY} dispose={null} />
      {[-1, 1].map((side, i) => <group key={side} position={[side * 2, 0.5, -1.5]} ref={g => { wings.current[slot * 2 + i] = g; }}>
        <mesh geometry={geometry.wing} material={material} renderOrder={OVER_SKY} scale={[side, 1, 1]} dispose={null} />
      </group>)}
    </group>)}
  </group>;
}