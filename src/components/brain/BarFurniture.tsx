/**
 * BarFurniture — the counter, stools, pub table, dartboard and card table
 * every bar has: the village's own (`SurfaceBar`) and the ones players
 * build (`PlayerBarView`). Positions are in the bar's site frame, metres
 * from the middle of the floor: right, forward (towards the counter), up.
 * Each piece is its own BuilderBlock, so games, seats and the drinks menu
 * work the same in every bar.
 */
import { useEffect } from 'react';
import { Html } from '@react-three/drei';
import { registerPubAnchor, registerPubSeatAnchor } from '@/lib/world/pubAnchors';
import { barStoolOffsets, barStoolTableId } from '@/lib/pub/barStools';
import { PubLeaveHold } from '@/components/pub/PubLeaveHold';
import { BAR_HALF_D_M, BAR_HALF_W_M } from '@/lib/brain/barSite';
import { DrinksMenuBoard } from '@/components/brain/BarSignage';

const HALF_W = BAR_HALF_W_M;
const HALF_D = BAR_HALF_D_M;

// Furniture palette — tuned to read against the stone walls.
export const COUNTER_COLOR = '#5a3a22';   // dark stained oak bar counter
export const COUNTER_TOP_COLOR = '#2a1a10'; // near-black lacquered top
export const TABLE_COLOR = '#7a5230';     // lighter pub table
export const STOOL_COLOR = '#1f1f1f';     // black leather stool

// Bar counter sits parallel to the north wall, leaving a 2m walkway behind
// it for the bartender. Counter is 10m long, 1m deep, 1.1m tall.
export const COUNTER_LEN = 10;
export const COUNTER_DEPTH = 1.0;
export const COUNTER_H = 1.1;
export const COUNTER_FORWARD = HALF_D - 2.5; // 2.5m clearance from back wall
export const COUNTER_SEGS = 5; // basin coverage along the counter
/** The drinks chalkboard stands on the middle counter segment, facing the room. */
export const MENU_W = 0.9;
export const MENU_H = 0.75;
// Walk-through guard. Avatar push-out works on circles, so the counter
// carries a row of invisible colliders every half metre; each one's
// radius is the counter's half-depth, so the row reads as a solid slab.
export const COUNTER_COLLIDER_R = COUNTER_DEPTH / 2;

// Stool layout — stools along the full customer side of the counter.
export const STOOL_R = 0.35;
export const STOOL_H = 0.85;
export const STOOL_FORWARD = COUNTER_FORWARD - COUNTER_DEPTH / 2 - 0.7;

// Games nook — dartboard on the west wall, card table in front of it.
export const DARTS_H = 1.73;          // regulation bull height
export const DARTS_R = 0.34;
/** Rolls the dartboard's face axis (local +Y) to local −X, into the room. */
export const DARTS_BOARD_ROLL = Math.PI / 2;
export const CARD_TABLE_R = 0.9;
export const CARD_TABLE_H = 0.95;

// One pub table + 2 stools in the middle of the room.
export const TABLE_R = 0.7;
export const TABLE_H = 1.0;


export interface BarFurnitureItem {
  kind: string;
  blockId: string;
  bodyId: string;
  rightOffset: number;
  forwardOffset: number;
  upOffset: number;
  basin: number;
  mass: number;
  meta: Record<string, unknown>;
}

