/**
 * HeldToolMesh — renders the tool the local player is holding as a real
 * 3-D object in their hand, and animates it on every swing.
 *
 * Position is derived from the player's physics body + intent basis, so
 * the tool tracks the avatar exactly the way `toolActions` computes its
 * swing point. Swing animation is driven by the same `swingFxBus` event
 * the FX layer listens to — one signal, two consumers.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getHeldTool, subscribeHeldTool, type HeldTool } from '@/lib/world/heldToolStore';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { facingForward } from '@/lib/brain/facing';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { EARTH_RADIUS, EYE_LIFT, earthLocalToWorld, getEarthPose, getEarthPoseTime } from '@/lib/brain/earth';
import { getFishing } from '@/lib/brain/sea/fishing';
import { handFloat, isFishingRod } from '@/lib/brain/sea/handRod';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { waterLevelAt } from '@/lib/brain/waterLevel';
import { BUCKET_GRIP_Y, BucketModel, isBucket } from '@/components/world/BucketModel';
import { FishingRodModel, ROD_TIP_M } from '@/components/world/FishingRodModel';
import { TOOL_HEIGHT, ToolModel } from '@/components/world/ToolModel';
import { SEAT_M, UnicycleModel } from '@/components/world/UnicycleModel';
import { isUnicycle } from '@/lib/brain/unicycle';
import { isRiding } from '@/lib/brain/riding';
import { toolLook, type ToolShape } from '@/components/world/toolLook';
import { subscribeSwingFx } from '@/lib/world/swingFxBus';

interface Props {
  selfId?: string;
}

/** Under a metre from the eye, a full-size bucket would hide the ground. */
const BUCKET_CLOSE_SCALE = 0.5;

/** Carried by its seat, afloat or off the Earth; full size it would fill the view. */
const UNICYCLE_IN_HAND = 0.6;

/** Seen from behind the avatar, a tool is drawn nearer its real size. */
const TOOL_FAR_SCALE = 1.6;

/** How far a tool's top stands above the hand (m), whatever its length: high enough to be in view looking level. */
const TOP_ABOVE_HAND = 0.2;

/**
 * Length in the hand (m), where a full-size shovel would fill the view and a
 * knife be lost in it, and the turn that shows its outline: a cutting edge
 * points ahead and inwards, a flat blade faces the player, and a pennant flies inwards, clear of the buttons.
 */
const IN_HAND: Record<ToolShape, { length: number; yaw: number }> = {
  knife: { length: 0.3, yaw: 2.5 },
  axe: { length: 0.5, yaw: 2.4 },
  shovel: { length: 0.66, yaw: 0.35 },
  pick: { length: 0.54, yaw: 0.6 },
  sickle: { length: 0.42, yaw: 2.6 },
  marker: { length: 0.62, yaw: 2.85 },
  salt: { length: 0.11, yaw: 0.4 },
};

