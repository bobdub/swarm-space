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
 *   - The heartbeat updates every villager eight times a second. Steps go
 *     straight to the meshes (`subscribeNpc`); React renders a villager only
 *     when its `NpcLook` changes, and the roster only when someone comes or goes.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type MutableRefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getNpc, subscribe as subscribeRegistry, subscribeNpc } from '@/lib/brain/npc/npcRegistry';
import type { Npc, NpcSlotKind } from '@/lib/brain/npc/npcTypes';
import { BuilderBlockView } from '@/components/brain/builder/BuilderBlockView';
import { onNpcDecision } from '@/lib/brain/npc/npc.bus';
import { bootNpcWorld } from '@/lib/brain/npc/bootNpcWorld';
import { waitForSceneTurn } from '@/lib/guardrails/sceneGate';
import { retainNpcScene, reportNpcViewerDistance } from '@/lib/brain/npc/npcSceneGate';
import { getEarthLocalSiteFrame, worldPosToLocalNormal } from '@/lib/brain/earth';
import { NIGHT_BEACH_DEG, arcMetres } from '@/lib/brain/sea/seaLife';
import { subscribeDroppedTools, toolsOwnedByNpc } from '@/lib/world/droppedToolsStore';
import { colorFromId, planKey } from '@/lib/brain/npc/rig/bodyPlan';
import { headingOf } from '@/lib/brain/npc/rig/motion';
import { toolInHand } from '@/lib/brain/npc/rig/villagerAct';
import { getBuilderRenderMode, useBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { CRATE_LIFT } from '@/lib/brain/npc/villagePub';
import { pubCompany, pubNow } from '@/lib/brain/npc/villageSchedule';
import { LOUNGE_FLOOR } from '@/lib/pub/pubLounge';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { VILLAGE_SHARK_ROD_ID } from '@/lib/brain/sea/rodCraft';
import { drinkInHand, useVillageTab, type Tab as VillageTab } from '@/lib/world/tradingStand/villageTab';
import { VillageHomesLayer } from './VillageHomesLayer';
import { HeldGlass, HeldToolMesh, LandedShark } from './HeldProps';
import { NpcUnicycle, canRide, type NpcWheel } from './NpcUnicycle';
import { CORE_UP, VillagerRig } from './VillagerRig';

const npcBlockBodyId = (id: string, slot: NpcSlotKind) => `npc:${slot}:${id}:${slot}`;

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

/** The right arm lies along -x in its block's frame; its hand is at that end. */
const NPC_HAND_X = -0.22;

/** What a villager standing `lift` metres off the floor stands on, seen from its body. */
function Crate({ lift }: { lift: number }) {
  return (
    <mesh position={[0, -CORE_UP - lift / 2, 0]} castShadow receiveShadow>
      <boxGeometry args={[0.6, lift, 0.6]} />
      <meshStandardMaterial color="#8a6238" roughness={0.9} />
    </mesh>
  );
}

/** Metres up the beach from the villager that its catch lies. */
const CATCH_BACK_M = 1.3;
/** Tonight's shark, behind the villager and along the shore, seen from its body (whose x runs against the village's). */
function Catch() {
  const sea = (NIGHT_BEACH_DEG * Math.PI) / 180;
  return (
    <group position={[Math.cos(sea) * CATCH_BACK_M, -CORE_UP, -Math.sin(sea) * CATCH_BACK_M]} rotation={[0, sea, 0]}>
      <LandedShark />
    </group>
  );
}

/** What an evening out puts in a villager's hand and under its feet. */
function pubProps(npc: Npc, tab: VillageTab): { drinkId: string | null; crate: number } {
  if (!npc.atPub) return { drinkId: null, crate: 0 };
  const seconds = getEarthPoseTime();
  const pub = pubNow(npc, seconds);
  const role = pub?.role;
  const up = npc.up ?? 0;
  if (role?.kind === 'bartender') return { drinkId: null, crate: up === CRATE_LIFT.bar ? up : 0 };
  if (role?.kind !== 'party') return { drinkId: null, crate: 0 };
  // In Game any of the four seats may be empty, so the glasses go round to whoever is there.
  const place = getBuilderRenderMode() === 'game' ? pubCompany(pub!.phase, seconds).indexOf(npc.name) : role.seat;
  return {
    drinkId: place >= 0 ? drinkInHand(tab, place, pub!.phase)?.id ?? null : null,
    crate: up === LOUNGE_FLOOR + CRATE_LIFT.arcade ? CRATE_LIFT.arcade : 0,
  };
}

/** Everything about a villager that React draws; where it stands is not in it. */
interface NpcLook {
  inHand: string | null;
  rides: boolean;
  drinkId: string | null;
  crate: number;
  landed: boolean;
  /** How grown and how grey it is. */
  plan: string;
}

function npcLook(npc: Npc, owned: readonly string[], tab: VillageTab): NpcLook {
  return {
    // Tools stay at home on an evening out, and a night at the beach takes a shark rod.
    inHand: npc.atPub ? null : npc.sharkNight ? VILLAGE_SHARK_ROD_ID : toolInHand(npc, owned),
    rides: canRide(npc, owned),
    ...pubProps(npc, tab),
    landed: npc.sharkNight === 'landed',
    plan: planKey(npc),
  };
}

const sameLook = (a: NpcLook, b: NpcLook) => (Object.keys(a) as Array<keyof NpcLook>).every((k) => a[k] === b[k]);

/** One villager as it is now, rendering again only when its look changes. */
function useNpcLook(first: Npc): { npc: Npc; look: NpcLook } {
  const { id } = first;
  const owned = useOwnedTools(first.name);
  const tab = useVillageTab();
  const [, again] = useReducer((n: number) => n + 1, 0);
  const npc = getNpc(id) ?? first;
  const look = npcLook(npc, owned, tab);
  const shown = useRef(look);
  useLayoutEffect(() => { shown.current = look; });
  useEffect(() => subscribeNpc(id, (next) => {
    if (!sameLook(npcLook(next, owned, tab), shown.current)) again();
  }), [id, owned, tab]);
  return { npc, look };
}

/**
 * One villager. Light draws its six plain slots; Base and Game draw one
 * detailed body (`VillagerRig`) on the core block. The physics blocks are the
 * same six in every mode.
 */
const NpcBodies = memo(function NpcBodies({ first }: { first: Npc }) {
  const mode = useBuilderRenderMode();
  const { npc, look: { inHand, rides, drinkId, crate, landed } } = useNpcLook(first);
  if (mode === 'light') return <PlainBody npc={npc} inHand={inHand} drinkId={drinkId} crate={crate} landed={landed} rides={rides} />;
  return (
    <BuilderBlockView steady bodyId={npcBlockBodyId(npc.id, 'core')}>
      {() => (
        <>
          <VillagerRig key={mode} npc={npc} animated={mode === 'game'} inHand={inHand} drinkId={drinkId} rides={rides} />
          {crate > 0 && <Crate lift={crate} />}
          {landed && <Catch />}
        </>
      )}
    </BuilderBlockView>
  );
});

/** Light's bodies are all one size: the unicycle under them, and how far it raises them (m). */
const PLAIN_WHEEL = { size: 0.62, lift: 0.22 };

/** Light: a sphere, a capsule trunk and four capsule limbs in one colour. */
function PlainBody({ npc, inHand, drinkId, crate, landed, rides }: { npc: Npc; inHand: string | null; drinkId: string | null; crate: number; landed: boolean; rides: boolean }) {
  const pulseRef = useRef<number>(0); // seconds remaining on pulse

  const color = useMemo(() => colorFromId(npc.id), [npc.id]);

  // Six plain slots on a wheel: all of them go up by what the seat lifts the body.
  const wheel = useRef<NpcWheel>(null);
  const last = useRef({ tx: npc.tx, tz: npc.tz, heading: 0 });
  const [moving, setMoving] = useState(false);
  const { id } = npc;
  useLayoutEffect(() => {
    if (!rides) return;
    const step = ({ tx, tz }: { tx: number; tz: number }) => {
      const at = last.current;
      const dx = tx - at.tx;
      const dz = tz - at.tz;
      const metres = Math.hypot(dx, dz);
      const heading = metres > 0.02 ? headingOf(dx, dz) : at.heading;
      last.current = { tx, tz, heading };
      setMoving(metres > 0.02);
      wheel.current?.set(metres > 0.02, heading, metres);
    };
    const now = getNpc(id);
    if (now) last.current = { ...last.current, tx: now.tx, tz: now.tz };
    step(last.current);
    return subscribeNpc(id, step);
  }, [id, rides]);
  const lift = rides && moving ? PLAIN_WHEEL.lift : 0;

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
        <BuilderBlockView steady key={`${npc.id}:${slot.kind}`} bodyId={npcBlockBodyId(npc.id, slot.kind)}>
          {() => (
            <group position={[0, lift, 0]}>
              <NpcBodyMesh slotKind={slot.kind} color={color} pulseRef={pulseRef} />
              {slot.kind === 'arm_r' && inHand && (
                <group position={[NPC_HAND_X, 0, 0.05]}><HeldToolMesh prefabId={inHand} /></group>
              )}
              {slot.kind === 'arm_r' && drinkId && (
                <group position={[NPC_HAND_X, 0.05, 0.06]}><HeldGlass drinkId={drinkId} /></group>
              )}
              {slot.kind === 'core' && crate > 0 && <Crate lift={crate} />}
              {slot.kind === 'core' && landed && <Catch />}
              {slot.kind === 'core' && rides && <group position={[0, -CORE_UP - lift, 0]}><NpcUnicycle ref={wheel} size={PLAIN_WHEEL.size} /></group>}
            </group>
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
    // Told of every step: only who lives here matters.
    const unsub = subscribeRegistry((next) => setRoster((prev) => (
      prev.length === next.length && next.every((npc, i) => npc.id === prev[i].id) ? prev : next)));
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
      {roster.map((npc) => <NpcBodies key={npc.id} first={npc} />)}
      <VillageHomesLayer />
    </group>
  );
}

export default NpcSwarmLayer;