/** Every piece of furniture in a bar. `westWall` is where the inside of the west wall is. */
export function buildBarFurniture(
  id: string, anchorPeerId: string, westWall = -HALF_W + 0.25,
): BarFurnitureItem[] {
  const items: BarFurnitureItem[] = [];

  // Bar counter — split into segments so the basin covers the whole length.
  const segStep = COUNTER_LEN / COUNTER_SEGS;
  for (let i = 0; i < COUNTER_SEGS; i++) {
    const cx = -COUNTER_LEN / 2 + segStep * (i + 0.5);
    const blockId = `${id}:counter-${i}:${anchorPeerId}`;
    items.push({
      kind: 'bar-counter',
      blockId,
      bodyId: `bar-counter:${blockId}`,
      rightOffset: cx,
      forwardOffset: COUNTER_FORWARD,
      upOffset: COUNTER_H / 2,
      basin: 0.9,
      mass: 30,
      meta: { length: segStep, depth: COUNTER_DEPTH, height: COUNTER_H },
    });
  }

  // Stools at the counter (customer side, south of counter).
  barStoolOffsets(COUNTER_LEN).forEach((cx, i) => {
    const blockId = `${id}:stool-c-${i}:${anchorPeerId}`;
    items.push({
      kind: 'bar-stool',
      blockId,
      bodyId: `bar-stool:${blockId}`,
      rightOffset: cx,
      forwardOffset: STOOL_FORWARD,
      upOffset: STOOL_H / 2,
      basin: 0.45,
      mass: 6,
      meta: { radius: STOOL_R, height: STOOL_H },
    });
  });

  // Central pub table.
  const tableX = 2;
  const tableZ = -2;
  items.push({
    kind: 'bar-table',
    blockId: `${id}:table-1:${anchorPeerId}`,
    bodyId: `bar-table:${id}:table-1:${anchorPeerId}`,
    rightOffset: tableX,
    forwardOffset: tableZ,
    upOffset: TABLE_H / 2,
    basin: 0.85,
    mass: 15,
    meta: { radius: TABLE_R, height: TABLE_H },
  });
  // Two stools either side of the central table.
  for (let i = 0; i < 2; i++) {
    const dx = i === 0 ? -1.4 : 1.4;
    const blockId = `${id}:stool-t-${i}:${anchorPeerId}`;
    items.push({
      kind: 'bar-stool',
      blockId,
      bodyId: `bar-stool:${blockId}`,
      rightOffset: tableX + dx,
      forwardOffset: tableZ,
      upOffset: STOOL_H / 2,
      basin: 0.45,
      mass: 6,
      meta: { radius: STOOL_R, height: STOOL_H },
    });
  }

  // ── Games nook (west side) ──────────────────────────────────────
  // Dartboard hangs on the interior face of the west wall.
  items.push({
    kind: 'darts-board',
    blockId: `${id}:darts-1:${anchorPeerId}`,
    bodyId: `darts-board:${id}:darts-1:${anchorPeerId}`,
    rightOffset: westWall + 0.06,
    forwardOffset: -3,
    upOffset: DARTS_H,
    basin: 0,
    mass: 3,

    meta: { radius: DARTS_R },
  });
  // Card table in the same nook — meshes now, Hold'em later.
  items.push({
    kind: 'card-table',
    blockId: `${id}:cards-1:${anchorPeerId}`,
    bodyId: `card-table:${id}:cards-1:${anchorPeerId}`,
    rightOffset: -HALF_W + 3.5,
    forwardOffset: 3,
    upOffset: CARD_TABLE_H / 2,
    basin: 0.3,
    mass: 25,
    meta: { radius: CARD_TABLE_R, height: CARD_TABLE_H },
  });
  for (let i = 0; i < 4; i++) {
    const ang = (Math.PI / 2) * i + Math.PI / 4;
    const blockId = `${id}:stool-cards-${i}:${anchorPeerId}`;
    items.push({
      kind: 'bar-stool',
      blockId,
      bodyId: `bar-stool:${blockId}`,
      rightOffset: -HALF_W + 3.5 + Math.cos(ang) * 1.6,
      forwardOffset: 3 + Math.sin(ang) * 1.6,
      upOffset: STOOL_H / 2,
      basin: 0.45,
      mass: 6,
      meta: { radius: STOOL_R, height: STOOL_H },
    });
  }

  return items;
}

/** Hooks a bar's furniture up to the drinks menu, the games and the seats. */
export function useBarFurnitureAnchors(furniture: BarFurnitureItem[], id: string): void {
  // Proximity anchors — the pub IS the interface, so interactables
  // register their live BuilderBlock body and the proximity hook does
  // the rest. Tags match src/lib/world/barInteractions.ts.
  useEffect(() => {
    const cleanups: Array<() => void> = [];
    // The whole counter is the bar: walk up anywhere along it to order.
    furniture
      .filter((f) => f.kind === 'bar-counter')
      .forEach((seg) => {
        cleanups.push(registerPubAnchor({
          key: seg.bodyId,
          tag: 'bar-counter',
          bodyId: seg.bodyId,
          tableId: `pub:bar:${id}`,
        }));
      });
    const dart = furniture.find((f) => f.kind === 'darts-board');
    if (dart) {
      cleanups.push(registerPubAnchor({
        key: dart.bodyId,
        tag: 'darts-board',
        bodyId: dart.bodyId,
        tableId: `pub:darts:${id}`,
      }));
    }
    const cards = furniture.find((f) => f.kind === 'card-table');
    if (cards) {
      cleanups.push(registerPubAnchor({
        key: cards.bodyId,
        tag: 'card-table',
        bodyId: cards.bodyId,
        tableId: `pub:cards:${id}`,
      }));
      // Stools around the card table become claimable seats.
      furniture
        .filter((f) => f.blockId.includes(':stool-cards-'))
        .forEach((stool, index) => {
          cleanups.push(registerPubSeatAnchor({
            tableId: `pub:cards:${id}`,
            index,
            bodyId: stool.bodyId,
            height: (stool.meta?.height as number) ?? 0.85,
          }));
        });
    }
    // Every stool along the counter is its own one-seat perch.
    furniture
      .filter((f) => f.blockId.includes(':stool-c-'))
      .forEach((stool, index) => {
        const tableId = barStoolTableId(id, index);
        cleanups.push(registerPubAnchor({
          key: stool.bodyId,
          tag: 'bar-stool',
          bodyId: stool.bodyId,
          tableId,
        }));
        cleanups.push(registerPubSeatAnchor({
          tableId,
          index: 0,
          bodyId: stool.bodyId,
          height: (stool.meta?.height as number) ?? STOOL_H,
        }));
      });
    return () => { cleanups.forEach((fn) => fn()); };
  }, [furniture, id]);
}