export function HeldToolMesh({ selfId }: Props) {
  const [held, setHeld] = useState<HeldTool | null>(() => getHeldTool());
  useEffect(() => subscribeHeldTool(setHeld), []);

  const groupRef = useRef<THREE.Group>(null);
  const pivotRef = useRef<THREE.Group>(null);
  const swingStart = useRef(0);
  const tipRef = useRef<THREE.Group>(null);

  useEffect(() => subscribeSwingFx((fx) => {
    if (fx.variant === 'swing') swingStart.current = fx.startedAt;
  }), []);

  const prefab = held ? getPrefab(held.prefabId) : null;

  useFrame(({ camera }) => {
    const g = groupRef.current;
    if (!g) return;
    const physics = getBrainPhysics();
    const body = selfId ? physics.getBody(selfId) : undefined;
    // Read the SAME interpolated position the camera rig is built from —
    // sampling the raw tick stamp made the tool swim sideways in view.
    const bp = (selfId ? physics.getBodyRenderPos(selfId) : undefined) ?? body?.pos;

    const intent = selfId ? physics.getIntent(selfId) : undefined;
    const basis = intent?.basis;

    let fwd: [number, number, number];
    let up: [number, number, number];
    let anchor: [number, number, number];

    const facing = facingForward(intent);
    if (bp && facing && basis?.up) {
      fwd = facing;
      up = [basis.up[0], basis.up[1], basis.up[2]];
      anchor = [bp[0] + up[0] * EYE_LIFT, bp[1] + up[1] * EYE_LIFT, bp[2] + up[2] * EYE_LIFT];
    } else {
      // Fallback: hang the tool off the camera so it is never invisible
      // just because the physics intent basis has not been primed yet.
      const cf = new THREE.Vector3();
      camera.getWorldDirection(cf);
      const cu = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
      fwd = [cf.x, cf.y, cf.z];
      up = [cu.x, cu.y, cu.z];
      anchor = [camera.position.x, camera.position.y, camera.position.z];
    }

    // Ridden, it is under the player (`RemoteAvatarBody`), not in their hand.
    g.visible = !(isUnicycle(held?.prefabId) && isRiding());
    // right = forward × up
    const rx = fwd[1] * up[2] - fwd[2] * up[1];
    const ry = fwd[2] * up[0] - fwd[0] * up[2];
    const rz = fwd[0] * up[1] - fwd[1] * up[0];
    const rLen = Math.hypot(rx, ry, rz) || 1;

    // Anchor on the EYE (bodyPos + up × EYE_LIFT), not the body centre —
    // anchoring on the chest put the tool ~61° below a 60° fov frustum,
    // i.e. permanently off-screen.
    const bob = Math.sin(performance.now() / 900) * 0.03;
    const OUT = 0.78;   // forward from the eye
    // To the right hand (portrait fov is narrow). Seen over the shoulder, a
    // tool goes wider still, or the avatar's own head hides it (a rod
    // reaches past it); close up a bucket
    // is broader than a handle, so it sits further in.
    const overShoulder = Math.hypot(camera.position.x - anchor[0], camera.position.y - anchor[1], camera.position.z - anchor[2]) > 1;
    const bucket = isBucket(held?.prefabId);
    const rod = isFishingRod(held?.prefabId);
    const SIDE = overShoulder && !rod ? 0.42 : bucket ? 0.11 : 0.16;
    const DROP = 0.30 - bob;  // below eye line
    g.position.set(
      anchor[0] + fwd[0] * OUT + (rx / rLen) * SIDE - up[0] * DROP,
      anchor[1] + fwd[1] * OUT + (ry / rLen) * SIDE - up[1] * DROP,
      anchor[2] + fwd[2] * OUT + (rz / rLen) * SIDE - up[2] * DROP,
    );


    const m = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(rx / rLen, ry / rLen, rz / rLen),
      new THREE.Vector3(up[0], up[1], up[2]),
      new THREE.Vector3(fwd[0], fwd[1], fwd[2]).multiplyScalar(-1),
    );
    g.quaternion.setFromRotationMatrix(m);


    // Swing animation — quick forward chop, eased return.
    const p = pivotRef.current;
    if (p) {
      const dt = (performance.now() - swingStart.current) / 380;
      const swing = dt >= 0 && dt <= 1 ? Math.sin(dt * Math.PI) : 0;
      if (bucket) {
        p.scale.setScalar(overShoulder ? 1 : BUCKET_CLOSE_SCALE);
        // Scoop: dip the mouth forward and bring it back up.
        p.rotation.x = 0.3 - swing * 1.5;
        p.position.set(0, -swing * 0.06, -swing * 0.18);
      } else {
        p.scale.setScalar(overShoulder && !rod ? TOOL_FAR_SCALE : 1);
        p.rotation.x = -0.35 - swing * 1.5;
        p.rotation.z = swing * 0.25;
      }
    }
  });

  if (!held || !prefab) return null;
  if (isFishingRod(held.prefabId)) {
    return (
      <>
        <group ref={groupRef}><group ref={pivotRef}><RodInHand tipRef={tipRef} prefabId={held.prefabId} /></group></group>
        <RodLine tipRef={tipRef} />
      </>
    );
  }
  if (isBucket(held.prefabId)) {
    return (
      <group ref={groupRef}>
        <group ref={pivotRef}>
          <group position={[0, -BUCKET_GRIP_Y * 0.5, 0]} rotation={[0, 0.35, 0]}>
            <BucketModel raised glow={0.12} />
          </group>
        </group>
      </group>
    );
  }
  if (isUnicycle(held.prefabId)) {
    return (
      <group ref={groupRef}>
        <group ref={pivotRef}>
          <group position={[0, -SEAT_M * UNICYCLE_IN_HAND, 0]} rotation={[0, 0.5, 0]} scale={UNICYCLE_IN_HAND}><UnicycleModel /></group>
        </group>
      </group>
    );
  }
  const look = toolLook(held.prefabId);
  if (!look) return null;
  const { length, yaw } = IN_HAND[look.shape];

  return (
    <group ref={groupRef}>
      <group ref={pivotRef}>
        <group position={[0, TOP_ABOVE_HAND - length, 0]} rotation={[0, yaw, 0]} scale={length / TOOL_HEIGHT[look.shape]}>
          <ToolModel prefabId={held.prefabId} glow={0.12} />
        </group>
      </group>
    </group>
  );
}

