/**
 * StructureView — a finished User House or Blank Bar: floor, walls, roof,
 * door ramp, furniture and the art on its outside walls. Mounted inside the
 * placement's `BuilderBlockView`, whose frame is +x = the building's left,
 * +y = up, +z = towards its back wall before the building's own yaw.
 *
 * While mounted it registers the building's floor and walls as a deck
 * (`structureDeck.ts`), from the same shape that is drawn here. Light comes
 * from glowing fixtures only: a point light in every house would re-light
 * the whole world for everyone.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { registerLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { registerClearedGround } from '@/lib/brain/nature/clearedGround';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { BLANK_BAR_ID } from '@/lib/brain/prefabHouseCatalog';
import { useActiveTableId } from '@/lib/pub/activeTableStore';
import { BuilderBlockView } from '@/components/brain/builder/BuilderBlockView';
import { BarFurnitureMesh, buildBarFurniture, useBarFurnitureAnchors } from '@/components/brain/BarFurniture';
import { HungPicture } from '@/components/world/LabPictureView';
import { NameSign } from '@/components/world/NameSign';
import { WallPostBillboard } from '@/components/world/WallPostBillboard';
import { isPostUnsupported } from '@/lib/content/unsupportedPostsStore';
import { buildingWallPostId, hungPicture } from '@/lib/world/wallDecorations';
import { groundOver } from '@/lib/brain/worldGround';
import { placementLocalDir } from '@/lib/world/placementController';
import type { PlacementRecord } from '@/lib/world/worldPlacementsStore';
import { structureDeck } from '@/lib/world/structureDeck';
import { fitToGround, floorBulge, normalToSite, siteToNormal, structureFrame, type GroundFit, type StructureFrame } from '@/lib/world/structureFrame';
import {
  buildingShape, exteriorPanels, interiorPanels, HOUSE_BED, HOUSE_STOVE, HOUSE_TABLE, isInteriorSlot, panelYaw, wallArtKey, wallBoxes,
  type BuildingShape, type WallPanel,
} from '@/lib/world/structureShape';
import { cleanStructureName } from '@/lib/world/structureRules';

/** Gap below the eaves and above the ground left clear of wall art. */
const ART_SILL_M = 0.35;
const LAMP = '#ffd9a8';

const PALETTE = {
  house: { wall: '#d9c4a0', trim: '#6b4527', floor: '#a47a4c', roof: '#8c3f2e', stone: '#8f9296' },
  bar: { wall: '#8d8478', trim: '#5a3a22', floor: '#6b4a2e', roof: '#5b5650', stone: '#77736c' },
};

interface StructureViewProps {
  record: PlacementRecord;
  selfId: string;
  /** The panel the owner picked, outlined. */
  selectedSlot?: string | null;
  /** The owner tapped a wall. */
  onPickPanel?: (panel: WallPanel) => void;
  /** A picture is in the owner's hands: every wall, inside too, lights up to take it. */
  hanging?: boolean;
  /** More to draw against the picked panel, in the building's frame. */
  children?: React.ReactNode;
}