/** One piece, drawn in its own block's frame. */
export function BarFurnitureMesh({ item: f, atDarts, atCards }: {
  item: BarFurnitureItem;
  /** The local player is at this bar's darts / cards (shows "hold to leave"). */
  atDarts: boolean;
  atCards: boolean;
}) {
  if (f.kind === 'bar-counter') {
    const len = (f.meta.length as number) ?? 2;
    return (
      <group>
        <mesh position={[0, 0, 0]} castShadow receiveShadow>
          <boxGeometry args={[len, COUNTER_H, COUNTER_DEPTH]} />
          <meshStandardMaterial color={COUNTER_COLOR} roughness={0.6} />
        </mesh>
        <mesh position={[0, COUNTER_H / 2 + 0.03, 0]} castShadow>
          <boxGeometry args={[len, 0.06, COUNTER_DEPTH + 0.15]} />
          <meshStandardMaterial color={COUNTER_TOP_COLOR} roughness={0.3} metalness={0.2} />
        </mesh>
        {f.blockId.includes(':counter-2:') && (
          // Turned like the sign above it to face south, leaning back a touch.
          <group position={[0, COUNTER_H / 2 + 0.06 + MENU_H / 2, 0.1]} rotation={[0, Math.PI, 0]}>
            <group rotation={[-0.18, 0, 0]}>
              <DrinksMenuBoard width={MENU_W} height={MENU_H} />
            </group>
          </group>
        )}
      </group>
    );
  }
  if (f.kind === 'bar-stool') {
    return (
      <group>
        {/* Pole */}
        <mesh position={[0, -0.15, 0]} castShadow>
          <cylinderGeometry args={[0.06, 0.06, STOOL_H - 0.1, 12]} />
          <meshStandardMaterial color="#3a3a3a" metalness={0.6} roughness={0.4} />
        </mesh>
        {/* Seat */}
        <mesh position={[0, STOOL_H / 2 - 0.05, 0]} castShadow>
          <cylinderGeometry args={[STOOL_R, STOOL_R, 0.12, 20]} />
          <meshStandardMaterial color={STOOL_COLOR} roughness={0.7} />
        </mesh>
        {/* Base ring */}
        <mesh position={[0, -STOOL_H / 2 + 0.03, 0]} castShadow>
          <cylinderGeometry args={[STOOL_R * 0.9, STOOL_R * 0.9, 0.06, 20]} />
          <meshStandardMaterial color="#2a2a2a" metalness={0.5} roughness={0.5} />
        </mesh>
      </group>
    );
  }
  if (f.kind === 'darts-board') {
    const r = (f.meta.radius as number) ?? DARTS_R;
    // Cylinder axis runs along local +Y; rolling +90° about Z
    // points that axis along local −X, which is INTO the room from
    // the west wall (local +X is the site frame's left, so the west
    // wall sits on +X). The playing face and its rings then sit
    // proud of the backing board instead of facing the stone.
    return (
      <group>
      {atDarts && (
        // Hold-to-leave sits on the wall just beside the board.
        <Html
          position={[0.12, 0, r + 0.45]}
          center
          distanceFactor={6}
          zIndexRange={[60, 0]}
          style={{ pointerEvents: 'auto' }}
        >
          <PubLeaveHold />
        </Html>
      )}
      <group rotation={[0, 0, DARTS_BOARD_ROLL]}>
        {/* Backing board */}
        <mesh castShadow>
          <cylinderGeometry args={[r + 0.08, r + 0.08, 0.06, 28]} />
          <meshStandardMaterial color="#1d1206" roughness={0.8} />
        </mesh>
        {/* Playing face */}
        <mesh position={[0, 0.04, 0]}>
          <cylinderGeometry args={[r, r, 0.02, 32]} />
          <meshStandardMaterial color="#e8e0cc" roughness={0.6} />
        </mesh>
        {/* Alternating scoring wedges */}
        {Array.from({ length: 10 }).map((_, i) => (
          <mesh
            key={`wedge-${i}`}
            position={[0, 0.052, 0]}
            rotation={[0, (Math.PI / 10) * i * 2, 0]}
          >
            <cylinderGeometry
              args={[r * 0.94, r * 0.94, 0.004, 24, 1, false, 0, Math.PI / 10]}
            />
            <meshStandardMaterial color="#141414" roughness={0.8} />
          </mesh>
        ))}
        {/* Treble + double rings — laid flat in the board plane */}
        <mesh position={[0, 0.056, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[r * 0.55, 0.02, 8, 40]} />
          <meshStandardMaterial color="#8b1a1a" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.056, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[r * 0.9, 0.02, 8, 40]} />
          <meshStandardMaterial color="#1f7a3a" roughness={0.5} />
        </mesh>
        {/* Outer bull + bull */}
        <mesh position={[0, 0.058, 0]}>
          <cylinderGeometry args={[r * 0.16, r * 0.16, 0.006, 20]} />
          <meshStandardMaterial color="#1f7a3a" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.062, 0]}>
          <cylinderGeometry args={[r * 0.07, r * 0.07, 0.008, 16]} />
          <meshStandardMaterial
            color="#c62828"
            emissive="#c62828"
            emissiveIntensity={0.5}
            roughness={0.4}
          />
        </mesh>
      </group>
      </group>
    );
  }
  if (f.kind === 'card-table') {
    const r = (f.meta.radius as number) ?? CARD_TABLE_R;
    return (
      <group>
        <mesh position={[0, -0.05, 0]} castShadow>
          <cylinderGeometry args={[0.12, 0.2, CARD_TABLE_H - 0.1, 12]} />
          <meshStandardMaterial color="#2a2a2a" metalness={0.4} roughness={0.5} />
        </mesh>
        {/* Felt top */}
        <mesh position={[0, CARD_TABLE_H / 2 - 0.04, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[r, r, 0.09, 32]} />
          <meshStandardMaterial color="#14532d" roughness={0.95} />
        </mesh>
        {/* Padded rail — a flat ring around the rim, not a hoop */}
        <mesh
          position={[0, CARD_TABLE_H / 2 + 0.012, 0]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <torusGeometry args={[r * 0.94, 0.045, 8, 40]} />
          <meshStandardMaterial color={COUNTER_COLOR} roughness={0.6} />
        </mesh>
        {/* Four card spots so the surface reads as a table */}
        {Array.from({ length: 4 }).map((_, i) => {
          const a = (Math.PI / 2) * i + Math.PI / 4;
          return (
            <mesh
              key={`spot-${i}`}
              position={[Math.cos(a) * r * 0.55, CARD_TABLE_H / 2 + 0.008, Math.sin(a) * r * 0.55]}
            >
              <cylinderGeometry args={[0.11, 0.11, 0.004, 16]} />
              <meshStandardMaterial color="#0f3d22" roughness={0.9} />
            </mesh>
          );
        })}
        {atCards && (
          // Hold-to-leave in the middle of the felt.
          <Html
            position={[0, CARD_TABLE_H / 2 + 0.12, 0]}
            center
            distanceFactor={6}
            zIndexRange={[60, 0]}
            style={{ pointerEvents: 'auto' }}
          >
            <PubLeaveHold />
          </Html>
        )}
      </group>
    );
  }

  if (f.kind === 'bar-table') {
    return (
      <group>
        {/* Pedestal */}
        <mesh position={[0, -0.05, 0]} castShadow>
          <cylinderGeometry args={[0.1, 0.15, TABLE_H - 0.1, 12]} />
          <meshStandardMaterial color="#2a2a2a" metalness={0.4} roughness={0.5} />
        </mesh>
        {/* Base */}
        <mesh position={[0, -TABLE_H / 2 + 0.03, 0]} castShadow>
          <cylinderGeometry args={[TABLE_R * 0.55, TABLE_R * 0.55, 0.06, 20]} />
          <meshStandardMaterial color="#2a2a2a" metalness={0.5} roughness={0.5} />
        </mesh>
        {/* Top */}
        <mesh position={[0, TABLE_H / 2 - 0.04, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[TABLE_R, TABLE_R, 0.08, 24]} />
          <meshStandardMaterial color={TABLE_COLOR} roughness={0.5} />
        </mesh>
      </group>
    );
  }
  return null;
}