/** The rod: a long tapering pole held out over the water. */
function RodInHand({ tipRef, prefabId }: { tipRef: React.RefObject<THREE.Group>; prefabId: string }) {
  return (
    // The pivot tips tools forward for a chop; a rod points up and ahead.
    <group rotation={[-0.55, 0, 0]}>
      <FishingRodModel prefabId={prefabId} />
      <group ref={tipRef} position={[0, ROD_TIP_M, 0]} />
    </group>
  );
}

const LINE_POINTS = 12;

/** The line from the rod's tip to its float, and the float itself. */
function RodLine({ tipRef }: { tipRef: React.RefObject<THREE.Group> }) {
  const floatRef = useRef<THREE.Group>(null);
  const line = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LINE_POINTS * 3), 3));
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#f1f5f9', transparent: true, opacity: 0.8 }));
    l.frustumCulled = false;
    l.visible = false;
    return l;
  }, []);
  useEffect(() => () => { line.geometry.dispose(); (line.material as THREE.Material).dispose(); }, [line]);
  const tip = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const spot = handFloat();
    const f = floatRef.current;
    line.visible = !!spot;
    if (f) f.visible = !!spot;
    if (!spot || !f || !tipRef.current) return;
    const t = getEarthPoseTime();
    const { phase } = getFishing();
    // On the bite the float is pulled under; while it fights it darts about.
    const dip = phase === 'bite' ? -0.12 : phase === 'fight' ? -0.05 + Math.sin(t * 9) * 0.05 : Math.sin(t * 2) * 0.02;
    const r = EARTH_RADIUS + (spot.ashore ? groundElevationAt(spot.n) + 0.3 : waterLevelAt(spot.n) + dip);
    const w = earthLocalToWorld([spot.n[0] * r, spot.n[1] * r, spot.n[2] * r], getEarthPose());
    f.position.set(w[0], w[1], w[2]);
    const c = getEarthPose().center;
    const up = new THREE.Vector3(w[0] - c[0], w[1] - c[1], w[2] - c[2]).normalize();
    f.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    tipRef.current.getWorldPosition(tip);
    // Taut in a fight, slack while it waits. Points sit relative to the float.
    line.position.copy(f.position);
    const sag = phase === 'fight' ? 0.05 : 0.5;
    const pos = line.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < LINE_POINTS; i++) {
      const k = i / (LINE_POINTS - 1);
      const s = sag * 4 * k * (1 - k);
      pos.setXYZ(i,
        (tip.x - w[0]) * k - up.x * s,
        (tip.y - w[1]) * k - up.y * s,
        (tip.z - w[2]) * k - up.z * s);
    }
    pos.needsUpdate = true;
  });
  return (
    <>
      <primitive object={line} />
      <group ref={floatRef} visible={false}>
        <mesh position={[0, 0.05, 0]}><sphereGeometry args={[0.07, 14, 10]} /><meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={0.35} /></mesh>
        <mesh position={[0, -0.02, 0]}><sphereGeometry args={[0.068, 14, 10]} /><meshStandardMaterial color="#f8fafc" /></mesh>
      </group>
    </>
  );
}

export default HeldToolMesh;
