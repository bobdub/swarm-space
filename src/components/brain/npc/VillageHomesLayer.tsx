/**
 * VillageHomesLayer — draws each villager's home, and the village's one
 * shared workshop, from their builder blocks.
 *
 * Read-only: `villageHomeBlocks` places and updates the blocks from the
 * shared clock; this only draws them. A round hut, door on local +z
 * (the block's yaw turns it to the village centre), in three stages set
 * by `meta.progress`:
 *   0 – ⅓  stone footing ring and wood frame posts rise
 *   ⅓ – ⅔  clay and dirt brick walls rise, leaving a doorway
 *   ⅔ – 1  fiber thatch roof settles on
 * The home is big enough to walk into (`villageHomeShape.ts`): an open
 * doorway, a hearth and a sleeping mat. While the owner sleeps inside
 * (`meta.occupied`) the hearth fire is lit. No lights are added (a light per hut costs every
 * material in the scene); the glow is emissive. A finished home has its
 * garden round it (`HomeGarden`).
 */
import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getBuilderBlockEngine, type BuilderBlock } from '@/lib/brain/builderBlockEngine';
import { HomeGarden } from './HomeGarden';
import { CROPS, type Crop } from '@/lib/brain/npc/villageGarden';
import { BuilderBlockView } from '@/components/brain/builder/BuilderBlockView';
import { Still, StillYard } from '@/components/brain/Still';
import { HOME_BLOCK_KIND, STATION_BLOCK_KIND, VILLAGE_STAND_BODY, VILLAGE_STAND_KIND } from '@/lib/brain/npc/villageHomeBlocks';
import { VILLAGE_STAND_SIZE } from '@/lib/brain/npc/villageStandSite';
import { VILLAGE_STAND_NAME } from '@/lib/world/tradingStand/villageStand';
import { TradingStandView } from '@/components/world/TradingStandView';
import { Text } from '@/components/brain/SafeText';
import * as SHAPE from '@/lib/brain/npc/villageHomeShape';
import { bayOffset, BAY_SPACING_M } from '@/lib/brain/npc/villageCraftYard';
import { WORKSHOP_HALF_DEPTH_M, WORKSHOP_HALF_LEN_M } from '@/lib/brain/npc/villageHomeBlocks';

const HUT_R = SHAPE.HUT_R;
const WALL_H = SHAPE.HUT_WALL_H;
const ROOF_H = SHAPE.HUT_ROOF_H;
const ROOF_R = SHAPE.HUT_ROOF_R;
const POSTS = 10;
/** Doorway width as an angle of the wall ring (radians). */
const DOOR_GAP = SHAPE.HUT_DOOR_ANGLE;
const DOOR_H = SHAPE.HUT_DOOR_H;
/** Wall thickness (m). */
const WALL_T = 0.3;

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

/** Upright timbers, `[x, z, height]` each, standing on `foot`: one shape, so all of them cost one draw. */
function Posts({ at, width, foot = 0 }: { at: ReadonlyArray<readonly [number, number, number]>; width: number; foot?: number }) {
  const geometry = useMemo(() => {
    const timbers = at.map(([x, z, h]) => new THREE.BoxGeometry(width, h, width).translate(x, foot + h / 2, z));
    const all = mergeGeometries(timbers);
    timbers.forEach((g) => g.dispose());
    return all;
  }, [at, width, foot]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} castShadow>
      <meshStandardMaterial color={WOOD} roughness={0.85} />
    </mesh>
  );
}

