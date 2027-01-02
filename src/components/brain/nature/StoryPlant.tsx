/**
 * StoryPlant — a living tree or flower of Ember's Brew with the story's own
 * look (`lib/brain/emberIsle/emberPlants.ts`). It shakes, falls, fades and
 * bears fruit by the same rules as any wild tree (`NatureLayer`'s `Tree`).
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { BuilderBlock } from '@/lib/brain/builderBlockEngine';
import type { EmberPropKind } from '@/lib/brain/emberIsle/emberIslePlan';
import { fruitAt, isFruitPicked } from '@/lib/brain/nature/natureGrowth';
import { STUMP_FADE_MS, TOPPLE_MS, getTreeChop } from '@/lib/world/treeChopStore';
import { EMBER_LIVING_PARTS, mergeParts } from '../emberIsleProps';
import { EMBER_PLANT_FRUIT } from '../emberIsleThings';

const MATERIAL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
/** There are few looks, so each is made once and kept. */
const made = new Map<string, THREE.BufferGeometry | null>();
function geometryOf(key: string, parts?: () => ReturnType<NonNullable<(typeof EMBER_LIVING_PARTS)['flower']>>): THREE.BufferGeometry | null {
  if (!made.has(key)) made.set(key, parts ? mergeParts(parts()) : null);
  return made.get(key)!;
}

export function StoryPlant({ block }: { block: BuilderBlock }) {
  const look = block.meta.look as EmberPropKind;
  const plant = useMemo(() => geometryOf(look, EMBER_LIVING_PARTS[look]), [look]);
  const fruit = useMemo(() => geometryOf(`${look}:fruit`, EMBER_PLANT_FRUIT[look]), [look]);
  const body = useRef<THREE.Group>(null);
  const crop = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const g = body.current;
    if (!g || block.kind !== 'tree') return;
    const now = Date.now();
    if (crop.current) {
      const f = fruitAt(block.bodyId, now);
      crop.current.visible = f.ripe && !isFruitPicked(block.bodyId, f.crop);
    }
    const chop = getTreeChop(block.bodyId);
    if (!chop) { g.rotation.z = 0; g.scale.setScalar(1); return; }
    if (chop.toppledAt) {
      const t = Math.min(1, (now - chop.toppledAt) / TOPPLE_MS);
      g.rotation.z = t * t * (Math.PI / 2) * 0.92;
      g.scale.setScalar(Math.max(0.001, 1 - Math.max(0, now - chop.toppledAt - TOPPLE_MS) / STUMP_FADE_MS));
      return;
    }
    const since = now - chop.lastHitAt;
    g.rotation.z = since < 420 ? Math.sin(since / 22) * 0.04 * (1 - since / 420) : 0;
  });
  if (!plant) return null;
  // A block faces the way its patch does, and a thing on the plan the other way.
  return (
    <group rotation={[0, Math.PI + (block.meta.turn as number), 0]}>
      <group ref={body}>
        <mesh geometry={plant} material={MATERIAL} dispose={null} castShadow receiveShadow />
        {fruit && <mesh ref={crop} geometry={fruit} material={MATERIAL} dispose={null} visible={false} />}
      </group>
    </group>
  );
}
