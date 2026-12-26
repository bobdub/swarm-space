/**
 * StructurePlacement — a placed User House, Blank Bar or Jetty with its
 * owner's controls. Tap an outside wall to pick it: the chip that opens
 * decorates that wall, moves, names, refreshes or removes the building.
 * The jetty itself and its boat are drawn by `DockLayer`; here is its post.
 */
import { useState, useSyncExternalStore } from 'react';
import { Html } from '@react-three/drei';
import { BuilderBlockView } from '@/components/brain/builder/BuilderBlockView';
import { StructurePieces, StructureView, useStructureSite } from '@/components/world/StructureView';
import { StructureGhost } from '@/components/world/StructureGhost';
import { BLANK_BAR_ID, JETTY_ID, getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { getHeldTool } from '@/lib/world/heldToolStore';
import { ownsPlacement } from '@/lib/world/buildOwnership';
import { idleDays, isMainBrainScope } from '@/lib/world/placementActivity';
import { clearBuildingWall, buildingWallPostId, hungPicture } from '@/lib/world/wallDecorations';
import { getPictureInHand, subscribePictureInHand } from '@/lib/world/pictureHanging';
import { cleanStructureName } from '@/lib/world/structureRules';
import { isInteriorSlot, panelYaw, wallPanel, type WallPanel } from '@/lib/world/structureShape';
import { touchLocalPlacement, type PlacementRecord } from '@/lib/world/worldPlacementsStore';

export interface StructurePlacementProps {
  record: PlacementRecord;
  selfId: string;
  selected: boolean;
  /** Not raised: an older bar or jetty stands within 800 m. */
  crowded: boolean;
  showChip: boolean;
  onSelect: (id: string | null) => void;
  onEdit: (rec: PlacementRecord) => void;
  onDelete: (rec: PlacementRecord) => void;
  onDecorate?: (rec: PlacementRecord, slot: string) => void;
  onRename?: (rec: PlacementRecord) => void;
  /** Hang the picture in hand on this wall. */
  onHang?: (rec: PlacementRecord, slot: string) => void;
}

const FRONT = 'front-right';

export function StructurePlacement(props: StructurePlacementProps) {
  const { record: rec, selfId, selected, crowded, showChip, onSelect } = props;
  const [slot, setSlot] = useState<string>(FRONT);
  const hanging = !!useSyncExternalStore(subscribePictureInHand, getPictureInHand);
  const owned = ownsPlacement(rec, selfId);
  const prefab = getPrefab(rec.prefabId);
  if (!prefab || (crowded && !owned)) return null;
  const bodyId = `${rec.prefabId}:${rec.placementId}`;
  const pick = (p: WallPanel) => {
    if (hanging) {
      props.onHang?.(rec, p.slot);
      return;
    }
    if (getHeldTool()) return;
    const same = selected && slot === p.slot;
    setSlot(p.slot);
    onSelect(same ? null : rec.placementId);
  };

  if (crowded) {
    return (
      <BuilderBlockView bodyId={bodyId}>
        {() => (
          <group rotation={[0, rec.yaw ?? 0, 0]}>
            <StructureGhost prefabId={rec.prefabId} ok={false} opacity={0.18} />
            <Chip position={[0, 1.8, 0]}>
              <span>An older {rec.prefabId === JETTY_ID ? 'jetty' : 'bar'} stands within 800 m, so this one stays unbuilt.</span>
              <button type="button" style={btn} onClick={() => props.onEdit(rec)}>Move it</button>
              <button type="button" style={{ ...btn, color: '#fda4af' }} onClick={() => props.onDelete(rec)}>Delete</button>
            </Chip>
          </group>
        )}
      </BuilderBlockView>
    );
  }

  if (rec.prefabId === JETTY_ID) {
    return (
      <BuilderBlockView bodyId={bodyId}>
        {() => (
          <group>
            <JettyPost
              highlight={selected}
              onTap={owned ? () => { if (!getHeldTool()) onSelect(selected ? null : rec.placementId); } : undefined}
            />
            {selected && owned && showChip && <OwnerChip {...props} position={[0, 2.5, 0]} />}
          </group>
        )}
      </BuilderBlockView>
    );
  }

  const isBar = rec.prefabId === BLANK_BAR_ID;
  return (
    <>
      <BuilderBlockView bodyId={bodyId}>
        {() => (
          <StructureView
            record={rec}
            selfId={selfId}
            selectedSlot={selected && owned ? slot : null}
            onPickPanel={owned ? pick : undefined}
            hanging={hanging && owned}
          >
            {selected && owned && showChip && !hanging && <WallChip {...props} slot={slot} />}
            {isBar && owned && !cleanStructureName(rec.structureName) && !selected && props.onRename && (
              <NameYourBar rec={rec} onRename={props.onRename} />
            )}
          </StructureView>
        )}
      </BuilderBlockView>
      <StructurePieces record={rec} />
    </>
  );
}

/** The post that marks a player's jetty on the shore. */
function JettyPost({ highlight, onTap }: { highlight: boolean; onTap?: () => void }) {
  return (
    <group onClick={onTap ? (e) => { e.stopPropagation(); onTap(); } : undefined}>
      <mesh position={[0, 0.9, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.13, 1.8, 10]} />
        <meshStandardMaterial color="#6b4527" roughness={0.9} emissive={highlight ? '#f59e0b' : '#000000'} emissiveIntensity={highlight ? 0.3 : 0} />
      </mesh>
      {/* A coil of mooring rope and a lamp */}
      <mesh position={[0, 1.15, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.15, 0.05, 8, 18]} />
        <meshStandardMaterial color="#d8c27a" roughness={0.95} />
      </mesh>
      <mesh position={[0, 1.92, 0]}>
        <sphereGeometry args={[0.13, 14, 10]} />
        <meshStandardMaterial color="#ffd9a8" emissive="#ffd9a8" emissiveIntensity={1.5} />
      </mesh>
    </group>
  );
}

/** The owner's chip, held just off the wall it is about. */
function WallChip(props: StructurePlacementProps & { slot: string }) {
  const panel = wallPanel(props.record.prefabId, props.slot);
  if (!panel) return null;
  return (
    <group position={[-panel.r, 0, panel.f]} rotation={[0, panelYaw(panel), 0]}>
      <OwnerChip {...props} panel={panel} position={[0, 1.5, 0.7]} />
    </group>
  );
}

function OwnerChip({ record: rec, panel, position, onSelect, onEdit, onDelete, onDecorate, onRename }: StructurePlacementProps & {
  panel?: WallPanel; position: [number, number, number];
}) {
  const picture = panel ? hungPicture(rec, panel.slot) : null;
  const art = panel ? picture ?? buildingWallPostId(rec, panel.slot) : null;
  const days = idleDays(rec);
  if (panel && isInteriorSlot(panel.slot)) {
    // Seen from a step or two away, so small, flat to the wall and only about the picture.
    return picture && (
      <Chip position={[0, 0.75, 0.12]} size={2.6}>
        <button type="button" style={btn} onClick={() => { void clearBuildingWall(rec.placementId, panel.slot); }}>Take picture down</button>
      </Chip>
    );
  }
  return (
    <Chip position={position}>
      {panel && onDecorate && !isInteriorSlot(panel.slot) && (
        <button type="button" style={{ ...btn, color: '#7dd3fc' }} title={`Pin a post or hang a picture on the ${panel.label}`}
          onClick={() => onDecorate(rec, panel.slot)}>
          {art ? 'Change this wall' : 'Decorate this wall'}
        </button>
      )}
      {panel && art && (
        <button type="button" style={btn} onClick={() => { void clearBuildingWall(rec.placementId, panel.slot); }}>{picture ? 'Take picture down' : 'Clear wall'}</button>
      )}
      {rec.prefabId === BLANK_BAR_ID && onRename && (
        <button type="button" style={{ ...btn, color: '#fde68a' }} onClick={() => onRename(rec)}>
          {cleanStructureName(rec.structureName) ? 'Rename' : 'Name your bar'}
        </button>
      )}
      <button type="button" style={btn} onClick={() => onEdit(rec)}>Move</button>
      {isMainBrainScope(rec) && (
        <button type="button" style={{ ...btn, color: '#a7f3d0' }} title="Keeps this building active for everyone."
          onClick={() => { void touchLocalPlacement(rec.placementId); }}>
          Refresh{days > 0 ? ` · ${days}d` : ''}
        </button>
      )}
      <button type="button" style={{ ...btn, color: '#fda4af' }} onClick={() => onDelete(rec)}>Delete</button>
      <button type="button" style={btn} onClick={() => onSelect(null)}>Cancel</button>
    </Chip>
  );
}

/** Over the door of a bar without a name, for its owner only. */
function NameYourBar({ rec, onRename }: { rec: PlacementRecord; onRename: (rec: PlacementRecord) => void }) {
  const site = useStructureSite(rec);
  if (!site) return null;
  return (
    <Chip position={[0, site.shape.doorH + 0.5, -site.shape.halfD - 0.3]}>
      <button type="button" style={{ ...btn, color: '#fde68a' }} onClick={() => onRename(rec)}>Name your bar</button>
    </Chip>
  );
}

function Chip({ position, size = 8, children }: { position: [number, number, number]; size?: number; children: React.ReactNode }) {
  return (
    <Html position={position} center distanceFactor={size} occlude zIndexRange={[100, 0]} style={{ pointerEvents: 'auto', userSelect: 'none' }}>
      <div
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          display: 'flex', gap: 6, alignItems: 'center', padding: '6px 8px', borderRadius: 999,
          background: 'hsla(265,70%,8%,0.92)', border: '2px solid hsla(265,80%,65%,0.7)',
          boxShadow: '0 0 16px hsla(265,80%,65%,0.45)', fontFamily: 'system-ui, sans-serif',
          fontSize: 12, color: 'white', whiteSpace: 'nowrap',
        }}
      >
        {children}
      </div>
    </Html>
  );
}

const btn: React.CSSProperties = {
  appearance: 'none', border: 'none', background: 'hsla(0,0%,100%,0.08)', color: 'white',
  borderRadius: 999, padding: '4px 10px', fontWeight: 700, cursor: 'pointer', minWidth: 48,
};
