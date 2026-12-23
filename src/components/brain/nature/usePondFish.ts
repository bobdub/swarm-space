import { useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import type { BuilderBlock } from '@/lib/brain/builderBlockEngine';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { fishScale, pondFishInBlock } from '@/lib/brain/nature/pondFish';

/**
 * Moves a group, inside a fish block's own frame, to where that fish swims
 * now (`pondFish.ts`), nose first, at the size it has grown to. The drawn fish and the box a tool clicks
 * both use it, so what you see is what you catch.
 */
export function usePondFish(block: BuilderBlock): RefObject<THREE.Group> {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const t = getEarthPoseTime();
    const p = pondFishInBlock(block, t);
    g.position.set(p.x, p.y, p.z);
    g.rotation.set(0, p.yaw, 0);
    g.scale.setScalar(fishScale(block.meta, t));
  });
  return ref;
}
