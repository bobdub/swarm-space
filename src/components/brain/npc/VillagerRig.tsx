/**
 * VillagerRig — a villager's detailed body, hung on its core block.
 *
 * Base: one still mesh, turned the way it last walked. No work per frame.
 * Game: the same mesh bent at its joints every frame from real state
 * (`lib/brain/npc/rig`): speed over the ground, what it is doing, what it
 * holds and who stands near.
 *
 * Read-only: it moves no block and writes no store. A villager's steps come
 * from the registry, never through React: `npc` here is as it was when last
 * rendered, which is only when what it holds or looks like changes.
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { blockOffsetInFrame } from '@/lib/brain/blockFrame';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { getNpc, listNpcs, subscribeNpc } from '@/lib/brain/npc/npcRegistry';
import { hash01 } from '@/lib/brain/npc/npcIdentity';
import { toolKindOf } from '@/lib/brain/npc/npcTools';
import { NpcUnicycle, wheelFor, type NpcWheel } from './NpcUnicycle';
import { npcWalkSpeed } from '@/lib/brain/npc/npcTickScheduler';
import type { Npc } from '@/lib/brain/npc/npcTypes';
import { planKey, villagerPlan, type BodyPlan } from '@/lib/brain/npc/rig/bodyPlan';
import { solveGait } from '@/lib/brain/npc/rig/gait';
import type { ActInput } from '@/lib/brain/npc/rig/acts';
import { HIPS, TRUNK, blankPose, limbJoint, poseBody } from '@/lib/brain/npc/rig/pose';
import { ease, headingOf, sharedStride, startMotion, stepMotion } from '@/lib/brain/npc/rig/motion';
import { hangsUpright, villagerAct } from '@/lib/brain/npc/rig/villagerAct';
import { HeldGlass, HeldToolMesh } from './HeldProps';
import { gripAt, restJoints, villagerGeometry } from './villagerGeometry';

/** Height of a villager's body block over its feet (`npcBody.ts`). */
export const CORE_UP = 0.46;

/** Past this from the camera a body is bent every third frame, and past the next not at all (m). */
const NEAR_M = 35;
const FAR_M = 90;
/** Villagers nearer than this look at one another (m). */
const HEED_M = 3.5;
/** How often it takes in what it is doing and who is near (s). */
const NOTICE_S = 0.25;
/** How long one act takes to become the next (s). */
const ACT_BLEND_S = 0.45;
const DAY_S = 86400;

// Two materials, because a skinned and a plain mesh are different shaders. Both sides, for the inside of a skirt.
const material = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02, side: THREE.DoubleSide });
const stillMaterial = material();
const bentMaterial = material();

/** Turns a tool drawn upright so its shaft lies across the palm, its blade away from the arm. */
const ACROSS = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0),
));
const X = new THREE.Vector3(1, 0, 0);

interface Props {
  npc: Npc;
  animated: boolean;
  inHand: string | null;
  drinkId: string | null;
  /** It has a unicycle and can use it here. */
  rides: boolean;
}

