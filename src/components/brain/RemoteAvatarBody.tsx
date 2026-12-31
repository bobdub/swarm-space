import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { createTierGate } from '@/lib/brain/renderGovernor';

/** Beyond this distance (m) a remote avatar runs on the ambiance tier. */
const DISTANT_AVATAR_M = 40;
/** Delay before a new avatar's nameplate mounts. */

import * as THREE from 'three';
import { getAvatarById } from '@/lib/virtualHub/avatars';
import {
  getEarthPose,
  HUMAN_HEIGHT,
  worldDisplacementToEarthLocal,
  earthLocalToWorld,
} from '@/lib/brain/earth';
import { EARTH_FRAME, dirFromFrame, dirToFrame, fromFrame, toFrame, worldToEarthLocal, type Footing } from '@/lib/brain/footing';
import { carvedPits } from '@/lib/world/carvedCellsStore';
import { avatarLocalTarget, avatarTrackingAlpha } from '@/lib/brain/avatarTracking';
import { BRAIN_PHYSICS_VERSION } from '@/lib/brain/brainPersistence';
import { Html } from '@react-three/drei';
import { Text } from './SafeText';
import { subscribeSwingFx } from '@/lib/world/swingFxBus';
import { registerReflectable } from '@/lib/brain/mirrorReflectables';
import { RIDER_LIFT_M, UnicycleModel, WHEEL_R } from '@/components/world/UnicycleModel';

interface Props {
  position: [number, number, number];
  /** Read self physics in the render frame, without React position updates. */
  samplePose?: () => { position: [number, number, number]; pinned: boolean; movementDirection?: [number, number, number]; lying?: boolean; lean?: RideLean } | undefined;
  /** What holds or carries them when it is not the Earth: they are followed in its frame. */
  footing?: Footing | null | React.RefObject<Footing | null>;
  trust: number;
  label?: string;
  avatarId?: string;
  /** Brain physics version reported by the remote peer. Undefined = pre-versioning (v0). */
  peerPv?: number;
  /**
   * Seat-locked: `position` is the authoritative stool transform resolved
   * from the shared table state, not a broadcast body. Rendered verbatim
   * and snapped, so a seated peer can never flash an intermediate
   * standing pose while presence catches up.
   */
  pinned?: boolean;
  /** Local players face their deliberate movement input, never residual drift. */
  intentDriven?: boolean;
  /** Active world-space travel direction. Omitted while input is idle. */
  movementDirection?: [number, number, number];
  /** Asleep on their back in a bunk of The Raven, feet towards `movementDirection`. */
  lying?: boolean;
  /** On their unicycle. The local player's comes with `samplePose` as `lean`. */
  riding?: boolean;
  /** Only the unicycle, for the rider's own eyes in first person. */
  rideOnly?: boolean;
}

/** How the local rider leans, ahead and into the turn (radians). */
export interface RideLean { pitch: number; roll: number }

const footingNow = (f: Props['footing']): Footing | null => (f && 'current' in f ? (f as React.RefObject<Footing | null>).current : (f as Footing | null | undefined) ?? null);

/** The farthest a rider is drawn leaning (radians): the full balance looks like a fall. */
const MAX_PITCH = 0.3;
const MAX_ROLL = 0.55;

/** Top of a bunk's mattress over the deck, and half a body's thickness (m). */
const BED_M = 0.62 + 0.2;

/**
 * Renders a remote peer's chosen avatar (dragon/rabbit/etc.) standing
 * upright on Earth's curved surface. Orientation is derived from the live
 * Earth pose so the avatar's "up" matches the surface normal at its
 * position rather than the world Y axis.
 */
