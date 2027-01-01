/**
 * NpcUnicycle — the unicycle a villager picked up (`npcTools.ts`): under it
 * while it goes somewhere, standing at its side while it works. Display only:
 * on its routine a rider keeps to the shared walking pace.
 */
import { forwardRef, useImperativeHandle, useRef, type Ref } from 'react';
import type * as THREE from 'three';
import { SEAT_M, UnicycleModel, WHEEL_R } from '@/components/world/UnicycleModel';
import type { BodyPlan } from '@/lib/brain/npc/rig/bodyPlan';
import { UNICYCLE_ID } from '@/lib/brain/unicycle';
import type { Npc } from '@/lib/brain/npc/npcTypes';
import type { Ride } from '@/lib/brain/npc/rig/pose';

const CRANK_M = 0.13;
/** From the top of the seat down to a pedal at its lowest. */
const REACH_M = SEAT_M - WHEEL_R + CRANK_M;
/** Where it stands while its rider works (m to the side). */
const ASIDE_M = 0.42;

/** Out in the open on dry ground, where a wheel is any use. */
export const canRide = (npc: Npc, owned: readonly string[]): boolean =>
  owned.includes(UNICYCLE_ID) && !npc.atPub && !npc.indoors && !npc.sharkNight && !npc.up;

/** A unicycle cut down to its rider's legs. */
export function wheelFor(plan: BodyPlan): { size: number; ride: Omit<Ride, 'on' | 'angle'> } {
  const leg = plan.limbs.find((l) => l.kind === 'leg');
  const long = leg ? leg.upper + leg.lower + leg.ankle : plan.hipY;
  const thick = leg?.thick ?? 0;
  // At the lowest pedal the knee stays a little bent.
  const size = (long * 0.95 - thick) / REACH_M;
  return { size, ride: { hipY: SEAT_M * size + thick, hubY: WHEEL_R * size, crank: CRANK_M * size } };
}

export interface NpcWheel {
  /** Under the rider or at its side, and the metres it rolled since last time. */
  set(ridden: boolean, heading: number, metres: number): void;
  /** How far the wheel has turned (radians). */
  readonly angle: number;
}

/** The origin is the ground under the villager. */
export const NpcUnicycle = forwardRef(function NpcUnicycle({ size }: { size: number }, ref: Ref<NpcWheel>) {
  const place = useRef<THREE.Group>(null);
  const wheel = useRef<THREE.Group>(null);
  const angle = useRef(0);
  useImperativeHandle(ref, () => ({
    set(ridden, heading, metres) {
      const g = place.current;
      if (!g || !wheel.current) return;
      g.position.set(ridden ? 0 : Math.cos(heading) * ASIDE_M, 0, ridden ? 0 : -Math.sin(heading) * ASIDE_M);
      g.rotation.y = heading;
      if (ridden) angle.current = (angle.current + metres / (WHEEL_R * size)) % (Math.PI * 2);
      wheel.current.rotation.x = angle.current;
    },
    get angle() { return angle.current; },
  }), [size]);
  return (
    <group ref={place} position={[ASIDE_M, 0, 0]}>
      <group scale={size}><UnicycleModel wheelRef={wheel} /></group>
    </group>
  );
});