export function VillagerRig({ npc, animated, inHand, drinkId, rides }: Props) {
  const key = planKey(npc);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key holds everything the plan depends on
  const plan = useMemo(() => villagerPlan(npc), [key]);
  const geometry = useMemo(() => villagerGeometry(plan), [plan]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const held = drinkId ? <HeldGlass drinkId={drinkId} /> : inHand ? <HeldToolMesh prefabId={inHand} /> : null;
  const upright = drinkId !== null || (inHand !== null && hangsUpright(inHand));
  const Body = animated ? MovingBody : StillBody;
  return <Body npc={npc} plan={plan} geometry={geometry} upright={upright} tool={inHand} drink={drinkId !== null} rides={rides}>{held}</Body>;
}

interface BodyProps {
  npc: Npc;
  plan: BodyPlan;
  geometry: THREE.BufferGeometry;
  /** What it holds hangs or stands upright, rather than turning with the hand. */
  upright: boolean;
  tool: string | null;
  drink: boolean;
  rides: boolean;
  children: React.ReactNode;
}

function StillBody({ npc, plan, geometry, upright, rides, children }: BodyProps) {
  const group = useRef<THREE.Group>(null);
  const wheel = useRef<NpcWheel>(null);
  const { size, ride } = useMemo(() => wheelFor(plan), [plan]);
  const last = useRef({ tx: npc.tx, tz: npc.tz });
  const { id } = npc;
  useLayoutEffect(() => {
    const stand = ({ tx, tz }: { tx: number; tz: number }) => {
      const dx = tx - last.current.tx;
      const dz = tz - last.current.tz;
      last.current = { tx, tz };
      const g = group.current;
      if (!g) return;
      const metres = Math.hypot(dx, dz);
      const moving = metres > 0.02;
      if (moving) g.rotation.set(0, headingOf(dx, dz), 0);
      g.position.y = (rides && moving ? ride.hipY - plan.hipY : 0) - CORE_UP;
      wheel.current?.set(moving, g.rotation.y, metres);
    };
    stand(getNpc(id) ?? last.current);
    return subscribeNpc(id, stand);
  }, [id, rides, ride, plan]);
  const grip = useMemo(() => {
    const i = plan.limbs.findIndex((l) => l.kind === 'arm' && l.side === -1);
    return gripAt(plan).add(new THREE.Vector3(...restJoints(plan)[limbJoint(i) + 2].at));
  }, [plan]);
  return (
    <>
      <group ref={group} position={[0, -CORE_UP, 0]} rotation={[0, hash01(npc.id) * Math.PI * 2, 0]}>
        <mesh geometry={geometry} material={stillMaterial} castShadow />
        <group position={grip} quaternion={upright ? undefined : ACROSS}>{children}</group>
      </group>
      {rides && <group position={[0, -CORE_UP, 0]}><NpcUnicycle ref={wheel} size={size} /></group>}
    </>
  );
}

/** The mesh and its joints. The joints stay out of the scene and are kept in the body's own frame, where numbers are small. */
export function makeSkinned(plan: BodyPlan, geometry: THREE.BufferGeometry) {
  const rest = restJoints(plan);
  const bones = rest.map(() => new THREE.Bone());
  rest.forEach(({ at, parent }, i) => {
    const from = parent < 0 ? [0, 0, 0] : rest[parent].at;
    bones[i].position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]);
    if (parent >= 0) bones[parent].add(bones[i]);
  });
  bones[HIPS].updateMatrixWorld(true);
  const mesh = new THREE.SkinnedMesh(geometry, bentMaterial);
  mesh.bindMode = THREE.DetachedBindMode;
  mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  mesh.castShadow = true;
  // Wide enough for every pose, so it need not be worked out again.
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, plan.hipY, 0), plan.hipY * 2.4);
  return { mesh, bones };
}

const camera = new THREE.Vector3();
const place = new THREE.Vector3();
const scale = new THREE.Vector3();