export function RemoteAvatarBody({
  position,
  samplePose,
  footing,
  trust,
  label,
  avatarId,
  peerPv,
  pinned,
  intentDriven = false,
  movementDirection,
  lying,
  riding = false,
  rideOnly = false,
}: Props) {
  const def = useMemo(() => getAvatarById(avatarId), [avatarId]);
  const color = useMemo(() => `hsl(${Math.floor((trust * 200) % 360)}, 70%, 60%)`, [trust]);
  // Version gate: a peer running an older physics protocol may report an
  // altitude our integrator no longer trusts (e.g. they fall through the
  // updated mantle clamp). Pin them to the structural shell so they
  // *visually* stand on the planet skin instead of beneath it.
  const isStale = pinned ? false : (typeof peerPv === 'number' ? peerPv < BRAIN_PHYSICS_VERSION : true);


  // Smoothed position + orientation. Presence updates land at ~1 Hz which
  // looks like teleport hops if applied directly; we lerp toward the latest
  // sample every frame so motion reads continuous.
  const groupRef = useRef<THREE.Group>(null);
  // Let the bar's mirrors show this avatar where it is drawn.
  useEffect(() => {
    const object = groupRef.current;
    if (!object || rideOnly) return;
    return registerReflectable({ object, color: new THREE.Color(color), self: intentDriven });
  }, [color, intentDriven, rideOnly]);
  const seeded = useRef(false);
  // Both translation AND rotation are removed from cached targets.
  const targetRel = useRef(new THREE.Vector3());
  /** Whose frame the target and the smoothed track are in. */
  const targetOn = useRef<Footing | null>(null);
  const smoothOn = useRef<Footing | null>(null);
  const smoothRel = useRef(new THREE.Vector3());
  useMemo(() => {
    if (samplePose) return;
    const pose = getEarthPose();
    const f = footingNow(footing);
    targetRel.current.set(...(f ? toFrame(f.drawn(pose), worldToEarthLocal(position, pose)) : avatarLocalTarget(position, pose, !!pinned, isStale, carvedPits)));
    targetOn.current = f;
  }, [position, isStale, pinned, samplePose, footing]);

  // Facing: derived from the smoothed Earth-relative track, so it works
  // identically for the local player and for peers whose positions arrive
  // as presence updates. Flattened onto the local ground plane and held
  // while idle so a standing avatar doesn't spin.
  const headingRef = useRef(new THREE.Vector3());
  const prevTargetLocal = useRef<THREE.Vector3 | null>(null);
  const targetLocal = useRef(new THREE.Vector3());
  const facingQuat = useRef(new THREE.Quaternion());
  const localRotation = useRef(new THREE.Quaternion());
  const rotationSeeded = useRef(false);
  const _localUp = useRef(new THREE.Vector3());
  const _fwd = useRef(new THREE.Vector3());
  const _right = useRef(new THREE.Vector3());
  const _m = useRef(new THREE.Matrix4());

  // Swing animation: a chop/dig is felt in the body, not just in the arc
  // FX. Only the local player's own swings are published on the bus, so
  // this is gated to the intent-driven (self) avatar.
  const bodyRef = useRef<THREE.Group>(null);
  const swingAt = useRef(0);
  // The unicycle: rider and wheel lean together about where the tyre touches.
  const leanRef = useRef<THREE.Group>(null);
  const rideRef = useRef<THREE.Group>(null);
  const wheelRef = useRef<THREE.Group>(null);
  const rolledFrom = useRef<THREE.Vector3 | null>(null);
  const SWING_MS = 520;
  useEffect(() => {
    if (!intentDriven) return;
    return subscribeSwingFx((fx) => {
      if (fx.variant !== 'swing') return;
      swingAt.current = performance.now();
    });
  }, [intentDriven]);

  // Remote avatars are paced by the render governor; the accumulated delta
  // feeds avatarTrackingAlpha, so smoothing catches up after skipped frames.
  // The intent-driven (self) avatar bypasses both gates (critical tier).
  const farGate = useMemo(() => createTierGate('ambiance'), []);
  const nearGate = useMemo(() => createTierGate('proximity'), []);
  useFrame((state, frameDelta) => {
    const placed = groupRef.current;
    const far = !!placed && placed.visible && placed.position.distanceToSquared(state.camera.position) > DISTANT_AVATAR_M * DISTANT_AVATAR_M;
    const farDue = farGate(frameDelta);
    const nearDue = nearGate(frameDelta);
    // The player's own avatar is critical-tier: it drives what the camera
    // follows, so it runs every frame and is never paced by the governor.
    const gated = intentDriven ? frameDelta : far ? farDue : nearDue;
    if (gated === null) return;
    const delta = gated;
    const body = bodyRef.current;
    if (body) {
      const t = (performance.now() - swingAt.current) / SWING_MS;
      if (swingAt.current > 0 && t >= 0 && t <= 1) {
        const wind = Math.sin(Math.PI * Math.min(1, t * 1.35));
        const drive = Math.sin(Math.PI * t);
        body.rotation.x = -0.22 * wind + 0.62 * drive * drive;
        body.rotation.z = 0.16 * drive;
        body.position.y = -0.12 * drive;
      } else {
        body.rotation.x = 0;
        body.rotation.z = 0;
        body.position.y = 0;
      }
    }
    const g = groupRef.current;
    if (!g) return;
    const pose = getEarthPose();
    const live = samplePose?.();
    if (samplePose && !live) { g.visible = false; return; }
    g.visible = true;
    if (body && (live?.lying ?? lying)) {
      body.rotation.set(-Math.PI / 2, 0, 0);
      body.position.y = BED_M;
    }
    const lean = live?.lean;
    const onWheel = samplePose ? !!lean : riding && !pinned && !lying;
    if (rideRef.current) rideRef.current.visible = onWheel;
    if (body && onWheel) body.position.y += RIDER_LIFT_M;
    if (leanRef.current) {
      // Never quite still: on one wheel the rider is always catching their balance.
      const sway = onWheel ? Math.sin(performance.now() / 420) * 0.025 : 0;
      const held = (a: number, most: number) => Math.max(-most, Math.min(most, a));
      leanRef.current.rotation.set(held(lean?.pitch ?? 0, MAX_PITCH) + sway, 0, -held(lean?.roll ?? 0, MAX_ROLL) + sway * 0.6);
    }
    const seatLocked = live?.pinned ?? !!pinned;
    if (live) {
      // Self already has physics grounding and interpolation; never re-solve it here.
      const local = worldDisplacementToEarthLocal([
        live.position[0] - pose.center[0], live.position[1] - pose.center[1], live.position[2] - pose.center[2],
      ], pose);
      const f = footingNow(footing);
      targetOn.current = f;
      targetRel.current.set(...(f ? toFrame(f.drawn(pose), local) : local));
    }
    const on = targetOn.current;
    if (on !== smoothOn.current) {
      // Stepped onto other ground: carry on from the same place, facing the same way.
      const from = smoothOn.current?.drawn(pose) ?? EARTH_FRAME;
      const to = on?.drawn(pose) ?? EARTH_FRAME;
      const h = headingRef.current;
      if (h.lengthSq() > 0.5) h.set(...dirToFrame(to, dirFromFrame(from, [h.x, h.y, h.z])));
      smoothOn.current = on;
      seeded.current = false;
      rotationSeeded.current = false;
      prevTargetLocal.current = null;
    }
    const frame = on?.drawn(pose) ?? null;
    const alpha = avatarTrackingAlpha(delta, intentDriven || seatLocked);
    if (!seeded.current) {
      smoothRel.current.copy(targetRel.current);
      seeded.current = true;
    } else smoothRel.current.lerp(targetRel.current, alpha);

    targetLocal.current.copy(targetRel.current);
    const localUp = _localUp.current.copy(smoothRel.current);
    if (on) localUp.set(...on.up([localUp.x, localUp.y, localUp.z]));
    else localUp.normalize();
    const direction = live?.movementDirection ?? (samplePose ? undefined : movementDirection);
    if (direction) {
      const earthward = worldDisplacementToEarthLocal(direction, pose);
      const localDirection = frame ? dirToFrame(frame, earthward) : earthward;
      const d = _fwd.current.set(...localDirection);
      d.addScaledVector(localUp, -d.dot(localUp));
      if (d.lengthSq() > 1e-8) headingRef.current.copy(d).normalize();
    } else if (!intentDriven && !seatLocked && prevTargetLocal.current) {
      const d = _fwd.current.copy(targetLocal.current).sub(prevTargetLocal.current);
      d.addScaledVector(localUp, -d.dot(localUp));
      if (d.lengthSq() > 4e-4) headingRef.current.copy(d).normalize();
    }
    (prevTargetLocal.current ??= new THREE.Vector3()).copy(targetLocal.current);
    // Seed a deterministic Earth-local heading once; retain it while idle.
    if (headingRef.current.lengthSq() < 0.5) {
      headingRef.current.set(0, 0, 1);
      if (Math.abs(headingRef.current.dot(localUp)) > 0.95) headingRef.current.set(1, 0, 0);
    }
    // The wheel turns by the ground it covers, whoever's it is.
    const from = (rolledFrom.current ??= smoothRel.current.clone());
    if (onWheel && wheelRef.current && targetOn.current === null) {
      const rolled = _right.current.copy(smoothRel.current).sub(from).dot(headingRef.current);
      if (Math.abs(rolled) < 20) wheelRef.current.rotation.x = (wheelRef.current.rotation.x + rolled / WHEEL_R) % (2 * Math.PI);
    }
    from.copy(smoothRel.current);
    const fwd = _fwd.current.copy(headingRef.current);
    fwd.addScaledVector(localUp, -fwd.dot(localUp)).normalize();
    headingRef.current.copy(fwd);
    const right = _right.current.crossVectors(localUp, fwd).normalize();
    _m.current.makeBasis(right, localUp, fwd);
    facingQuat.current.setFromRotationMatrix(_m.current);
    // Smooth rotation in Earth-local coordinates too, then apply live spin once.
    if (!rotationSeeded.current) {
      localRotation.current.copy(facingQuat.current);
      rotationSeeded.current = true;
    } else localRotation.current.slerp(facingQuat.current, alpha);
    const spin = pose.spinQuat;
    g.quaternion.set(spin[0], spin[1], spin[2], spin[3]);
    if (frame) {
      _m.current.makeBasis(_right.current.set(...frame.x), _localUp.current.set(...frame.y), _fwd.current.set(...frame.z));
      g.quaternion.multiply(facingQuat.current.setFromRotationMatrix(_m.current));
    }
    g.quaternion.multiply(localRotation.current);
    const at: [number, number, number] = [smoothRel.current.x, smoothRel.current.y, smoothRel.current.z];
    const world = earthLocalToWorld(frame ? fromFrame(frame, at) : at, pose);
    g.position.set(...world);
  });


  // Spawn-coherence fix: physics anchors the body at its center of mass
  // (EARTH_RADIUS + HUMAN_HEIGHT/2 above the planet center). The avatar
  // meshes (rabbit/dragon/…) are authored with their *feet* at local
  // y = 0, so rendering them straight at the anchor leaves the mesh
  // floating ~HUMAN_HEIGHT/2 above the surface — which on a curved
  // planet reads as "the avatar lives inside Earth" once the camera
  // peeks past the horizon. Drop the mesh by HUMAN_HEIGHT/2 along the
  // local surface-up (post-rotation, that's local +Y) so feet land on
  // the dirt and the head sits ~1.7 m above it, like a person on land.
  const FEET_DROP = -HUMAN_HEIGHT / 2;

  // Body gets its first paint before its lightweight nameplate attaches.
  const [labelReady, setLabelReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setLabelReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    <group ref={groupRef}>
      <group ref={leanRef} position={[0, FEET_DROP, 0]}>
        <group ref={bodyRef}>
          {!rideOnly && def.render({ scale: 1, color })}
        </group>
        {(riding || samplePose) && <group ref={rideRef} visible={false}><UnicycleModel wheelRef={wheelRef} /></group>}
      </group>
      {label && !intentDriven && labelReady && (
        // DOM billboard: no per-peer Troika glyph atlas or text shader at join.
        <Html position={[0, FEET_DROP + 2.05, 0]} center distanceFactor={12} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <span className="block max-w-36 truncate whitespace-nowrap rounded-sm bg-background/80 px-1 py-0.5 text-xs text-foreground">{label.length > 18 ? `${label.slice(0, 17)}…` : label}</span>
        </Html>
      )}
      {isStale && labelReady && (
        <Text
          position={[0, FEET_DROP + 2.4, 0]}
          fontSize={0.18}
          color="hsl(38, 95%, 65%)"
          anchorX="center"
          anchorY="middle"
          outlineWidth={0.012}
          outlineColor="hsl(245, 70%, 8%)"
        >
          needs reload
        </Text>
      )}
    </group>
  );
}