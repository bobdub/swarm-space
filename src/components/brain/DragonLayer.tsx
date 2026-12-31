import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { EARTH_RADIUS, earthLocalToWorld, getEarthPose, getEarthPoseTime } from '@/lib/brain/earth';
import { dragonFlightAt, dragonHabitat, dragonLivesAt, dragonRoostElevation, DRAGON_EGG_XZ, DRAGON_ROOST_TOP_M } from '@/lib/brain/dragons';
import { confineDragonMonument, dragonMonumentTop, monumentCameraReach, DRAGON_NEST_XZ } from '@/lib/brain/dragonRoost';
import { seaLevelAt } from '@/lib/brain/sea/seaSurface';
import { SWIM_FEET_DEPTH } from '@/lib/brain/groundHeight';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { useGovernedFrame } from './useGovernedFrame';
import { buildDragonGeometry, DRAGON_HIP_Y, DRAGON_LEG_TUCK } from './dragonGeometry';
import { buildDragonRoostGeometry, buildRoostStoneMaterial } from './dragonRoostGeometry';

/** The roost and its dragons are drawn this near (m): in sight from the air and from low orbit. */
const VIEW_M = 1700;
/** Drawn after the sky (−1), whose shell of air is lower than the dragons fly and would cover them.
 *  Only transparent materials keep this order. */
const OVER_SKY = 1;

const UP = new THREE.Vector3(0, 1, 0);
const LEVEL = new THREE.Quaternion();

/** Two fixed slots; no React updates, peer messages, wildlife changes or new lights. */
export function DragonLayer() {
  const root = useRef<THREE.Group>(null);
  const dragons = useRef<(THREE.Group | null)[]>([]);
  const wings = useRef<(THREE.Group | null)[]>([]);
  const legs = useRef<(THREE.Mesh | null)[]>([]);
  const egg = useRef<THREE.Mesh>(null);
  const habitat = useMemo(dragonHabitat, []);
  const rotation = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...habitat)), [habitat]);
  const geometry = useMemo(buildDragonGeometry, []);
  const roost = useMemo(buildDragonRoostGeometry, []);
  const stone = useMemo(buildRoostStoneMaterial, []);
  const gleam = useMemo(() => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true }), []);
  const aura = useMemo(() => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false }), []);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83, transparent: true, side: THREE.DoubleSide }), []);
  const position = useMemo(() => new THREE.Vector3(), []);
  const poseQ = useMemo(() => new THREE.Quaternion(), []);
  const lean = useMemo(() => new THREE.Quaternion(), []);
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
  useEffect(() => () => { geometry.body.dispose(); geometry.legs.dispose(); geometry.wing.dispose(); material.dispose(); roost.rock.dispose(); roost.light.dispose(); roost.halo.dispose(); roost.throne.dispose(); stone.dispose(); gleam.dispose(); aura.dispose(); }, [geometry, material, roost, stone, gleam, aura]);

  // Every frame, like the Earth's own mesh: the rock stands in it, and a late pose would show.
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
      // Far from the pole, level with the sea under it.
      if (flight.tilt > 0) group.quaternion.premultiply(lean.setFromUnitVectors(UP, position.set(flight.x, flight.y + EARTH_RADIUS, flight.z).normalize()).slerp(LEVEL, 1 - flight.tilt));
      group.scale.setScalar(flight.scale);
      legs.current[slot]?.scale.setY(1 - DRAGON_LEG_TUCK * flight.fold);
      for (let side = 0; side < 2; side++) {
        const wing = wings.current[slot * 2 + side];
        if (!wing) continue;
        // Folded: swept back along the body, drawn in, and sloped like a roof over its flanks.
        const out = side === 0 ? -1 : 1, { fold } = flight;
        wing.rotation.set(0, -out * 1.45 * fold, out * (flight.wing - 0.65 * fold), 'ZYX');
        wing.scale.set(1 - 0.35 * fold, 1, 1 - 0.68 * fold);
      }
    }
    if (egg.current) egg.current.visible = lives.some(l => l.egg);
  });
  return <group ref={root} visible={false} name="Polar dragons">
    {/* The Magical Eye on its summit: Ember's Throne. */}
    <mesh geometry={roost.rock} material={stone} renderOrder={OVER_SKY} dispose={null} />
    <mesh geometry={roost.throne} material={stone} renderOrder={OVER_SKY} dispose={null} />
    <mesh geometry={roost.light} material={gleam} renderOrder={OVER_SKY} dispose={null} userData={{ sunShadow: false }} />
    <mesh geometry={roost.halo} material={aura} renderOrder={OVER_SKY + 1} dispose={null} userData={{ sunShadow: false }} />
    <mesh position={[DRAGON_NEST_XZ[0], DRAGON_ROOST_TOP_M + 0.4, DRAGON_NEST_XZ[1]]} rotation={[Math.PI / 2, 0, 0]} renderOrder={OVER_SKY} receiveShadow>
      <torusGeometry args={[5.5, 0.55, 6, 24]} />
      <meshStandardMaterial color="#636d76" roughness={1} emissive="#3a3444" emissiveIntensity={0.7} transparent />
    </mesh>
    <mesh ref={egg} position={[DRAGON_EGG_XZ[0], DRAGON_ROOST_TOP_M + 1.7, DRAGON_EGG_XZ[1]]} scale={[1.15, 1.7, 1.15]} renderOrder={OVER_SKY} visible={false}>
      <sphereGeometry args={[1, 20, 14]} />
      <meshStandardMaterial color="#b9c8cb" roughness={0.85} emissive="#6f6a86" emissiveIntensity={0.6} transparent />
    </mesh>
    {[0, 1].map(slot => <group key={slot} ref={g => { dragons.current[slot] = g; }}>
      <mesh geometry={geometry.body} material={material} renderOrder={OVER_SKY} dispose={null} />
      <mesh ref={m => { legs.current[slot] = m; }} geometry={geometry.legs} material={material} position={[0, DRAGON_HIP_Y, 0]} renderOrder={OVER_SKY} dispose={null} />
      {[-1, 1].map((side, i) => <group key={side} position={[side * 2, 0.5, -1.5]} ref={g => { wings.current[slot * 2 + i] = g; }}>
        <mesh geometry={geometry.wing} material={material} renderOrder={OVER_SKY} scale={[side, 1, 1]} dispose={null} />
      </group>)}
    </group>)}
  </group>;
}