import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { EARTH_RADIUS, earthLocalToWorld, getEarthPose, getEarthPoseTime } from '@/lib/brain/earth';
import { dragonFlightAt, dragonHabitat, dragonLivesAt, dragonRoostElevation, DRAGON_ROOST_RADIUS_M, DRAGON_ROOST_TOP_M } from '@/lib/brain/dragons';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { useGovernedFrame } from './useGovernedFrame';
import { buildDragonGeometry } from './dragonGeometry';

/** Two fixed slots; no React updates, peer messages, wildlife changes or new lights. */
export function DragonLayer() {
  const root = useRef<THREE.Group>(null);
  const dragons = useRef<(THREE.Group | null)[]>([]);
  const wings = useRef<(THREE.Group | null)[]>([]);
  const egg = useRef<THREE.Mesh>(null);
  const habitat = useMemo(dragonHabitat, []);
  const rotation = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...habitat)), [habitat]);
  const geometry = useMemo(buildDragonGeometry, []);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83, side: THREE.DoubleSide }), []);
  const position = useMemo(() => new THREE.Vector3(), []);
  const poseQ = useMemo(() => new THREE.Quaternion(), []);
  useEffect(() => registerDeckSurface({ id: 'polar-dragon-roost', elevationAt: n => dragonRoostElevation(n, habitat) }), [habitat]);
  useEffect(() => () => { geometry.body.dispose(); geometry.wing.dispose(); material.dispose(); }, [geometry, material]);

  useGovernedFrame('ambiance', 'polar-dragons', ({ camera }) => {
    if (!root.current) return;
    const pose = getEarthPose();
    const p = earthLocalToWorld(habitat.map(v => v * EARTH_RADIUS) as [number, number, number], pose);
    position.set(...p);
    // No animal work or draw calls beyond the polar region, or in a hidden tab.
    root.current.visible = !document.hidden && camera.position.distanceToSquared(position) < 750 * 750;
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
    {/* Solid ice from below the ocean floor to a flat, walkable polar shelf. */}
    <mesh position={[0, -12, 0]} receiveShadow>
      <cylinderGeometry args={[DRAGON_ROOST_RADIUS_M, 32, 40, 48]} />
      <meshStandardMaterial color="#c2d4dc" roughness={0.93} />
    </mesh>
    <mesh position={[0, DRAGON_ROOST_TOP_M + 0.4, 0]} rotation={[Math.PI / 2, 0, 0]} receiveShadow>
      <torusGeometry args={[5.5, 0.55, 6, 24]} />
      <meshStandardMaterial color="#636d76" roughness={1} />
    </mesh>
    <mesh ref={egg} position={[0, DRAGON_ROOST_TOP_M + 1.7, 0]} scale={[1.15, 1.7, 1.15]} visible={false}>
      <sphereGeometry args={[1, 20, 14]} />
      <meshStandardMaterial color="#b9c8cb" roughness={0.85} />
    </mesh>
    {[0, 1].map(slot => <group key={slot} ref={g => { dragons.current[slot] = g; }}>
      <mesh geometry={geometry.body} material={material} dispose={null} />
      {[-1, 1].map((side, i) => <group key={side} position={[side * 2, 0.5, -1.5]} ref={g => { wings.current[slot * 2 + i] = g; }}>
        <mesh geometry={geometry.wing} material={material} scale={[side, 1, 1]} dispose={null} />
      </group>)}
    </group>)}
  </group>;
}