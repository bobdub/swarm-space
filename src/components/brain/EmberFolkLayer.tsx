/**
 * EmberFolkLayer — the people of Ember's Brew and their honey bees
 * (`lib/brain/emberIsle/emberFolk.ts`), on the island's own ground.
 *
 * The bodies are the villagers' (`npc/villagerGeometry.ts`, `npc/rig`), at the
 * size the houses are built for, moved by the shared clock alone. Performance
 * decides as it does for villagers: only Game bends them every frame. Nothing
 * is sent or stored, and nobody here is in the home village's roster.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { at, frameQuat } from '@/components/brain/sea/JettyMesh';
import { useBeeMeshes } from '@/components/brain/nature/beeMeshes';
import { useBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { getEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { EMBER_HIVE_ID } from '@/lib/brain/emberIsle/emberPlants';
import { EMBER_FOLK, folkSpot, type EmberFolk } from '@/lib/brain/emberIsle/emberFolk';
import { EMBER_BEE_FLOWERS, EMBER_HIVE, EMBER_ISLE_NORTH, planNormal } from '@/lib/brain/emberIsle/emberIslePlan';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { beePoseAt, type V3 } from '@/lib/brain/nature/beeFlight';
import { solarHourAt } from '@/lib/brain/nature/wildClock';
import { hash01 } from '@/lib/brain/npc/npcIdentity';
import { villagerPlan, type BodyPlan } from '@/lib/brain/npc/rig/bodyPlan';
import { solveGait } from '@/lib/brain/npc/rig/gait';
import { sharedStride } from '@/lib/brain/npc/rig/motion';
import { HIPS, TRUNK, blankPose, limbJoint, poseBody } from '@/lib/brain/npc/rig/pose';
import { HIVE_DOOR } from './emberIsleProps';
import { HeldGlass } from './npc/HeldProps';
import { gripAt, villagerGeometry } from './npc/villagerGeometry';
import { makeSkinned } from './npc/VillagerRig';

/** Past the first a body is bent every third frame, and past the next it is not drawn (m). */
const NEAR_M = 35;
const VIEW_M = 220;
const BEE_VIEW_M = 70;
/** How often the skeps' colony is looked at (ms). */
const COLONY_LOOK_MS = 2000;
const DAY_S = 86400;

/** A villager's plan with what the story says of its looks. */
function folkPlan({ npc, looks }: EmberFolk): BodyPlan {
  const plan = villagerPlan(npc);
  return {
    ...plan, hair: looks.hair ?? plan.hair, face: { ...plan.face, beard: looks.beard ?? plan.face.beard },
    palette: { ...plan.palette, hair: looks.hairColor ?? plan.palette.hair, tunic: looks.tunic ?? plan.palette.tunic },
  };
}

const eye = new THREE.Vector3(), here = new THREE.Vector3(), scale = new THREE.Vector3();

function Folk({ folk, middle, animated }: { folk: EmberFolk; middle: THREE.Vector3; animated: boolean }) {
  const group = useRef<THREE.Group>(null);
  const prop = useRef<THREE.Group>(null);
  const plan = useMemo(() => folkPlan(folk), [folk]);
  const geometry = useMemo(() => villagerGeometry(plan), [plan]);
  const { mesh, bones } = useMemo(() => makeSkinned(plan, geometry), [plan, geometry]);
  useEffect(() => () => { geometry.dispose(); mesh.skeleton.dispose(); }, [geometry, mesh]);
  const pose = useMemo(() => blankPose(plan), [plan]);
  const hand = useMemo(() => ({ bone: bones[limbJoint(plan.limbs.findIndex((l) => l.kind === 'arm' && l.side === -1)) + 2], grip: gripAt(plan) }), [plan, bones]);
  const frame = useRef(-1);
  useEffect(() => { frame.current = -1; }, [animated, mesh]);

  useFrame(({ camera }) => {
    const g = group.current;
    if (!g) return;
    frame.current += 1;
    // Standing still for good outside Game.
    if (!animated && frame.current > 0) return;
    const seconds = animated ? getEarthPoseTime() : 0;
    const spot = folkSpot(folk, seconds);
    g.position.copy(at(spot.normal, spot.elevation)).sub(middle);
    g.quaternion.copy(frameQuat(spot.normal, spot.facing.map((v) => -v) as Vec3));
    // Leaving Game while far off must not leave it hidden.
    g.visible = true;
    if (animated) {
      const away = eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(g.getWorldPosition(here));
      g.visible = away < VIEW_M;
      if (frame.current > 0 && (!g.visible || (away > NEAR_M && frame.current % 3 !== 0))) return;
    }
    // The rig works in the body's own size.
    const speed = spot.pace / folk.size;
    const clock = seconds % DAY_S + hash01(`${folk.npc.name}:pose`) * 1000;
    poseBody(pose, plan, {
      speed, phase: speed > 0 ? sharedStride(speed, solveGait(plan, speed).stride, seconds).phase : 0, move: speed > 0 ? 1 : 0,
      now: { act: spot.act ?? folk.act, seconds: clock, holds: !!folk.drink, drink: !!folk.drink, seat: folk.seat / folk.size },
      before: null, mix: 1, seconds: clock, lookYaw: 0.35 * Math.sin(clock / 6.1) * Math.sin(clock / 2.7), lookPitch: 0,
    });
    bones[HIPS].position.copy(pose.hips);
    pose.turns.forEach((turn, i) => bones[i].quaternion.copy(turn));
    bones[TRUNK].scale.set(1 + 0.01 * pose.breath, 1, 1 + 0.022 * pose.breath);
    bones[HIPS].updateMatrixWorld(true);
    const p = prop.current;
    if (!p) return;
    hand.bone.matrixWorld.decompose(p.position, p.quaternion, scale);
    p.position.copy(hand.grip).applyMatrix4(hand.bone.matrixWorld);
    p.quaternion.setFromAxisAngle(eye.set(1, 0, 0), pose.tilt);
  });

  return (
    <group ref={group} scale={folk.size}>
      <primitive object={mesh} />
      {folk.drink && <group ref={prop}><HeldGlass drinkId={folk.drink} /></group>}
    </group>
  );
}

