/**
 * NpcSwarmLayer — Phase 7 presentation layer for the live NPC roster.
 *
 * Subscribes to `npcRegistry`, renders real builder-block bodies for each
 * NPC, and keeps only the world resource markers.
 * NPC motion now comes from the scheduler updating the registry/body blocks,
 * so this layer no longer fakes embodiment with local drift capsules.
 *
 * Discipline:
 *   - Read-only adapter. Never writes the field, never calls
 *     builderBlockEngine, never mutates economy. The NPC engine still
 *     owns spawn / despawn / drives.
 *   - Uses registry/body-block state only; no local fake drift model.
 *   - No Math.random in visuals.
 */
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { subscribe as subscribeRegistry } from '@/lib/brain/npc/npcRegistry';
import type { Npc } from '@/lib/brain/npc/npcTypes';
import { BuilderBlockView } from '@/components/brain/builder/BuilderBlockView';
import { onNpcDecision } from '@/lib/brain/npc/npc.bus';
import { bootNpcWorld } from '@/lib/brain/npc/bootNpcWorld';
import { waitForSceneTurn } from '@/lib/guardrails/sceneGate';
import { retainNpcScene, reportNpcViewerDistance } from '@/lib/brain/npc/npcSceneGate';
import { getEarthLocalSiteFrame, worldPosToLocalNormal } from '@/lib/brain/earth';
import { arcMetres } from '@/lib/brain/sea/seaLife';
import { subscribeDroppedTools, toolsOwnedByNpc } from '@/lib/world/droppedToolsStore';
import { toolKindOf, type NpcToolKind } from '@/lib/brain/npc/npcTools';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { BUCKET_GRIP_Y, BucketModel } from '@/components/world/BucketModel';
import { FishingRodModel } from '@/components/world/FishingRodModel';
import { CRATE_LIFT, pubPhase, pubRole } from '@/lib/brain/npc/villagePub';
import { villagerClock } from '@/lib/brain/npc/villageSchedule';
import { LOUNGE_FLOOR } from '@/lib/pub/pubLounge';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { drinkInHand, useVillageTab } from '@/lib/world/tradingStand/villageTab';
import { VillageHomesLayer } from './VillageHomesLayer';

