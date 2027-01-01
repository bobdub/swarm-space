/**
 * EmberAnimalLayer — draws the living beasts of Ember's Brew where
 * `lib/brain/emberIsle/emberAnimals.ts` says they are: a cow grazes and
 * walks, a wolf sits, prowls and curls down, a frog or a toad hops. Each is
 * a few meshes that move; far away they are left out.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { at, frameQuat } from '@/components/brain/sea/JettyMesh';
import { getEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { emberAnimalPose, emberAnimalsAt, type EmberAnimal, type EmberAnimalKind } from '@/lib/brain/emberIsle/emberAnimals';
import { emberIsleNormal } from '@/lib/brain/emberIsle/emberIslePlan';
import { subscribeNatureEvents } from '@/lib/world/natureEventsStore';
import { farFromEmber } from './emberFar';
import { mergeParts } from './emberIsleProps';
import { EMBER_BEASTS } from './emberIsleThings';

const VIEW_M = 130;
/** How often it is seen who lives (ms). */
const LOOK_MS = 10_000;
/** How fast a body changes how it holds itself (1/s). */
const EASE = 3;
/** Metres a leg carries it from one step to the next, how far it swings, and how high and far a hop goes (m). */
const STRIDE_M: Record<EmberAnimalKind, number> = { cow: 1.1, wolf: 0.9, frog: 0.7, toad: 0.35 };
const SWING = 0.42, HOP_M = { frog: 0.28, toad: 0.09 };

type Shapes = Record<'body' | 'head' | 'leg' | 'sitting', THREE.BufferGeometry | null>;
function shapesOf(kind: EmberAnimalKind): Shapes {
  const beast = EMBER_BEASTS[kind]();
  return {
    body: mergeParts(beast.body), head: beast.head ? mergeParts(beast.head.parts) : null,
    leg: beast.leg ? mergeParts(beast.leg.parts) : null, sitting: beast.sitting ? mergeParts(beast.sitting) : null,
  };
}

const eye = new THREE.Vector3(), here = new THREE.Vector3();

const Beast = memo(function Beast({ animal, middle, shapes, material }: { animal: EmberAnimal; middle: THREE.Vector3; shapes: Shapes; material: THREE.Material }) {
  const { kind, size } = animal;
  const beast = useMemo(() => EMBER_BEASTS[kind](), [kind]);
  const group = useRef<THREE.Group>(null), up = useRef<THREE.Group>(null), sit = useRef<THREE.Mesh>(null), head = useRef<THREE.Mesh>(null);
  const legs = useRef<(THREE.Mesh | null)[]>([]);
  const held = useRef({ low: 0, nod: 0, first: true });
  useFrame(({ camera }, dt) => {
    const g = group.current, body = up.current;
    if (!g || !body) return;
    if (farFromEmber(camera, g.parent)) { g.visible = false; return; }
    const seconds = getEarthPoseTime(), pose = emberAnimalPose(animal, seconds), h = held.current;
    g.position.copy(at(pose.normal, pose.elevation)).sub(middle);
    g.visible = eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(g.getWorldPosition(here)) < VIEW_M;
    if (!g.visible) return;
    const ahead = emberIsleNormal(pose.m[0] - pose.dir[0], pose.m[1] - pose.dir[1]);
    g.quaternion.slerp(frameQuat(pose.normal, ahead.map((v, i) => v - pose.normal[i]) as Vec3), h.first ? 1 : Math.min(1, dt * EASE * 1.5));
    const walks = pose.act === 'walk', rests = pose.act === 'rest';
    const breath = Math.sin(((seconds % 1000) / (rests ? 4.5 : 2.8)) * Math.PI * 2);
    const k = h.first ? 1 : Math.min(1, dt * EASE);
    h.first = false;
    if (kind === 'frog' || kind === 'toad') {
      const hop = walks ? (pose.gone / STRIDE_M[kind]) % 1 : 0;
      body.position.y = walks ? HOP_M[kind] * Math.sin(hop * Math.PI) : 0;
      body.rotation.x = walks ? -0.35 * Math.cos(hop * Math.PI) : 0;
      body.scale.set(1 + 0.02 * breath, rests ? 0.93 : 1, 1 + 0.02 * breath);
      return;
    }
    // Lying down, it sinks onto its folded legs.
    h.low += ((rests ? 1 : 0) - h.low) * k;
    // A cow holds its head up to walk and rest, and down to graze; a wolf the other way round, on a trail.
    h.nod += ((kind === 'cow' ? (pose.act === 'feed' ? 0.05 * breath : rests ? -0.55 : -0.7) : walks ? 0.35 : 0) - h.nod) * k;
    if (sit.current) { sit.current.visible = pose.act === 'feed'; body.visible = !sit.current.visible; }
    body.position.y = -(kind === 'cow' ? 0.6 : 0.42) * h.low + (walks ? 0.02 * Math.abs(Math.sin((pose.gone / STRIDE_M[kind]) * Math.PI * 2)) : 0);
    if (head.current) head.current.rotation.x = h.nod;
    legs.current.forEach((leg, i) => {
      if (!leg) return;
      leg.rotation.x = walks ? SWING * Math.sin((pose.gone / STRIDE_M[kind]) * Math.PI * 2 + (i === 0 || i === 3 ? 0 : Math.PI)) : 0;
      leg.scale.y = 1 - 0.76 * h.low;
    });
  });
  return (
    <group ref={group}>
      <group scale={size}>
        {shapes.sitting && <mesh ref={sit} geometry={shapes.sitting} material={material} castShadow receiveShadow dispose={null} />}
        <group ref={up}>
          <mesh geometry={shapes.body!} material={material} castShadow receiveShadow dispose={null} />
          {shapes.head && <mesh ref={head} position={beast.head!.at} geometry={shapes.head} material={material} castShadow dispose={null} />}
          {shapes.leg && beast.leg!.hips.map((hip, i) => (
            <mesh key={i} ref={(m) => { legs.current[i] = m; }} position={hip} geometry={shapes.leg!} material={material} castShadow dispose={null} />
          ))}
        </group>
      </group>
    </group>
  );
});

const same = (a: EmberAnimal, b: EmberAnimal | undefined) => !!b && a.id === b.id && a.beside === b.beside && Math.abs(a.size - b.size) < 0.005;

export function EmberAnimalLayer({ middle }: { middle: THREE.Vector3 }) {
  const [animals, setAnimals] = useState(() => emberAnimalsAt());
  useEffect(() => {
    const look = () => setAnimals((was) => {
      const now = emberAnimalsAt();
      return now.length === was.length && now.every((a, i) => same(a, was[i])) ? was : now;
    });
    const timer = window.setInterval(look, LOOK_MS), off = subscribeNatureEvents(look);
    return () => { window.clearInterval(timer); off(); };
  }, []);
  const shapes = useMemo(() => ({ cow: shapesOf('cow'), wolf: shapesOf('wolf'), frog: shapesOf('frog'), toad: shapesOf('toad') }), []);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), []);
  useEffect(() => () => {
    material.dispose();
    for (const s of Object.values(shapes)) for (const g of Object.values(s)) g?.dispose();
  }, [shapes, material]);
  return <>{animals.map((a) => <Beast key={a.id} animal={a} middle={middle} shapes={shapes[a.kind]} material={material} />)}</>;
}
