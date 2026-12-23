/**
 * Ropes — whoever is outside The Raven in space, and the rope from the ring by
 * her stern door to them (`spacewalk.ts`). Hold your own rope, on the screen or
 * by its button, and it takes you back in.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { HoldProgressRing } from '@/components/ui/HoldProgressRing';
import { CREW_MAX } from '@/lib/raven/ship/crew';
import type { RavenFlight } from '@/lib/raven/ship/flight';
import { ROPE_M, ROPE_RING, ROPE_TIED_Y, ropeOut } from '@/lib/raven/ship/spacewalk';

const PIECES = 16;
const UP = new THREE.Vector3(0, 1, 0);
const RING = new THREE.Vector3(...ROPE_RING);

/** In the group that moves with her. */
export function Ropes({ raven }: { raven: RavenFlight }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const grip = useRef<THREE.Mesh>(null);
  const ends = useMemo(() => new Map<string, THREE.Vector3>(), []);
  const v = useMemo(() => ({
    a: new THREE.Vector3(), b: new THREE.Vector3(), way: new THREE.Vector3(), turn: new THREE.Quaternion(), hull: new THREE.Quaternion(),
    size: new THREE.Vector3(), m: new THREE.Matrix4(), look: new THREE.Vector3(), side: new THREE.Vector3(),
  }), []);

  useFrame(({ camera, clock }, delta) => {
    const rope = mesh.current;
    if (!rope) return;
    const out = raven.outside();
    for (const id of ends.keys()) if (!out.some((p) => p.id === id)) ends.delete(id);
    const mine = raven.onRope() ? raven.aboard()?.id : undefined;
    const t = clock.getElapsedTime();
    let n = 0;
    /** A straight piece from `a` to `b`. */
    const between = (a: THREE.Vector3, b: THREE.Vector3) => {
      v.way.subVectors(b, a);
      const l = v.way.length() || 1e-6;
      v.turn.setFromUnitVectors(UP, v.way.divideScalar(l));
      return l;
    };
    for (const p of out.slice(0, CREW_MAX)) {
      const end = ends.get(p.id) ?? new THREE.Vector3(p.x, p.y + ROPE_TIED_Y, p.z);
      // Others are heard of three times a second: their end glides as they do.
      end.lerp(v.a.set(p.x, p.y + ROPE_TIED_Y, p.z), p.id === mine ? 1 : 1 - Math.exp(-6 * delta));
      ends.set(p.id, end);
      // Slack rope lies in slow curls: nothing out here pulls it down.
      const curl = 0.28 * Math.sqrt(Math.max(0, ROPE_M - RING.distanceTo(end)));
      v.a.copy(RING);
      for (let i = 1; i <= PIECES; i++) {
        const k = i / PIECES;
        const loose = curl * Math.sin(Math.PI * k);
        v.b.lerpVectors(RING, end, k);
        v.b.x += loose * Math.sin(k * 7 + t * 0.5);
        v.b.y += loose * Math.cos(k * 6 + t * 0.4);
        const l = between(v.a, v.b);
        v.m.compose(v.way.addVectors(v.a, v.b).multiplyScalar(0.5), v.turn, v.size.set(1, l, 1));
        rope.setMatrixAt(n++, v.m);
        v.a.copy(v.b);
      }
    }
    rope.count = n;
    rope.visible = n > 0;
    rope.instanceMatrix.needsUpdate = true;

    const hold = grip.current;
    const end = mine && ends.get(mine);
    if (hold) hold.visible = !!end;
    if (!hold || !end) return;
    const l = between(RING, end);
    hold.quaternion.copy(v.turn);
    hold.scale.set(1, l, 1);
    hold.position.addVectors(RING, end).multiplyScalar(0.5);
    // You push off the way you look.
    if (!rope.parent) return;
    rope.parent.getWorldQuaternion(v.hull).invert();
    camera.getWorldDirection(v.look).applyQuaternion(v.hull);
    v.side.set(1, 0, 0).applyQuaternion(camera.quaternion).applyQuaternion(v.hull);
    raven.setGaze([v.look.x, v.look.y, v.look.z], [v.side.x, v.side.y, v.side.z]);
  });

  const grab = (e: ThreeEvent<PointerEvent>) => {
    if (!raven.onRope()) return;
    e.stopPropagation();
    raven.haul(true);
  };
  return (
    <group name="ropes">
      <mesh position={ROPE_RING}>
        <torusGeometry args={[0.12, 0.025, 8, 20]} />
        <meshStandardMaterial color="#c9983f" metalness={0.4} roughness={0.4} emissive="#c9983f" emissiveIntensity={0.25} />
      </mesh>
      <instancedMesh ref={mesh} args={[undefined, undefined, CREW_MAX * PIECES]} frustumCulled={false}>
        <cylinderGeometry args={[0.028, 0.028, 1, 6]} />
        <meshStandardMaterial color="#e0c48c" roughness={0.9} emissive="#e0c48c" emissiveIntensity={0.35} />
      </instancedMesh>
      {/* Your own rope is easier to take hold of than it looks. */}
      <mesh ref={grip} visible={false} onPointerDown={grab}>
        <cylinderGeometry args={[0.4, 0.4, 1, 6]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  );
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Over the view while you are outside: hold the rope to come in. */
export function RopePanel({ raven, mobile }: { raven: RavenFlight; mobile: boolean }) {
  const [near, setNear] = useState(0);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'e' || isTyping(e.target)) return;
      raven.haul(true);
    };
    const letGo = () => raven.haul(false);
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'e') letGo(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', letGo);
    window.addEventListener('pointerup', letGo);
    window.addEventListener('pointercancel', letGo);
    const id = window.setInterval(() => {
      const me = raven.aboard();
      if (me) setNear(Math.round((1 - Math.min(1, ropeOut([me.x, me.y, me.z]) / ROPE_M)) * 50) / 50);
    }, 100);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', letGo);
      window.removeEventListener('pointerup', letGo);
      window.removeEventListener('pointercancel', letGo);
      window.clearInterval(id);
      letGo();
    };
  }, [raven]);
  return (
    <button
      type="button"
      data-raven-rope=""
      data-no-look="true"
      onPointerDown={(e) => { e.stopPropagation(); raven.haul(true); }}
      onContextMenu={(e) => e.preventDefault()}
      // A screen reader or the Enter key cannot hold: one press brings them all the way in.
      onClick={(e) => { if (e.detail === 0) raven.haul(true); }}
      className="absolute left-1/2 z-[70] flex min-h-11 w-max -translate-x-1/2 touch-none select-none items-center gap-2 rounded-lg border border-[#6b5230] bg-[#2d241a]/95 px-3.5 py-2 text-[15px] font-semibold text-[#ffd9a0]"
      style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '16.5rem' : '5.5rem'})` }}
    >
      <HoldProgressRing value={near} />
      Hold the rope to reboard {!mobile && <kbd className="rounded border border-[#ffd9a0]/60 px-1.5 text-xs">E</kbd>}
    </button>
  );
}