/** Stable color from id hash → HSL string. */
function colorFromId(id: string): string {
  let h = 5381 >>> 0;
  for (let i = 0; i < id.length; i++) h = (((h << 5) + h) ^ id.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return `hsl(${hue}, 70%, 55%)`;
}

/** The tool kind a drive works with, so the NPC holds the right one. */
const DRIVE_TOOL: Partial<Record<string, NpcToolKind>> = {
  gather: 'chop',
  craft: 'chop',
  hunt: 'whittle',
  drink: 'carry',
  fish: 'fish',
};

/** Tools this NPC picked up (prefab ids), kept live as pickups land. */
function useOwnedTools(npcName: string): string[] {
  const [owned, setOwned] = useState<string[]>(() => toolsOwnedByNpc(npcName));
  useEffect(() => {
    const refresh = () => setOwned((prev) => {
      const next = toolsOwnedByNpc(npcName);
      return next.length === prev.length && next.every((id, i) => id === prev[i]) ? prev : next;
    });
    refresh();
    return subscribeDroppedTools(refresh);
  }, [npcName]);
  return owned;
}

/** Which owned tool is in hand: the one the current work needs, else the first. */
function toolInHand(owned: string[], drive: string | undefined): string | null {
  if (owned.length === 0) return null;
  const want = drive ? DRIVE_TOOL[drive] : undefined;
  return (want && owned.find((id) => toolKindOf(id) === want)) || owned[0];
}

/** Villagers are small: a full-size bucket would drag on the ground. */
const NPC_BUCKET_SCALE = 0.55;
const NPC_ROD_SCALE = 0.55;
/** The right arm lies along -x in its block's frame; its hand is at that end. */
const NPC_HAND_X = -0.22;

function HeldToolMesh({ prefabId }: { prefabId: string }) {
  if (toolKindOf(prefabId) === 'carry') {
    // Hanging from the hand by its handle.
    return (
      <group position={[NPC_HAND_X, -0.02 - BUCKET_GRIP_Y * NPC_BUCKET_SCALE, 0.04]} scale={NPC_BUCKET_SCALE}>
        <BucketModel raised />
      </group>
    );
  }
  if (toolKindOf(prefabId) === 'fish') {
    return (
      <group position={[NPC_HAND_X, 0, 0.05]} scale={NPC_ROD_SCALE}>
        <FishingRodModel prefabId={prefabId} />
      </group>
    );
  }
  const color = getPrefab(prefabId)?.color ?? '#9ca3af';
  return (
    <group position={[NPC_HAND_X, 0.0, 0.05]}>
      <mesh castShadow>
        <cylinderGeometry args={[0.014, 0.014, 0.42, 8]} />
        <meshStandardMaterial color="#8b5a2b" roughness={0.85} />
      </mesh>
      <mesh position={[0.03, 0.19, 0]} castShadow>
        <boxGeometry args={[0.08, 0.05, 0.02]} />
        <meshStandardMaterial color={color} roughness={0.5} metalness={0.2} />
      </mesh>
    </group>
  );
}

/** Glass of each drink on the menu, by what is in it. */
const DRINK_COLOR: Record<string, string> = {
  'spring-water': '#bfe3f5', 'green-cat-ale': '#d98a1f', 'orchard-cider': '#e3b23c',
  'red-dragon-stout': '#2b1712', 'honey-mead': '#e0a526', 'dragonfire-whisky': '#b5541c',
};

/** A small glass in the villager's hand. */
function HeldGlass({ drinkId }: { drinkId: string }) {
  return (
    <group position={[NPC_HAND_X, 0.05, 0.06]}>
      <mesh>
        <cylinderGeometry args={[0.055, 0.045, 0.15, 12, 1, true]} />
        <meshStandardMaterial color="#e6f3fa" transparent opacity={0.4} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, -0.015, 0]}>
        <cylinderGeometry args={[0.049, 0.042, 0.11, 12]} />
        <meshStandardMaterial color={DRINK_COLOR[drinkId] ?? '#d98a1f'} roughness={0.35} />
      </mesh>
    </group>
  );
}

/** What a villager standing `lift` metres off the floor stands on, seen from its body. */
function Crate({ lift }: { lift: number }) {
  return (
    <mesh position={[0, -CORE_UP - lift / 2, 0]} castShadow receiveShadow>
      <boxGeometry args={[0.6, lift, 0.6]} />
      <meshStandardMaterial color="#8a6238" roughness={0.9} />
    </mesh>
  );
}
/** Height of a villager's body block over its feet (`npcBody.ts`). */
const CORE_UP = 0.46;

/** What an evening out puts in a villager's hand and under its feet. */
function usePubProps(npc: Npc): { drinkId: string | null; crate: number } {
  const tab = useVillageTab();
  if (!npc.atPub) return { drinkId: null, crate: 0 };
  const { day, hour } = villagerClock(npc.name, getEarthPoseTime());
  const role = pubRole(npc.name, day);
  const up = npc.up ?? 0;
  if (role?.kind === 'bartender') return { drinkId: null, crate: up === CRATE_LIFT.bar ? up : 0 };
  if (role?.kind !== 'party') return { drinkId: null, crate: 0 };
  return {
    drinkId: drinkInHand(tab, role.seat, pubPhase(hour))?.id ?? null,
    crate: up === LOUNGE_FLOOR + CRATE_LIFT.arcade ? CRATE_LIFT.arcade : 0,
  };
}

