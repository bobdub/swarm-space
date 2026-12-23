/**
 * PondRodRack — the rack of rods on the bank of the village pond, and the
 * prompt to borrow one. Rules in `lib/brain/nature/pondRods.ts`.
 */
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { HoldProgressRing } from '@/components/ui/HoldProgressRing';
import { FishingRodModel, ROD_BUTT_M } from '@/components/world/FishingRodModel';
import { EarthLocalGroup, at, frameQuat } from '@/components/brain/sea/JettyMesh';
import { usePressAndHold } from '@/hooks/usePressAndHold';
import { getEarthPose, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { RACK_RODS, atPondRack, borrowPondRod, pondRackSite } from '@/lib/brain/nature/pondRods';
import { isFishingRod } from '@/lib/brain/sea/handRod';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { getHeldTool, subscribeHeldTool } from '@/lib/world/heldToolStore';

const HOLD_MS = 800;
const SPACING_M = 0.32;
const RAIL_H = 1;
const HALF_W = ((RACK_RODS - 1) * SPACING_M) / 2 + 0.22;
const WOOD = '#a9743f';
/** Rods on the rack are drawn this much stouter, to be seen across the pond. */
const GIRTH = 1.8;
/** The rods lean back on the rail from butts this far in front of it. */
const LEAN_M = 0.3;
const LEAN = Math.atan2(LEAN_M, RAIL_H);

/** In the rack's frame: −Z is the water, +Y is up, y = 0 the ground. */
export function PondRodRack() {
  const { position, quaternion } = useMemo(() => {
    const { normal, toWater } = pondRackSite();
    return { position: at(normal, groundElevationAt(normal)), quaternion: frameQuat(normal, toWater) };
  }, []);
  const [mine, setMine] = useState(() => !!getHeldTool()?.borrowed);
  useEffect(() => subscribeHeldTool((h) => setMine(!!h?.borrowed)), []);
  return (
    <EarthLocalGroup>
      <group position={position} quaternion={quaternion}>
        {[-HALF_W, HALF_W].map((x) => (
          // The posts run on into the bank, which slopes.
          <mesh key={x} position={[x, RAIL_H / 2 - 0.1, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.045, 0.055, RAIL_H + 0.4, 10]} />
            <meshStandardMaterial color={WOOD} roughness={0.9} />
          </mesh>
        ))}
        <mesh position={[0, RAIL_H, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.035, 0.035, HALF_W * 2 + 0.2, 10]} />
          <meshStandardMaterial color={WOOD} roughness={0.9} />
        </mesh>
        {Array.from({ length: RACK_RODS - (mine ? 1 : 0) }, (_, i) => (
          <group key={i} position={[(i - (RACK_RODS - 1) / 2) * SPACING_M, 0, -LEAN_M - 0.05]} rotation={[LEAN, 0, 0]}>
            <group position={[0, ROD_BUTT_M, 0]} scale={[GIRTH, 1, GIRTH]}><FishingRodModel /></group>
          </group>
        ))}
      </group>
    </EarthLocalGroup>
  );
}

function canBorrow(selfId: string): boolean {
  if (isFishingRod(getHeldTool()?.prefabId)) return false;
  const physics = getBrainPhysics();
  const pos = physics.getBodyRenderPos(selfId) ?? physics.getBody(selfId)?.pos;
  return !!pos && atPondRack(worldPosToLocalNormal([pos[0], pos[1], pos[2]], getEarthPose()) as Vec3);
}

export function PondRodPrompt({ selfId, mobile }: { selfId: string; mobile: boolean }) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const poll = () => setNear(canBorrow(selfId));
    poll();
    const id = window.setInterval(poll, 200);
    const off = subscribeHeldTool(poll);
    return () => { window.clearInterval(id); off(); };
  }, [selfId]);
  const hold = usePressAndHold(() => borrowPondRod(selfId), { durationMs: HOLD_MS, enabled: near });
  if (!near) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      {...hold.bind}
      data-testid="pond-rod-prompt"
      aria-label="Press and hold: borrow a fishing rod"
      className="absolute right-4 z-[70] flex min-h-9 max-w-[calc(100%-2rem)] touch-none select-none items-center gap-1 rounded-full border border-accent/50 bg-background/80 px-2 py-1 text-[11px] font-semibold tracking-normal text-foreground"
      style={{
        // Where the boat's prompt sits, clear of the joystick and compass.
        bottom: mobile ? 'calc(env(safe-area-inset-bottom, 0px) + 15rem)' : 'calc(env(safe-area-inset-bottom, 0px) + 5.5rem)',
        WebkitTouchCallout: 'none',
      }}
    >
      <HoldProgressRing value={hold.progress} size={16} />
      <span>Borrow a rod</span>
    </Button>
  );
}