function Hut({ progress, occupied }: { progress: number; occupied: boolean }) {
  const frame = stageDone(progress, 0);
  const walls = stageDone(progress, 1);
  const roof = stageDone(progress, 2);
  const postH = (WALL_H - 0.02) * frame;
  const posts = useMemo(() => {
    const out: Array<[number, number, number]> = [];
    for (let i = 0; i < POSTS; i++) {
      // Skip none; posts sit either side of the doorway and round the back.
      const a = DOOR_GAP / 2 + (i / (POSTS - 1)) * (Math.PI * 2 - DOOR_GAP);
      out.push([Math.sin(a) * HUT_R, Math.cos(a) * HUT_R, postH]);
    }
    return out;
  }, [postH]);

  const doorHalf = Math.sin(DOOR_GAP / 2) * HUT_R;
  const wallH = WALL_H * walls;
  // While it is being built it changes every few seconds.
  const Built = progress >= 1 ? Still : 'group';
  return (
    <group>
      <Built>
      {/* Stone footing: a low ring, laid first, open at the door. */}
      <mesh position={[0, 0.06, 0]} scale={[1, Math.max(0.05, Math.min(1, frame * 3)), 1]} receiveShadow castShadow>
        <cylinderGeometry args={[HUT_R + 0.25, HUT_R + 0.3, 0.2, 28, 1, true, DOOR_GAP / 2, Math.PI * 2 - DOOR_GAP]} />
        <meshStandardMaterial color={STONE} roughness={0.95} side={THREE.DoubleSide} />
      </mesh>
      {/* Packed-earth floor. */}
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[HUT_R + 0.2, 28]} />
        <meshStandardMaterial color="#6f5a43" roughness={1} />
      </mesh>
      {/* Wood frame: posts rise through the first evening. */}
      {postH > 0.02 && <Posts at={posts} width={0.16} foot={0.1} />}
      {/* Lintel over the doorway, once the frame is up. */}
      {frame >= 1 && (
        <mesh position={[0, 0.1 + DOOR_H + 0.08, Math.cos(DOOR_GAP / 2) * HUT_R]} castShadow>
          <boxGeometry args={[doorHalf * 2 + 0.3, 0.16, 0.2]} />
          <meshStandardMaterial color={WOOD} roughness={0.85} />
        </mesh>
      )}
      {/* Brick walls: rise course by course, doorway left open on +z. An
          outer and an inner face, so the wall has thickness from inside too. */}
      {walls > 0.01 && [HUT_R + WALL_T / 2, HUT_R - WALL_T / 2].map((r, i) => (
        <mesh key={i} position={[0, 0.1 + wallH / 2, 0]} castShadow={i === 0} receiveShadow>
          <cylinderGeometry args={[r, r, wallH, 32, 1, true, DOOR_GAP / 2, Math.PI * 2 - DOOR_GAP]} />
          <meshStandardMaterial color={i === 0 ? CLAY : '#b98258'} roughness={0.95} side={THREE.DoubleSide} />
        </mesh>
      ))}
      {/* Above the doorway, once the walls reach it. */}
      {walls >= 1 && WALL_H - DOOR_H - 0.16 > 0.02 && (
        <mesh position={[0, 0.1 + DOOR_H + 0.16 + (WALL_H - DOOR_H - 0.16) / 2, 0]} castShadow>
          <cylinderGeometry args={[HUT_R, HUT_R, WALL_H - DOOR_H - 0.16, 8, 1, true, -DOOR_GAP / 2, DOOR_GAP]} />
          <meshStandardMaterial color={CLAY} roughness={0.95} side={THREE.DoubleSide} />
        </mesh>
      )}
      {/* Inside, once the walls are up: a hearth in the middle and a sleeping mat at the back. */}
      {walls >= 1 && (
        <group>
          <mesh position={[0, 0.1, 0.25]} receiveShadow>
            <cylinderGeometry args={[0.42, 0.46, 0.14, 12]} />
            <meshStandardMaterial color={STONE} roughness={0.95} />
          </mesh>
          <mesh position={[-1.25, 0.08, -0.9]} rotation={[0, 0.5, 0]} receiveShadow>
            <boxGeometry args={[0.8, 0.08, 1.8]} />
            <meshStandardMaterial color={THATCH} roughness={1} />
          </mesh>
        </group>
      )}
      {/* Thatch roof: settles on through the last evening. Drawn on both
          faces so it is a ceiling from inside. */}
      {roof > 0.01 && (
        <mesh position={[0, 0.1 + WALL_H + (ROOF_H * roof) / 2 - 0.08, 0]} castShadow>
          <coneGeometry args={[ROOF_R * (0.5 + 0.5 * roof), ROOF_H * roof, 24, 1, true]} />
          <meshStandardMaterial color={THATCH} roughness={1} side={THREE.DoubleSide} />
        </mesh>
      )}
      </Built>
      {/* The hearth's fire, lit and put out every night. */}
      {walls >= 1 && (
        <mesh position={[0, 0.2, 0.25]}>
          <coneGeometry args={[0.24, occupied ? 0.5 : 0.12, 8]} />
          <meshStandardMaterial
            color={occupied ? HEARTH : DOOR_DARK}
            emissive={occupied ? HEARTH : '#000000'}
            emissiveIntensity={occupied ? 2.2 : 0}
            roughness={1}
          />
        </mesh>
      )}
    </group>
  );
}

const cropFrom = (v: unknown): Crop => (CROPS.includes(v as Crop) ? v as Crop : CROPS[0]);

function HomeView({ bodyId }: { bodyId: string }) {
  return (
    <BuilderBlockView bodyId={bodyId}>
      {(block) => (
        <group rotation={[0, SHAPE.drawnTurn(block.yaw), 0]}>
          <Hut progress={Number(block.meta.progress ?? 0)} occupied={block.meta.occupied === true} />
          {typeof block.meta.gardenGrowth === 'number' && (
            <HomeGarden
              name={String(block.meta.npcName ?? block.id)}
              tx={block.rightOffset}
              tz={block.forwardOffset}
              yaw={block.yaw}
              growth={block.meta.gardenGrowth}
              picked={Number(block.meta.gardenPicked ?? 0)}
              crop={cropFrom(block.meta.gardenCrop)}
              crate={{
                side: block.meta.crateSide === -1 ? -1 : 1,
                crop: cropFrom(block.meta.crateCrop),
                left: Number(block.meta.crateLeft ?? 0),
              }}
            />
          )}
        </group>
      )}
    </BuilderBlockView>
  );
}

