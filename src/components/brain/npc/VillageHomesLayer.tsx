/**
 * VillageHomesLayer — draws each villager's home, and the craft yard's
 * signed stations, from their builder blocks.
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
import { HOME_BLOCK_KIND, STATION_BLOCK_KIND } from '@/lib/brain/npc/villageHomeBlocks';
import { Text } from '@/components/brain/SafeText';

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

const BRICK = '#9b4a2c';

/** A wooden sign on a post, beside the bench, its board facing the village. */
function StationSign({ label }: { label: string }) {
  return (
    <group position={[0.95, 0, 0.15]}>
      <mesh position={[0, 0.8, 0]} castShadow>
        <boxGeometry args={[0.07, 1.6, 0.07]} />
        <meshStandardMaterial color={WOOD} roughness={0.85} />
      </mesh>
      <mesh position={[0, 1.55, 0.05]} castShadow>
        <boxGeometry args={[1.0, 0.3, 0.05]} />
        <meshStandardMaterial color="#c49a63" roughness={0.9} />
      </mesh>
      <Text position={[0, 1.55, 0.085]} fontSize={0.14} color="#2a1a0d" anchorX="center" anchorY="middle" maxWidth={0.95}>
        {label}
      </Text>
    </group>
  );
}

/** What sits on each bench, so the station reads at a glance. */
function StationProps({ id }: { id: string }) {
  if (id === 'sawpit') {
    return (
      <group>
        <mesh position={[0, 0.86, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.13, 0.13, 1.2, 10]} />
          <meshStandardMaterial color={WOOD} roughness={0.85} />
        </mesh>
        {[0, 1, 2].map((i) => (
          <mesh key={i} position={[-0.95, 0.06 + i * 0.07, 0.1]} castShadow>
            <boxGeometry args={[0.25, 0.06, 0.9]} />
            <meshStandardMaterial color="#b07a45" roughness={0.85} />
          </mesh>
        ))}
      </group>
    );
  }
  if (id === 'stonecutter') {
    return (
      <group>
        <mesh position={[0, 0.9, 0]} castShadow>
          <boxGeometry args={[0.4, 0.3, 0.3]} />
          <meshStandardMaterial color={STONE} roughness={0.95} />
        </mesh>
        {[[0, 0], [0.32, 0], [0.16, 0.22]].map(([x, y], i) => (
          <mesh key={i} position={[-1.05 + x, 0.11 + y, 0.1]} castShadow>
            <boxGeometry args={[0.3, 0.22, 0.25]} />
            <meshStandardMaterial color={STONE} roughness={0.9} />
          </mesh>
        ))}
      </group>
    );
  }
  if (id === 'brickworks') {
    return (
      <group>
        <mesh position={[0, 0.8, 0]} castShadow>
          <boxGeometry args={[0.5, 0.1, 0.3]} />
          <meshStandardMaterial color={WOOD} roughness={0.85} />
        </mesh>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i} position={[-1.05 + (i % 2) * 0.26, 0.06 + Math.floor(i / 2) * 0.12, 0.1]} castShadow>
            <boxGeometry args={[0.24, 0.1, 0.12]} />
            <meshStandardMaterial color={BRICK} roughness={0.95} />
          </mesh>
        ))}
        <mesh position={[0, 0.02, 0.75]} castShadow>
          <sphereGeometry args={[0.28, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial color={CLAY} roughness={1} />
        </mesh>
      </group>
    );
  }
  // thatcher: bundles of dried fiber.
  return (
    <group>
      {[-0.3, 0, 0.3].map((x, i) => (
        <mesh key={i} position={[x, 0.86, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[0.09, 0.11, 0.5, 8]} />
          <meshStandardMaterial color={THATCH} roughness={1} />
        </mesh>
      ))}
      <mesh position={[-1.0, 0.25, 0.1]} castShadow>
        <coneGeometry args={[0.3, 0.5, 8]} />
        <meshStandardMaterial color={THATCH} roughness={1} />
      </mesh>
    </group>
  );
}

/** A workbench with its tools and stock, and a sign saying what it is. */
function Station({ id, label }: { id: string; label: string }) {
  return (
    <group>
      <mesh position={[0, 0.72, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.4, 0.08, 0.6]} />
        <meshStandardMaterial color="#8a5a32" roughness={0.85} />
      </mesh>
      {[[-0.62, -0.24], [0.62, -0.24], [-0.62, 0.24], [0.62, 0.24]].map(([x, z], i) => (
        <mesh key={i} position={[x, 0.35, z]} castShadow>
          <boxGeometry args={[0.07, 0.7, 0.07]} />
          <meshStandardMaterial color={WOOD} roughness={0.85} />
        </mesh>
      ))}
      <StationProps id={id} />
      <StationSign label={label} />
    </group>
  );
}

function StationView({ bodyId }: { bodyId: string }) {
  return (
    <BuilderBlockView bodyId={bodyId}>
      {(block) => (
        <group rotation={[0, block.yaw, 0]}>
          <Station id={String(block.meta.stationId ?? '')} label={String(block.meta.label ?? '')} />
        </group>
      )}
    </BuilderBlockView>
  );
}

const DRAWN = new Set([HOME_BLOCK_KIND, STATION_BLOCK_KIND]);

/** Every villager home and craft-yard station currently placed. */
export function VillageHomesLayer() {
  const engine = useMemo(() => getBuilderBlockEngine(), []);
  const list = () => engine.listBlocks((b: BuilderBlock) => DRAWN.has(b.kind)).map((b) => b.bodyId).sort();
  const [ids, setIds] = useState<string[]>(list);
  useEffect(() => {
    setIds(list());
    return engine.subscribe((evt) => {
      if (!DRAWN.has(evt.block.kind) || evt.type === 'upgrade') return;
      setIds(list());
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);
  return (
    <group>
      {ids.map((id) => (id.startsWith(`${STATION_BLOCK_KIND}:`)
        ? <StationView key={id} bodyId={id} />
        : <HomeView key={id} bodyId={id} />))}
    </group>
  );
}
