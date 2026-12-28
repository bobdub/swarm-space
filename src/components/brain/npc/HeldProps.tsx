/** What a villager holds, drawn with the hand at the origin and up along +y. */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { toolKindOf } from '@/lib/brain/npc/npcTools';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { BUCKET_GRIP_Y, BucketModel } from '@/components/world/BucketModel';
import { FishingRodModel } from '@/components/world/FishingRodModel';
import { SHARK_BELLY, SHARK_COLOR, sharkGeometries } from '@/components/brain/sea/sharkShape';

/** Villagers are small: a full-size bucket would drag on the ground. */
const NPC_BUCKET_SCALE = 0.55;
const NPC_ROD_SCALE = 0.55;

export function HeldToolMesh({ prefabId }: { prefabId: string }) {
  if (toolKindOf(prefabId) === 'carry') {
    // Hanging from the hand by its handle.
    return (
      <group position={[0, -0.02 - BUCKET_GRIP_Y * NPC_BUCKET_SCALE, 0]} scale={NPC_BUCKET_SCALE}>
        <BucketModel raised />
      </group>
    );
  }
  if (toolKindOf(prefabId) === 'fish') {
    return <group scale={NPC_ROD_SCALE}><FishingRodModel prefabId={prefabId} /></group>;
  }
  const color = getPrefab(prefabId)?.color ?? '#9ca3af';
  return (
    <>
      <mesh castShadow>
        <cylinderGeometry args={[0.014, 0.014, 0.42, 8]} />
        <meshStandardMaterial color="#8b5a2b" roughness={0.85} />
      </mesh>
      <mesh position={[0.03, 0.19, 0]} castShadow>
        <boxGeometry args={[0.08, 0.05, 0.02]} />
        <meshStandardMaterial color={color} roughness={0.5} metalness={0.2} />
      </mesh>
    </>
  );
}

/** Glass of each drink on the menu, by what is in it. */
const DRINK_COLOR: Record<string, string> = {
  'spring-water': '#bfe3f5', 'green-cat-ale': '#d98a1f', 'orchard-cider': '#e3b23c',
  'red-dragon-stout': '#2b1712', 'honey-mead': '#e0a526', 'dragonfire-whisky': '#b5541c',
};

/** A small glass in the villager's hand. */
export function HeldGlass({ drinkId }: { drinkId: string }) {
  return (
    <>
      <mesh>
        <cylinderGeometry args={[0.055, 0.045, 0.15, 12, 1, true]} />
        <meshStandardMaterial color="#e6f3fa" transparent opacity={0.4} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, -0.015, 0]}>
        <cylinderGeometry args={[0.049, 0.042, 0.11, 12]} />
        <meshStandardMaterial color={DRINK_COLOR[drinkId] ?? '#d98a1f'} roughness={0.35} />
      </mesh>
    </>
  );
}

/** The shark a villager landed tonight, lying on its side on the sand. The origin is the ground under it. */
export function LandedShark() {
  const shape = useMemo(sharkGeometries, []);
  useEffect(() => () => { shape.body.dispose(); shape.fins.dispose(); shape.tail.dispose(); }, [shape]);
  return (
    <group position={[0, 0.26, 0]} rotation={[0, 0, Math.PI / 2 - 0.15]}>
      <mesh geometry={shape.body} castShadow>
        <meshStandardMaterial color={SHARK_COLOR} roughness={0.5} />
      </mesh>
      <mesh geometry={shape.body} position={[0, -0.1, 0]} scale={[0.92, 0.82, 0.95]}>
        <meshStandardMaterial color={SHARK_BELLY} roughness={0.6} />
      </mesh>
      <mesh geometry={shape.fins} castShadow>
        <meshStandardMaterial color={SHARK_COLOR} roughness={0.5} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={shape.tail} position={[0, 0.05, 1.25]} castShadow>
        <meshStandardMaterial color={SHARK_COLOR} roughness={0.5} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}
