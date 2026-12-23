import { useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import type { BuilderBlock } from '@/lib/brain/builderBlockEngine';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { pondFishAt } from '@/lib/brain/nature/pondFish';
import { getPondCarve, pondDepthAt, pondNormal } from '@/lib/brain/nature/pondCarve';
import { POND_CENTRE } from '@/lib/brain/nature/pond';

/** How far the body swings to either side as it swims (rad). */
const SWAY_RAD = 0.16;

/**
 * Moves a group, inside a fish block's own frame, to where that fish swims
 * now (`pondFish.ts`), nose first. The drawn fish and the box a tool clicks
 * both use it, so what you see is what you catch.
 */
export function usePondFish(block: BuilderBlock): RefObject<THREE.Group> {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const t = getEarthPoseTime();
    const x = block.rightOffset, z = block.forwardOffset;
    const here = pondFishAt(block.id, x, z, t);
    const next = pondFishAt(block.id, x, z, t + 0.2);
    // The block sits `upOffset` over the bed; the fish's depth counts from the surface.
    const water = pondDepthAt(pondNormal(getPondCarve(), x - POND_CENTRE.right, z - POND_CENTRE.forward));
    g.position.set(here.x - x, water - here.depth - block.upOffset, here.z - z);
    const dx = next.x - here.x, dz = next.z - here.z;
    // The fish is modelled nose along +x.
    g.rotation.set(0, Math.atan2(-dz, dx) + SWAY_RAD * Math.sin(5 * t + x * 7), 0);
  });
  return ref;
}