export function EmberFolkLayer({ middle }: { middle: THREE.Vector3 }) {
  const animated = useBuilderRenderMode() === 'game';
  return <>{EMBER_FOLK.filter((f) => f.drawn).map((f) => <Folk key={f.npc.id} folk={f} middle={middle} animated={animated} />)}</>;
}

/** What the skeps' block says of the colony in them; null when they are broken or not yet there. */
function skepsColony() {
  const m = getBuilderBlockEngine().getBlock(`hive:${EMBER_HIVE_ID}`)?.meta;
  return m ? { queenId: m.queenId as number, workers: m.workers as number, looks: m.looks as number[], bodyMass: m.bodyMass as number } : null;
}

/**
 * The bees of the hives on the trail: the workers of the colony that lives
 * there (`EMBER_HIVE_SITE` in `nature/wildHives.ts`), in its queen's colours.
 */
export function EmberBees({ middle }: { middle: THREE.Vector3 }) {
  const group = useRef<THREE.Group>(null);
  // Its queen and people are the colony's own (`nature/wildHives.ts`); while the skeps are broken there are none.
  const [colony, setColony] = useState<ReturnType<typeof skepsColony>>(null);
  useEffect(() => {
    const look = () => setColony((was) => {
      const now = skepsColony();
      return was?.queenId === now?.queenId && was?.workers === now?.workers ? was : now;
    });
    look();
    const timer = window.setInterval(look, COLONY_LOOK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const people = colony?.workers ?? 0;
  const bees = useBeeMeshes(Math.max(1, people), colony?.looks, colony?.bodyMass);
  const turn = useMemo(() => new THREE.Euler(), []);
  const { normal, position, quaternion, door, flowers } = useMemo(() => {
    const normal = planNormal(EMBER_HIVE);
    const position = at(normal, groundElevationAt(normal)).sub(middle);
    const quaternion = frameQuat(normal, EMBER_ISLE_NORTH);
    const undo = quaternion.clone().invert();
    const flowers = EMBER_BEE_FLOWERS.map((f): V3 => {
      const n = planNormal(f);
      return at(n, groundElevationAt(n) + 0.42).sub(middle).sub(position).applyQuaternion(undo).toArray() as V3;
    });
    return { normal, position, quaternion, flowers, door: [0, ...HIVE_DOOR] as V3 };
  }, [middle]);
  useFrame(({ camera }) => {
    const g = group.current;
    if (!g) return;
    g.visible = eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(g.getWorldPosition(here)) < BEE_VIEW_M;
    if (!g.visible) return;
    const now = getEarthPoseTime();
    const hourAt = (s: number) => solarHourAt(normal, s);
    bees.begin();
    for (let i = 0; i < people; i++) {
      const p = beePoseAt(i, people, now, door, flowers, hourAt);
      if (p.phase === 'home') continue;
      const ahead = beePoseAt(i, people, now + 0.08, door, flowers, hourAt).pos;
      const [dx, dy, dz] = [ahead[0] - p.pos[0], ahead[1] - p.pos[1], ahead[2] - p.pos[2]];
      const flat = Math.hypot(dx, dz);
      turn.set(flat > 1e-4 ? -Math.atan2(dy, flat) * 0.6 : 0, flat > 1e-4 ? Math.atan2(dx, dz) : 0, 0);
      bees.put(p.pos, turn, p.phase === 'rest' ? 0.15 : Math.sin(now * 90 + i) * 0.7, p.phase === 'back' || p.phase === 'rest');
    }
    bees.end();
  });
  return <group ref={group} position={position} quaternion={quaternion}>{bees.objects.map((m) => <primitive key={m.uuid} object={m} />)}</group>;
}
