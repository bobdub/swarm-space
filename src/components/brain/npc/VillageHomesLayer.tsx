/**
 * VillageHomesLayer — draws each villager's home from its builder block.
 *
 * Read-only: `villageHomeBlocks` places and updates the blocks from the
 * shared clock; this only draws them. A round hut, door on local +z
 * (the block's yaw turns it to the village centre), in three stages set
 * by `meta.progress`:
 *   0 – ⅓  stone footing ring and wood frame posts rise
 *   ⅓ – ⅔  clay and dirt brick walls rise, leaving a doorway
 *   ⅔ – 1  fiber thatch roof settles on
 * While the owner sleeps inside (`meta.occupied`) the doorway glows with
 * the hearth fire. No lights are added (a light per hut costs every
 * material in the scene); the glow is emissive.
 */
import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { getBuilderBlockEngine, type BuilderBlock } from '@/lib/brain/builderBlockEngine';
import { BuilderBlockView } from '@/components/brain/builder/BuilderBlockView';
import { HOME_BLOCK_KIND } from '@/lib/brain/npc/villageHomeBlocks';

const HUT_R = 0.95;
const WALL_H = 1.15;
const ROOF_H = 1.0;
const ROOF_R = 1.25;
const POSTS = 6;
/** Doorway width as an angle of the wall ring (radians). */
const DOOR_GAP = 0.7;
const DOOR_H = 1.0;

const STONE = '#8d8a83';
const WOOD = '#7a4f2a';
const CLAY = '#a86e44';
const THATCH = '#c9a75c';
const DOOR_DARK = '#24180f';
const HEARTH = '#ffae4d';

/** Fraction (0–1) of stage `k` (0, 1, 2) done at `progress`. */
function stageDone(progress: number, k: number): number {
  return Math.min(1, Math.max(0, progress * 3 - k));
}

function Hut({ progress, occupied }: { progress: number; occupied: boolean }) {
  const frame = stageDone(progress, 0);
  const walls = stageDone(progress, 1);
  const roof = stageDone(progress, 2);
  const posts = useMemo(() => {
    const out: Array<[number, number]> = [];
    for (let i = 0; i < POSTS; i++) {
      // Skip none; posts sit either side of the doorway and round the back.
      const a = DOOR_GAP / 2 + (i / (POSTS - 1)) * (Math.PI * 2 - DOOR_GAP);
      out.push([Math.sin(a) * HUT_R, Math.cos(a) * HUT_R]);
    }
    return out;
  }, []);
  const postH = (WALL_H - 0.02) * frame;

  return (
    <group>
      {/* Stone footing: a low ring, laid first. */}
      <mesh position={[0, 0.04, 0]} scale={[1, Math.max(0.05, Math.min(1, frame * 3)), 1]} receiveShadow castShadow>
        <cylinderGeometry args={[HUT_R + 0.12, HUT_R + 0.16, 0.18, 20, 1]} />
        <meshStandardMaterial color={STONE} roughness={0.95} />
      </mesh>
      {/* Wood frame: posts rise through the first evening. */}
      {postH > 0.02 && posts.map(([x, z], i) => (
        <mesh key={i} position={[x, 0.1 + postH / 2, z]} castShadow>
          <boxGeometry args={[0.09, postH, 0.09]} />
          <meshStandardMaterial color={WOOD} roughness={0.85} />
        </mesh>
      ))}
      {/* Lintel over the doorway, once the frame is up. */}
      {frame >= 1 && (
        <mesh position={[0, 0.1 + DOOR_H + 0.05, HUT_R]} castShadow>
          <boxGeometry args={[Math.sin(DOOR_GAP / 2) * HUT_R * 2 + 0.12, 0.08, 0.1]} />
          <meshStandardMaterial color={WOOD} roughness={0.85} />
        </mesh>
      )}
      {/* Brick walls: rise course by course, doorway left open on +z. */}
      {walls > 0.01 && (
        <mesh position={[0, 0.1 + (WALL_H * walls) / 2, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[HUT_R, HUT_R, WALL_H * walls, 24, 1, true, DOOR_GAP / 2, Math.PI * 2 - DOOR_GAP]} />
          <meshStandardMaterial color={CLAY} roughness={0.95} side={THREE.DoubleSide} />
        </mesh>
      )}
      {/* Above the doorway, once the walls reach it. */}
      {walls >= 1 && (
        <mesh position={[0, 0.1 + DOOR_H + 0.1 + (WALL_H - DOOR_H - 0.1) / 2, 0]} castShadow>
          <cylinderGeometry args={[HUT_R, HUT_R, Math.max(0.01, WALL_H - DOOR_H - 0.1), 8, 1, true, -DOOR_GAP / 2, DOOR_GAP]} />
          <meshStandardMaterial color={CLAY} roughness={0.95} side={THREE.DoubleSide} />
        </mesh>
      )}
      {/* Doorway: dark inside, warm with the hearth while someone sleeps. */}
      {walls >= 1 && (
        <mesh position={[0, 0.1 + DOOR_H / 2, HUT_R - 0.06]}>
          <planeGeometry args={[Math.sin(DOOR_GAP / 2) * HUT_R * 2 - 0.04, DOOR_H]} />
          <meshStandardMaterial
            color={occupied ? HEARTH : DOOR_DARK}
            emissive={occupied ? HEARTH : '#000000'}
            emissiveIntensity={occupied ? 1.6 : 0}
            roughness={1}
          />
        </mesh>
      )}
      {/* Thatch roof: settles on through the last evening. */}
      {roof > 0.01 && (
        <mesh position={[0, 0.1 + WALL_H + (ROOF_H * roof) / 2 - 0.05, 0]} castShadow>
          <coneGeometry args={[ROOF_R * (0.5 + 0.5 * roof), ROOF_H * roof, 20, 1]} />
          <meshStandardMaterial color={THATCH} roughness={1} />
        </mesh>
      )}
    </group>
  );
}

function HomeView({ bodyId }: { bodyId: string }) {
  return (
    <BuilderBlockView bodyId={bodyId}>
      {(block) => (
        <group rotation={[0, block.yaw, 0]}>
          <Hut progress={Number(block.meta.progress ?? 0)} occupied={block.meta.occupied === true} />
        </group>
      )}
    </BuilderBlockView>
  );
}

/** Every villager home currently placed. */
export function VillageHomesLayer() {
  const engine = useMemo(() => getBuilderBlockEngine(), []);
  const list = () => engine.listBlocks((b: BuilderBlock) => b.kind === HOME_BLOCK_KIND).map((b) => b.bodyId).sort();
  const [ids, setIds] = useState<string[]>(list);
  useEffect(() => {
    setIds(list());
    return engine.subscribe((evt) => {
      if (evt.block.kind !== HOME_BLOCK_KIND || evt.type === 'upgrade') return;
      setIds(list());
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);
  return (
    <group>
      {ids.map((id) => <HomeView key={id} bodyId={id} />)}
    </group>
  );
}