const BRICK = '#9b4a2c';

/** The workshop's own sign, over the middle of its front eave. */
function WorkshopSign({ label }: { label: string }) {
  return (
    <group position={[0, 2.25, WORKSHOP_HALF_DEPTH_M + 0.12]}>
      <mesh castShadow>
        <boxGeometry args={[2.6, 0.42, 0.06]} />
        <meshStandardMaterial color="#c49a63" roughness={0.9} />
      </mesh>
      <Text position={[0, 0, 0.04]} fontSize={0.2} color="#2a1a0d" anchorX="center" anchorY="middle" maxWidth={2.5}>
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

const BAY_IDS = ['sawpit', 'stonecutter', 'brickworks', 'thatcher'] as const;

const BENCH_LEN = BAY_IDS.length * BAY_SPACING_M + 0.4;
/** A pair of legs at each end of the bench and between its bays. */
const BENCH_LEGS = Array.from({ length: (BAY_IDS.length + 1) * 2 }, (_, i) => [
  -BENCH_LEN / 2 + 0.1 + (Math.floor(i / 2) / BAY_IDS.length) * (BENCH_LEN - 0.2), i % 2 ? 0.28 : -0.28, 0.7,
] as const);
const WORKSHOP_X = WORKSHOP_HALF_LEN_M - 0.2;
const WORKSHOP_Z = WORKSHOP_HALF_DEPTH_M - 0.2;
/** Roof posts: tall at the front (+z), shorter at the back. */
const ROOF_POSTS = [[-1, -1, 2.3], [1, -1, 2.3], [-1, 1, 2.9], [1, 1, 2.9]].map(([x, z, h]) => [x * WORKSHOP_X, z * WORKSHOP_Z, h] as const);

/**
 * The village's one workshop: a thatched lean-to over a long bench with a
 * bay for each craft, open at the front (local +z, towards the village).
 */
function Workshop({ label }: { label: string }) {
  return (
    <group>
      <Still>
      {/* Trodden floor. */}
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[WORKSHOP_HALF_LEN_M * 2, WORKSHOP_HALF_DEPTH_M * 2 + 1.6]} />
        <meshStandardMaterial color="#6f5a43" roughness={1} />
      </mesh>
      <Posts at={ROOF_POSTS} width={0.18} />
      {/* Thatch roof, pitched down to the back. */}
      <mesh position={[0, 2.68, 0]} rotation={[-Math.atan2(0.6, WORKSHOP_Z * 2), 0, 0]} castShadow>
        <boxGeometry args={[WORKSHOP_HALF_LEN_M * 2 + 0.5, 0.16, WORKSHOP_HALF_DEPTH_M * 2 + 0.7]} />
        <meshStandardMaterial color={THATCH} roughness={1} />
      </mesh>
      {/* One long bench. */}
      <mesh position={[0, 0.72, 0]} castShadow receiveShadow>
        <boxGeometry args={[BENCH_LEN, 0.08, 0.7]} />
        <meshStandardMaterial color="#8a5a32" roughness={0.85} />
      </mesh>
      <Posts at={BENCH_LEGS} width={0.07} />
      {/* Each craft's tools on the bench and stock under it, where its worker stands
          (drawn x runs against the bench's own, see `drawnTurn`). */}
      {BAY_IDS.map((id, i) => (
        <group key={id} position={[0.35 - bayOffset(i), 0, 0]}>
          <StationProps id={id} />
        </group>
      ))}
      </Still>
      <WorkshopSign label={label} />
    </group>
  );
}

function StationView({ bodyId }: { bodyId: string }) {
  return (
    <BuilderBlockView bodyId={bodyId}>
      {(block) => (
        <group rotation={[0, SHAPE.drawnTurn(block.yaw), 0]}>
          <Workshop label={String(block.meta.label ?? '')} />
        </group>
      )}
    </BuilderBlockView>
  );
}

/** What the village has to sell, along the counter. */
const STAND_GOODS = ['#a9cf7c', '#f0802a', '#7c4a24', '#4aa3d8', '#9aa0a6', '#d8c27a', '#b5653a'];

function VillageStandView({ bodyId }: { bodyId: string }) {
  return (
    <BuilderBlockView bodyId={bodyId}>
      {(block) => (
        <group rotation={[0, SHAPE.drawnTurn(block.yaw), 0]}>
          <TradingStandView {...VILLAGE_STAND_SIZE} ownerName={VILLAGE_STAND_NAME} goods={STAND_GOODS} />
        </group>
      )}
    </BuilderBlockView>
  );
}

const DRAWN = new Set([HOME_BLOCK_KIND, STATION_BLOCK_KIND, VILLAGE_STAND_KIND]);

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
    <StillYard>
      {ids.map((id) => (id.startsWith(`${STATION_BLOCK_KIND}:`)
        ? <StationView key={id} bodyId={id} />
        : id === VILLAGE_STAND_BODY
          ? <VillageStandView key={id} bodyId={id} />
          : <HomeView key={id} bodyId={id} />))}
    </StillYard>
  );
}
