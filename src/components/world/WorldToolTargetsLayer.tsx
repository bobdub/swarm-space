import { useEffect, useState, type ReactNode } from 'react';
import { Html } from '@react-three/drei';
import { BuilderBlockView } from '@/components/brain/builder/BuilderBlockView';
import { usePondFish } from '@/components/brain/nature/usePondFish';
import { useBlockList } from '@/components/brain/builder/useBlockList';
import type { BuilderBlock } from '@/lib/brain/builderBlockEngine';
import { getHeldTool, subscribeHeldTool } from '@/lib/world/heldToolStore';
import { isBoundaryMarker } from '@/lib/world/boundaryMarker';
import { getToolTarget, setToolTarget, subscribeToolTarget } from '@/lib/world/toolTargetStore';
import type { ToolTarget } from '@/lib/world/toolTargets';
import { EARTH_RADIUS, getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { groundToolTargetAt, projectToGround, rayHitGround } from '@/lib/world/groundPick';


function colliderFor(kind: string): [number, number, number] {
  switch (kind) {
    case 'tree':
      return [2.4, 5.8, 2.4];
    case 'water':
      return [3.6, 0.9, 3.6];
    case 'flower':
    case 'grass':
      return [1.2, 1.2, 1.2];
    case 'fish':
      return [1.1, 0.8, 1.1];
    case 'mountain':
      return [8, 14, 8];
    case 'stone':
      return [2.2, 1.6, 2.2];
    case 'hive':
      // Hangs from a branch about 1.5–2.6 m up.
      return [1.4, 3, 1.4];
    default:
      return [1.8, 1.8, 1.8];
  }
}

function labelFor(kind: string): string {
  return kind.split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function isToolTargetBlock(block: BuilderBlock): boolean {
  return !String(block.id).startsWith('place:') && block.kind !== 'hive_husk';
}

export function WorldToolTargetsLayer() {
  const [held, setHeld] = useState(() => getHeldTool());
  const [target, setTarget] = useState<ToolTarget | null>(() => getToolTarget());

  useEffect(() => subscribeHeldTool(setHeld), []);
  useEffect(() => subscribeToolTarget(setTarget), []);
  const blocks = useBlockList(isToolTargetBlock);

  // The Boundary marker points at grid blocks, not trees and stones.
  if (!held || isBoundaryMarker(held.prefabId)) return null;

  return (
    <>
      {blocks.map((block) => (
        <NatureTarget key={block.bodyId} block={block} selected={target?.kind === 'nature' && target.blockId === block.bodyId} />
      ))}
      <SurfaceTarget selected={target?.kind === 'surface' || target?.kind === 'shell' ? target : null} />
    </>
  );
}

/** Carries a fish's click box along with the fish; its middle is the fish's. */
function WithFish({ block, h, children }: { block: BuilderBlock; h: number; children: ReactNode }) {
  const ref = usePondFish(block);
  return <group ref={ref}><group position={[0, -h / 2, 0]}>{children}</group></group>;
}

function NatureTarget({ block: listed, selected }: { block: BuilderBlock; selected: boolean }) {
  // Read size and label from the live block the view hands us: a seed that
  // grows into a tree is upgraded in place, and this list no longer
  // re-renders on upgrades.
  return (
    <BuilderBlockView bodyId={listed.bodyId}>
      {(block) => {
        const [w, h, d] = colliderFor(block.kind);
        const label = labelFor(block.kind);
        const box = (
          <group>
            <mesh
              userData={{ natureTarget: block.kind }}
              position={[0, h / 2, 0]}
              onClick={(e) => {
                // A fish seen through the water is what was clicked, not the water over it.
                if (block.kind === 'water' && e.intersections.some((i) => i.eventObject.userData.natureTarget === 'fish')) return;
                e.stopPropagation();
                setToolTarget(selected ? null : {
                  kind: 'nature',
                  id: block.bodyId,
                  label,
                  natureKind: block.kind,
                  blockId: block.bodyId,
                });
              }}
            >
              <boxGeometry args={[w, h, d]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>
            {selected && (
              <mesh position={[0, h / 2, 0]}>
                <boxGeometry args={[w + 0.08, h + 0.08, d + 0.08]} />
                <meshBasicMaterial color="white" wireframe transparent opacity={0.45} depthWrite={false} />
              </mesh>
            )}
          </group>
        );
        return block.kind === 'fish' ? <WithFish block={block} h={h}>{box}</WithFish> : box;
      }}
    </BuilderBlockView>
  );
}

function SurfaceTarget({ selected }: { selected: Extract<ToolTarget, { kind: 'surface' | 'shell' }> | null }) {
  const pose = getEarthPose();
  // The pick shell must sit ON the planet. It used to be a hard-coded
  // 150 m sphere — a pre-WORLD_SCALE leftover buried 1 550 m inside the
  // Earth, so ground clicks never resolved and digging was unreachable.
  const radius = EARTH_RADIUS + 0.05;

  return (
    <group>
      <mesh
        position={[pose.center[0], pose.center[1], pose.center[2]]}
        onClick={(e) => {
          e.stopPropagation();
          // This sphere sits at sea level, under the lifted land, so
          // `e.point` is metres below the grass that was clicked. March the
          // click ray down to the drawn ground (or the sea) instead.
          const origin: Vec3 = [e.ray.origin.x, e.ray.origin.y, e.ray.origin.z];
          const dir: Vec3 = [e.ray.direction.x, e.ray.direction.y, e.ray.direction.z];
          const now = getEarthPose();
          const hit = rayHitGround(origin, dir, e.distance + 1, now)
            ?? projectToGround([e.point.x, e.point.y, e.point.z], now);
          setToolTarget(groundToolTargetAt(hit, now));
        }}
      >
        <sphereGeometry args={[radius, 96, 64]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {selected && (
        <group position={selected.point}>
          <mesh>
            <sphereGeometry args={[selected.kind === 'surface' ? 0.42 : 0.35, 18, 18]} />
            <meshBasicMaterial color="white" wireframe transparent opacity={0.55} depthWrite={false} />
          </mesh>
          <Html center distanceFactor={18} zIndexRange={[3, 0]}>
            <div className="pointer-events-none whitespace-nowrap rounded bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-foreground shadow">
              {selected.label}
            </div>
          </Html>
        </group>
      )}
    </group>
  );
}



export default WorldToolTargetsLayer;