function MovingBody({ npc: rendered, plan, geometry, upright, tool, drink, rides, children }: BodyProps) {
  const group = useRef<THREE.Group>(null);
  const wheelAt = useRef<THREE.Group>(null);
  const wheel = useRef<NpcWheel>(null);
  const { size, ride } = useMemo(() => wheelFor(plan), [plan]);
  const prop = useRef<THREE.Group>(null);
  const engine = useMemo(() => getBuilderBlockEngine(), []);
  const { mesh, bones } = useMemo(() => makeSkinned(plan, geometry), [plan, geometry]);
  useEffect(() => () => mesh.skeleton.dispose(), [mesh]);
  const pose = useMemo(() => blankPose(plan), [plan]);
  const hand = useMemo(() => {
    const i = plan.limbs.findIndex((l) => l.kind === 'arm' && l.side === -1);
    return { bone: bones[limbJoint(i) + 2], grip: gripAt(plan) };
  }, [plan, bones]);

  const speed = npcWalkSpeed(rendered);
  const walk = useMemo(() => ({ speed, stride: solveGait(plan, speed).stride }), [plan, speed]);

  const self = useRef<ReturnType<typeof firstState> | null>(null);
  self.current ??= firstState(rendered);

  useFrame((state, delta) => {
    const s = self.current;
    const g = group.current;
    if (!s || !g) return;
    const npc = getNpc(rendered.id) ?? rendered;
    const dt = Math.min(0.1, delta);
    const now = state.clock.elapsedTime;
    const seconds = getEarthPoseTime();
    const clock = seconds % DAY_S + s.offset;

    if (now - s.noticed > NOTICE_S) {
      s.noticed = now;
      const next = villagerAct(npc, tool ? toolKindOf(tool) : null);
      s.face = next.face;
      if (next.act !== s.now.act || next.seat !== s.now.seat) {
        s.before = { ...s.now };
        s.mix = 0;
      }
      s.now.act = next.act;
      s.now.seat = next.seat;
      s.near = nearestOther(npc);
    }
    s.now.holds = tool !== null || drink;
    s.now.drink = drink;
    s.now.seconds = clock;
    if (s.before) s.before.seconds = clock;
    s.mix = Math.min(1, s.mix + dt / ACT_BLEND_S);

    const m = s.motion;
    const was = { tx: m.tx, tz: m.tz };
    stepMotion(m, npc, now, Math.min(0.5, delta), s.face, (speed) => solveGait(plan, speed).stride, sharedStride(walk.speed, walk.stride, seconds));
    g.rotation.y = m.heading;
    // The block is already on the newest spot: stand back from it by what is left to walk.
    const block = engine.getBlock(`npc:core:${npc.id}:core`);
    if (block && (m.tx !== npc.tx || m.tz !== npc.tz || m.up !== (npc.up ?? 0))) {
      const [x, y, z] = blockOffsetInFrame(block, {
        ...block,
        rightOffset: block.rightOffset + m.tx - npc.tx,
        forwardOffset: block.forwardOffset + m.tz - npc.tz,
        upOffset: block.upOffset + m.up - (npc.up ?? 0),
      });
      g.position.set(x, y - CORE_UP, z);
    } else {
      g.position.set(0, -CORE_UP, 0);
    }
    const riding = rides && m.move > 0.3;
    s.riding += ((riding ? 1 : 0) - s.riding) * ease(8, dt);
    if (s.riding < 0.001) s.riding = 0;
    wheelAt.current?.position.copy(g.position);
    wheel.current?.set(riding, m.heading, Math.min(1, Math.hypot(m.tx - was.tx, m.tz - was.tz)));

    const away = camera.setFromMatrixPosition(state.camera.matrixWorld).distanceTo(place.setFromMatrixPosition(g.matrixWorld));
    s.frame += 1;
    if (s.frame > 1 && (away > FAR_M || (away > NEAR_M && s.frame % 3 !== 0))) return;

    let yaw = 0;
    let pitch = 0;
    if (s.near) {
      const dx = s.near.tx - m.tx;
      const dz = s.near.tz - m.tz;
      const turn = headingOf(dx, dz) - m.heading;
      yaw = Math.atan2(Math.sin(turn), Math.cos(turn));
      // Nobody looks at what is behind them.
      if (Math.abs(yaw) > 1.7) yaw = 0;
      else pitch = Math.atan2(plan.headY - s.near.eyes, Math.max(0.5, Math.hypot(dx, dz)));
    }
    s.yaw += (yaw - s.yaw) * ease(4, dt);
    s.pitch += (pitch - s.pitch) * ease(4, dt);

    poseBody(pose, plan, {
      speed: m.speed, phase: m.phase, move: m.move, now: s.now, before: s.before, mix: s.mix,
      seconds: clock, lookYaw: s.yaw, lookPitch: s.pitch,
      ride: { ...ride, on: s.riding, angle: wheel.current?.angle ?? 0 },
    });
    bones[HIPS].position.copy(pose.hips);
    pose.turns.forEach((turn, i) => bones[i].quaternion.copy(turn));
    bones[TRUNK].scale.set(1 + 0.01 * pose.breath, 1, 1 + 0.022 * pose.breath);
    bones[HIPS].updateMatrixWorld(true);

    const p = prop.current;
    if (!p) return;
    hand.bone.matrixWorld.decompose(p.position, p.quaternion, scale);
    p.position.copy(hand.grip).applyMatrix4(hand.bone.matrixWorld);
    if (upright) p.quaternion.setFromAxisAngle(X, pose.tilt);
    else p.quaternion.multiply(ACROSS);
  });

  return (
    <>
      <group ref={group} position={[0, -CORE_UP, 0]}>
        <primitive object={mesh} />
        <group ref={prop}>{children}</group>
      </group>
      {rides && <group ref={wheelAt} position={[0, -CORE_UP, 0]}><NpcUnicycle ref={wheel} size={size} /></group>}
    </>
  );
}

function firstState(npc: Npc) {
  const now: ActInput = { act: 'stand', seconds: 0, holds: false, drink: false, seat: 0 };
  return {
    motion: startMotion(npc, hash01(npc.id) * Math.PI * 2),
    /** Its own place on the shared clock, so the village does not breathe and blink as one. */
    offset: hash01(`${npc.name}:pose`) * 1000,
    noticed: -Infinity,
    frame: 0,
    face: null as { tx: number; tz: number } | null,
    near: null as { tx: number; tz: number; eyes: number } | null,
    now,
    before: null as ActInput | null,
    mix: 1,
    yaw: 0,
    pitch: 0,
    /** 0 on foot, 1 on its unicycle. */
    riding: 0,
  };
}

/** The nearest other villager on the same floor, and how high its eyes are over this one's feet. */
function nearestOther(npc: Npc): { tx: number; tz: number; eyes: number } | null {
  let best: Npc | null = null;
  let bestD = HEED_M;
  for (const other of listNpcs()) {
    if (other.id === npc.id || other.face !== npc.face || Math.abs((other.up ?? 0) - (npc.up ?? 0)) > 1.5) continue;
    const d = Math.hypot(other.tx - npc.tx, other.tz - npc.tz);
    if (d < bestD) { bestD = d; best = other; }
  }
  return best && { tx: best.tx, tz: best.tz, eyes: villagerPlan(best).headY + (best.up ?? 0) - (npc.up ?? 0) };
}