function NpcBodies({ npc }: { npc: Npc }) {
  const pulseRef = useRef<number>(0); // seconds remaining on pulse

  const color = useMemo(() => colorFromId(npc.id), [npc.id]);
  const owned = useOwnedTools(npc.name);
  // Tools stay at home on an evening out.
  const inHand = npc.atPub ? null : toolInHand(owned, npc.currentDrive);
  const { drinkId, crate } = usePubProps(npc);

  useEffect(() => {
    const unsub = onNpcDecision((evt) => {
      if (evt.npcId !== npc.id) return;
      const resourceVerbs = new Set(['drink', 'eat', 'hunt', 'fish', 'gather', 'craft']);
      if (resourceVerbs.has(evt.verb)) pulseRef.current = 0.4;
    });
    return () => { unsub(); };
  }, [npc.id]);

  useFrame((_state, delta) => {
    // Pulse decay — 1.0 → 1.15 → 1.0 over 0.4 s on resource-verb hits.
    if (pulseRef.current > 0) {
      pulseRef.current = Math.max(0, pulseRef.current - delta);
    }
  });

  return (
    <>
      {npc.body.map((slot) => (
        <BuilderBlockView key={`${npc.id}:${slot.kind}`} bodyId={`npc:${slot.kind}:${npc.id}:${slot.kind}`}>
          {() => (
            <>
              <NpcBodyMesh slotKind={slot.kind} color={color} pulseRef={pulseRef} />
              {slot.kind === 'arm_r' && inHand && <HeldToolMesh prefabId={inHand} />}
              {slot.kind === 'arm_r' && drinkId && <HeldGlass drinkId={drinkId} />}
              {slot.kind === 'core' && crate > 0 && <Crate lift={crate} />}
            </>
          )}
        </BuilderBlockView>
      ))}
    </>
  );
}

function currentPulseScale(pulseRef: MutableRefObject<number>): number {
  if (pulseRef.current <= 0) return 1;
  const t = pulseRef.current / 0.4;
  return 1 + Math.sin(t * Math.PI) * 0.15;
}

function NpcBodyMesh({ slotKind, color, pulseRef }: { slotKind: Npc['body'][number]['kind']; color: string; pulseRef: MutableRefObject<number> }) {
  const ref = useRef<THREE.Mesh>(null);

  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const s = currentPulseScale(pulseRef);
    // Idle bodies sit at scale 1: skip the matrix write so dozens of slots stay quiet.
    if (mesh.scale.x === s) return;
    mesh.scale.set(s, s, s);
  });

  if (slotKind === 'head') {
    return (
      <mesh ref={ref} castShadow>
        <sphereGeometry args={[0.13, 14, 12]} />
        <meshStandardMaterial color={color} roughness={0.5} metalness={0.06} />
      </mesh>
    );
  }
  if (slotKind === 'core') {
    return (
      <mesh ref={ref} castShadow>
        <capsuleGeometry args={[0.14, 0.44, 6, 12]} />
        <meshStandardMaterial color={color} roughness={0.62} metalness={0.04} />
      </mesh>
    );
  }
  return (
    <mesh ref={ref} castShadow rotation={[0, 0, slotKind.includes('arm') ? Math.PI / 2 : 0]}>
      <capsuleGeometry args={[0.065, 0.36, 4, 10]} />
      <meshStandardMaterial color={color} roughness={0.72} metalness={0.03} />
    </mesh>
  );
}

export function NpcSwarmLayer({ anchorPeerId }: { anchorPeerId: string }) {
  const [roster, setRoster] = useState<Npc[]>([]);

  useEffect(() => {
    // Boot NPCs anchored to the shared village frame so they appear in
    // the same world site the camera + WetWorkHabitat live on. The village
    // takes its turn in the guardrails' loading chain.
    const leaving = new AbortController();
    void waitForSceneTurn('brain-game', { signal: leaving.signal }).then((turn) => {
      if (turn !== 'aborted') void bootNpcWorld(anchorPeerId);
    });
    // The heartbeat only ticks while a scene showing the village is mounted.
    const releaseScene = retainNpcScene();
    const unsub = subscribeRegistry(setRoster);
    return () => { leaving.abort(); unsub(); releaseScene(); };
  }, [anchorPeerId]);

  // Once a second, tell the heartbeat how far the viewer is from the
  // village, so it sleeps while they explore elsewhere on the planet.
  const { camera } = useThree();
  const lastProbe = useRef(0);
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (t - lastProbe.current < 1) return;
    lastProbe.current = t;
    try {
      const viewN = worldPosToLocalNormal([camera.position.x, camera.position.y, camera.position.z]);
      reportNpcViewerDistance(arcMetres(viewN, getEarthLocalSiteFrame(anchorPeerId).normal));
    } catch { /* keep the last answer */ }
  });

  return (
    <group>
      {/* Homes are walk-in, so a villager asleep inside is drawn like any other. */}
      {roster.map((npc) => <NpcBodies key={npc.id} npc={npc} />)}
      <VillageHomesLayer />
    </group>
  );
}

export default NpcSwarmLayer;