/** The building's floor height in the block frame, and its middle. */
export function useStructureSite(record: PlacementRecord) {
  const shape = buildingShape(record.prefabId);
  const n = placementLocalDir(record);
  const key = `${n.join()}|${record.yaw}|${record.prefabId}|${record.world ?? ''}`;
  return useMemo(() => {
    if (!shape) return null;
    const frame = structureFrame(n, record.yaw ?? 0, record.world);
    const fit = fitToGround(frame, shape);
    return { shape, frame, fit, floorY: fit.floor - fit.centre };
    // `key` names everything the site depends on; `n` is a new array each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export function StructureView({ record, selfId, selectedSlot, onPickPanel, hanging, children }: StructureViewProps) {
  const site = useStructureSite(record);
  useEffect(() => {
    if (!site) return;
    const { frame, shape, fit } = site;
    const offDeck = registerDeckSurface(structureDeck(`structure:${record.placementId}`, frame, shape, fit));
    // Only the Earth grows anything to clear.
    const offGround = frame.world ? () => {} : registerClearedGround((n, m) => {
      const at = normalToSite(frame, n);
      return !!at && Math.abs(at.r) < shape.halfW + m && Math.abs(at.f) < shape.halfD + m;
    });
    return () => { offDeck(); offGround(); };
  }, [site, record.placementId]);
  if (!site) return null;
  const { shape, fit, floorY } = site;
  const isBar = record.prefabId === BLANK_BAR_ID;
  return (
    <group rotation={[0, record.yaw ?? 0, 0]}>
      <group position={[0, floorY, 0]}>
        <Shell shape={shape} fit={fit} colors={isBar ? PALETTE.bar : PALETTE.house} />
        {isBar
          ? <BarInterior shape={shape} name={cleanStructureName(record.structureName)} />
          : <HouseInterior shape={shape} />}
        {!isBar && <SwingDoor shape={shape} selfId={selfId} />}
        <WallArt record={record} />
        {onPickPanel && <PanelTaps record={record} selectedSlot={selectedSlot} hanging={hanging} onPick={onPickPanel} />}
        {children}
      </group>
    </group>
  );
}

/** Floor, foundation, walls, lintel, ramp and roof. */
function Shell({ shape: s, fit, colors: c }: { shape: BuildingShape; fit: GroundFit; colors: typeof PALETTE.house }) {
  const { halfW: w, halfD: d, wallH, wallT, doorHalf, doorH } = s;
  const walls = useMemo(() => wallBoxes(s), [s]);
  const footing = fit.floor - fit.low + 0.4;
  const drop = fit.floor - fit.rampFoot;
  const pitch = Math.atan2(drop, fit.rampLen);
  return (
    <group>
      {/* Foundation down to the lowest ground, a hand's width inside the walls */}
      <mesh position={[0, -footing / 2 - 0.02, 0]} receiveShadow castShadow>
        <boxGeometry args={[w * 2 - 0.06, footing, d * 2 - 0.06]} />
        <meshStandardMaterial color={c.stone} roughness={0.95} />
      </mesh>
      <mesh position={[0, -0.02, 0]} receiveShadow>
        <boxGeometry args={[w * 2, 0.04, d * 2]} />
        <meshStandardMaterial color={c.floor} emissive={c.floor} emissiveIntensity={0.3} roughness={0.85} />
      </mesh>
      <Lining shape={s} color={c.wall} />
      {walls.map((b, i) => (
        <mesh key={i} position={[-(b.r0 + b.r1) / 2, b.top / 2, (b.f0 + b.f1) / 2]} castShadow receiveShadow>
          <boxGeometry args={[b.r1 - b.r0, b.top, b.f1 - b.f0]} />
          {/* DoubleSide: a camera dipping into a wall must not see through the house. */}
          <meshStandardMaterial color={c.wall} roughness={0.85} side={THREE.DoubleSide} />
        </mesh>
      ))}
      {/* Over the door, then its frame */}
      <mesh position={[0, (doorH + wallH) / 2, -d + wallT / 2]} castShadow>
        <boxGeometry args={[doorHalf * 2, wallH - doorH, wallT]} />
        <meshStandardMaterial color={c.wall} roughness={0.85} side={THREE.DoubleSide} />
      </mesh>
      {[-1, 1].map((k) => (
        <mesh key={k} position={[k * (doorHalf + 0.04), doorH / 2, -d + wallT / 2]}>
          <boxGeometry args={[0.1, doorH, wallT + 0.06]} />
          <meshStandardMaterial color={c.trim} roughness={0.8} />
        </mesh>
      ))}
      <mesh position={[0, doorH + 0.05, -d + wallT / 2]}>
        <boxGeometry args={[doorHalf * 2 + 0.18, 0.1, wallT + 0.06]} />
        <meshStandardMaterial color={c.trim} roughness={0.8} />
      </mesh>
      {/* Ramp from the door to the ground */}
      <mesh position={[0, -drop / 2 - 0.05 * Math.cos(pitch), -d - fit.rampLen / 2]} rotation={[-pitch, 0, 0]} receiveShadow>
        <boxGeometry args={[doorHalf * 2, 0.1, Math.hypot(drop, fit.rampLen) + 0.06]} />
        <meshStandardMaterial color={c.trim} roughness={0.9} />
      </mesh>
    </group>
  );
}

/** The inside face of each wall, lit as the lamps would light it. */
function Lining({ shape: s, color }: { shape: BuildingShape; color: string }) {
  const w = s.halfW - s.wallT - 0.01, d = s.halfD - s.wallT - 0.01;
  const side = w - s.doorHalf;
  const panels: { key: string; x: number; y: number; z: number; yaw: number; width: number; height: number }[] = [
    { key: 'back', x: 0, y: s.wallH / 2, z: d, yaw: Math.PI, width: w * 2, height: s.wallH },
    { key: 'left', x: w, y: s.wallH / 2, z: 0, yaw: -Math.PI / 2, width: d * 2, height: s.wallH },
    { key: 'right', x: -w, y: s.wallH / 2, z: 0, yaw: Math.PI / 2, width: d * 2, height: s.wallH },
    { key: 'front-a', x: s.doorHalf + side / 2, y: s.wallH / 2, z: -d, yaw: 0, width: side, height: s.wallH },
    { key: 'front-b', x: -s.doorHalf - side / 2, y: s.wallH / 2, z: -d, yaw: 0, width: side, height: s.wallH },
    { key: 'lintel', x: 0, y: (s.doorH + s.wallH) / 2, z: -d, yaw: 0, width: s.doorHalf * 2, height: s.wallH - s.doorH },
  ];
  return (
    <>
      {panels.map((p) => (
        <mesh key={p.key} position={[p.x, p.y, p.z]} rotation={[0, p.yaw, 0]} receiveShadow>
          <planeGeometry args={[p.width, p.height]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.4} roughness={0.9} />
        </mesh>
      ))}
    </>
  );
}

function Lamp({ x, y, z }: { x: number; y: number; z: number }) {
  return (
    <mesh position={[x, y, z]}>
      <cylinderGeometry args={[0.24, 0.3, 0.12, 16]} />
      <meshStandardMaterial color={LAMP} emissive={LAMP} emissiveIntensity={1.6} roughness={0.4} />
    </mesh>
  );
}

/** Bed, table, stove and a gable roof. */
function HouseInterior({ shape: s }: { shape: BuildingShape }) {
  const { halfW: w, halfD: d, wallH, wallT } = s;
  const c = PALETTE.house;
  const rise = 1.35;
  const over = 0.35;
  const slope = Math.atan2(rise, w);
  const slab = Math.hypot(rise, w) + over;
  const gable = useMemo(() => {
    const g = new THREE.Shape();
    g.moveTo(-w, 0); g.lineTo(w, 0); g.lineTo(0, rise); g.closePath();
    return g;
  }, [w]);
  return (
    <group>
      {/* Ceiling, so the room is closed under the roof */}
      <mesh position={[0, wallH + 0.03, 0]}>
        <boxGeometry args={[w * 2, 0.06, d * 2]} />
        <meshStandardMaterial color={c.wall} roughness={0.9} emissive={LAMP} emissiveIntensity={0.12} />
      </mesh>
      {[-1, 1].map((k) => (
        <mesh key={k} position={[0, wallH, k * (d - wallT / 2)]}>
          <shapeGeometry args={[gable]} />
          <meshStandardMaterial color={c.wall} roughness={0.85} side={THREE.DoubleSide} />
        </mesh>
      ))}
      {[-1, 1].map((k) => (
        <mesh key={k} position={[k * Math.cos(slope) * (slab / 2), wallH + rise - Math.sin(slope) * (slab / 2) + 0.08, 0]}
          rotation={[0, 0, -k * slope]} castShadow receiveShadow>
          <boxGeometry args={[slab, 0.14, d * 2 + over * 2]} />
          <meshStandardMaterial color={c.roof} roughness={0.85} />
        </mesh>
      ))}
      <Lamp x={0} y={wallH - 0.1} z={0} />
      {/* Bed */}
      <group position={[-HOUSE_BED.r, 0, HOUSE_BED.f]}>
        <mesh position={[0, HOUSE_BED.h / 2 - 0.05, 0]} castShadow>
          <boxGeometry args={[HOUSE_BED.w, HOUSE_BED.h - 0.1, HOUSE_BED.d]} />
          <meshStandardMaterial color={c.trim} roughness={0.8} />
        </mesh>
        <mesh position={[0, HOUSE_BED.h - 0.03, -0.12]}>
          <boxGeometry args={[HOUSE_BED.w - 0.08, 0.16, HOUSE_BED.d - 0.3]} />
          <meshStandardMaterial color="#4f7cac" roughness={0.95} />
        </mesh>
        <mesh position={[0, HOUSE_BED.h + 0.04, HOUSE_BED.d / 2 - 0.28]}>
          <boxGeometry args={[HOUSE_BED.w - 0.3, 0.14, 0.38]} />
          <meshStandardMaterial color="#f5efe2" roughness={0.95} />
        </mesh>
      </group>
      {/* Table */}
      <group position={[-HOUSE_TABLE.r, 0, HOUSE_TABLE.f]}>
        <mesh position={[0, HOUSE_TABLE.h - 0.03, 0]} castShadow>
          <boxGeometry args={[HOUSE_TABLE.w, 0.06, HOUSE_TABLE.d]} />
          <meshStandardMaterial color="#8a5a35" roughness={0.75} />
        </mesh>
        {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => (
          <mesh key={`${a}${b}`} position={[a * (HOUSE_TABLE.w / 2 - 0.08), (HOUSE_TABLE.h - 0.06) / 2, b * (HOUSE_TABLE.d / 2 - 0.08)]}>
            <boxGeometry args={[0.08, HOUSE_TABLE.h - 0.06, 0.08]} />
            <meshStandardMaterial color={c.trim} roughness={0.8} />
          </mesh>
        ))}
      </group>
      {/* Iron stove, its door aglow */}
      <group position={[-HOUSE_STOVE.r, 0, HOUSE_STOVE.f]}>
        <mesh position={[0, HOUSE_STOVE.h / 2, 0]} castShadow>
          <boxGeometry args={[HOUSE_STOVE.w, HOUSE_STOVE.h, HOUSE_STOVE.d]} />
          <meshStandardMaterial color="#2d2f33" metalness={0.6} roughness={0.5} />
        </mesh>
        <mesh position={[0, HOUSE_STOVE.h * 0.45, -HOUSE_STOVE.d / 2 - 0.01]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[0.45, 0.32]} />
          <meshStandardMaterial color="#ff7a2a" emissive="#ff6a1a" emissiveIntensity={1.4} />
        </mesh>
        <mesh position={[0, (HOUSE_STOVE.h + wallH) / 2, 0.15]}>
          <cylinderGeometry args={[0.09, 0.09, wallH - HOUSE_STOVE.h, 12]} />
          <meshStandardMaterial color="#2d2f33" metalness={0.6} roughness={0.5} />
        </mesh>
      </group>
    </group>
  );
}

/** Someone this close to the doorway (m) opens the door. */
const DOOR_NEAR_M = 2.6;

/** The house door: hung on one side, it swings in when anyone comes near. */
function SwingDoor({ shape: s, selfId }: { shape: BuildingShape; selfId: string }) {
  const hinge = useRef<THREE.Group>(null);
  const world = useMemo(() => new THREE.Vector3(), []);
  const open = useRef(false);
  const next = useRef(0);
  useFrame(({ clock }, dt) => {
    const g = hinge.current;
    if (!g) return;
    const now = clock.elapsedTime;
    if (now >= next.current || next.current - now > 1) {
      next.current = now + 0.15;
      g.getWorldPosition(world);
      open.current = getBrainPhysics().getBodies().some((b) => (b.id === selfId || b.kind === 'self' || b.kind === 'avatar')
        && Math.hypot(b.pos[0] - world.x, b.pos[1] - world.y, b.pos[2] - world.z) < DOOR_NEAR_M);
    }
    const to = open.current ? -1.75 : 0;
    g.rotation.y += (to - g.rotation.y) * Math.min(1, dt * 6);
  });
  const w = s.doorHalf * 2 - 0.04;
  const h = s.doorH - 0.04;
  return (
    <group ref={hinge} position={[-s.doorHalf + 0.02, 0.02, -s.halfD + s.wallT / 2]}>
      <mesh position={[w / 2, h / 2, 0]} castShadow>
        <boxGeometry args={[w, h, 0.07]} />
        <meshStandardMaterial color="#7a4a26" roughness={0.75} />
      </mesh>
      {[0.28, 0.72].map((k) => (
        <mesh key={k} position={[w / 2, h * k, 0]}>
          <boxGeometry args={[w - 0.3, h * 0.32, 0.09]} />
          <meshStandardMaterial color="#8f5a30" roughness={0.75} />
        </mesh>
      ))}
      <mesh position={[w - 0.12, h * 0.48, 0]}>
        <boxGeometry args={[0.05, 0.05, 0.2]} />
        <meshStandardMaterial color="#d6b35a" metalness={0.8} roughness={0.3} />
      </mesh>
    </group>
  );
}

const SIGN_OUT = { w: 4.2, h: 0.62 };
const SIGN_IN = { w: 4.4, h: 1.2 };

/** Flat roof, lamps and the name, outside over the door and inside over the counter. */
function BarInterior({ shape: s, name }: { shape: BuildingShape; name: string }) {
  const { halfW: w, halfD: d, wallH, wallT, doorH } = s;
  return (
    <group>
      <mesh position={[0, wallH + 0.15, 0]} castShadow receiveShadow>
        <boxGeometry args={[w * 2 + 0.5, 0.3, d * 2 + 0.5]} />
        <meshStandardMaterial color={PALETTE.bar.roof} roughness={0.8} emissive={LAMP} emissiveIntensity={0.06} />
      </mesh>
      {[-0.55, 0, 0.55].flatMap((x) => [-0.5, 0.5].map((z) => (
        <Lamp key={`${x}:${z}`} x={x * w} y={wallH - 0.08} z={z * d} />
      )))}
      {name && (
        <>
          <group position={[0, (doorH + 0.12 + wallH) / 2, -d - 0.06]} rotation={[0, Math.PI, 0]}>
            <NameSign text={name} width={SIGN_OUT.w} height={SIGN_OUT.h} />
          </group>
          <group position={[0, 2.5, d - wallT - 0.06]} rotation={[0, Math.PI, 0]}>
            <NameSign text={name} width={SIGN_IN.w} height={SIGN_IN.h} />
          </group>
        </>
      )}
    </group>
  );
}

/**
 * What stands inside a building as blocks of its own. Mount it beside the
 * building's `BuilderBlockView`, not in it: each block places itself.
 */
export function StructurePieces({ record }: { record: PlacementRecord }) {
  const site = useStructureSite(record);
  return site && record.prefabId === BLANK_BAR_ID
    ? <BarPieces record={record} frame={site.frame} shape={site.shape} fit={site.fit} />
    : null;
}

/** The counter, stools, tables and games, as in the village bar. */
function BarPieces({ record, frame, shape, fit }: {
  record: PlacementRecord; frame: StructureFrame; shape: BuildingShape; fit: GroundFit;
}) {
  const id = record.placementId;
  const anchor = `bar-site:${id}`;
  const pieces = useMemo(() => buildBarFurniture(id, anchor, -shape.halfW + shape.wallT), [id, anchor, shape]);
  useBarFurnitureAnchors(pieces, id);
  const activeTableId = useActiveTableId();
  useEffect(() => {
    registerLocalSiteFrame(anchor, frame.normal, frame.forward, frame.right, frame.world);
    const engine = getBuilderBlockEngine();
    for (const f of pieces) {
      const ground = groundOver(siteToNormal(frame, f.rightOffset, f.forwardOffset), frame.world ?? 'earth');
      engine.placeBlock({
        id: f.blockId, kind: f.kind, anchorPeerId: anchor,
        rightOffset: f.rightOffset, forwardOffset: f.forwardOffset,
        // Stand on the bar's floor, whatever the ground does under it.
        upOffset: fit.floor + floorBulge(f.rightOffset, f.forwardOffset, frame.radius) - ground + f.upOffset,
        mass: f.mass, basin: f.basin,
        // The counter is solid through the bar's own deck.
        meta: f.kind === 'bar-counter' ? { ...f.meta, solidRadius: 0 } : f.meta,
      });
    }
    return () => { for (const f of pieces) engine.removeBlock(f.blockId, f.kind); };
  }, [anchor, frame, fit, pieces]);
  return (
    <>
      {pieces.map((f) => (
        <BuilderBlockView key={f.bodyId} bodyId={f.bodyId}>
          {() => (
            <BarFurnitureMesh item={f} atDarts={activeTableId === `pub:darts:${id}`} atCards={activeTableId === `pub:cards:${id}`} />
          )}
        </BuilderBlockView>
      ))}
    </>
  );
}

/** The posts pinned to the outside walls, and the pictures hung on any. */
function WallArt({ record }: { record: PlacementRecord }) {
  return (
    <>
      {[...exteriorPanels(record.prefabId), ...interiorPanels(record.prefabId)].map((p) => {
        const picture = hungPicture(record, p.slot);
        if (picture) {
          return (
            <group key={p.slot} position={[-p.r, 0, p.f]} rotation={[0, panelYaw(p), 0]}>
              <HungPicture picture={picture} wallWidth={p.width} wallHeight={p.height} />
            </group>
          );
        }
        if (isInteriorSlot(p.slot)) return null;
        const postId = buildingWallPostId(record, p.slot);
        if (!postId || isPostUnsupported(postId)) return null;
        const height = p.height - ART_SILL_M * 2;
        return (
          <group key={p.slot} position={[-p.r, ART_SILL_M, p.f]} rotation={[0, panelYaw(p), 0]}>
            <WallPostBillboard
              postId={postId}
              placementId={wallArtKey(record.placementId, p.slot)}
              width={Math.min(p.width - 0.2, height * 2.2)}
              height={height}
              depth={0.04}
            />
          </group>
        );
      })}
    </>
  );
}

/**
 * Tap targets over the outside faces; they face out, so the room inside
 * stays free. An inside wall takes taps only while a picture is being hung
 * or already hangs there.
 */
function PanelTaps({ record, selectedSlot, hanging, onPick }: {
  record: PlacementRecord; selectedSlot?: string | null; hanging?: boolean; onPick: (p: WallPanel) => void;
}) {
  const inside = interiorPanels(record.prefabId).filter((p) => hanging || p.slot === selectedSlot || hungPicture(record, p.slot));
  return (
    <>
      {[...exteriorPanels(record.prefabId), ...inside].map((p) => (
        <mesh
          key={p.slot}
          position={[-p.r + -p.or * 0.09, p.height / 2, p.f + p.of * 0.09]}
          rotation={[0, panelYaw(p), 0]}
          onClick={(e) => {
            e.stopPropagation();
            // Looking around ends in a click too: don't hang a picture with it.
            if (hanging && e.delta > 8) return;
            onPick(p);
          }}
        >
          <planeGeometry args={[p.width, p.height]} />
          <meshBasicMaterial color="#a78bfa" transparent opacity={hanging || p.slot === selectedSlot ? 0.25 : 0} depthWrite={false} />
        </mesh>
      ))}
    </>
  );
}
