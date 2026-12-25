/**
 * TokenDropsLayer — tokens lying in the world, each a small glowing coin
 * standing under a faint beam. Click or tap one close by to pick it up.
 *
 * Kept light for phones and calls: only the nearest few are drawn, all of them
 * share their shapes and materials, and there are no lights or shadows.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { toast } from 'sonner';
import * as THREE from 'three';
import { placeOnLandWorld } from '@/components/world/placeOnLandWorld';
import { getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { drawnGroundRadius, isLandWorld, landUnder, pointToScene, type LandWorldId } from '@/lib/brain/worldGround';
import { claimDrop } from '@/lib/tokenHolds/holdActions';
import { dropView, isDropOpen, type LedgerView } from '@/lib/tokenHolds/holdLedger';
import { listDrops } from '@/lib/tokenHolds/holdStore';
import type { TokenDrop } from '@/lib/tokenHolds/records';
import { useHolds } from '@/lib/tokenHolds/useHolds';

const VIEW_M = 70;
const MAX_DRAWN = 12;
const PICK_EVERY_S = 0.5;
export const REACH_M = 5;
/** A press that moved further than this (px) was a look round, not a click. */
const MAX_DRAG_PX = 8;

const coin = new THREE.CylinderGeometry(0.22, 0.22, 0.05, 20).rotateX(Math.PI / 2);
const beam = new THREE.CylinderGeometry(0.03, 0.09, 3, 8, 1, true).translate(0, 1.9, 0);
const target = new THREE.SphereGeometry(0.7, 8, 6);
const coinMaterial = new THREE.MeshStandardMaterial({ color: '#f6c445', emissive: '#f6a623', emissiveIntensity: 0.7, metalness: 0.4, roughness: 0.35 });
const beamMaterial = new THREE.MeshBasicMaterial({
  color: '#ffd873', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
});
const targetMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });

const UP = new THREE.Vector3(0, 1, 0);

/** Middle of its world to the drop, in that world's frame. */
export function dropPoint(d: Pick<TokenDrop, 'dir' | 'world' | 'lift'>): Vec3 {
  const l = Math.hypot(...d.dir);
  const n: Vec3 = [d.dir[0] / l, d.dir[1] / l, d.dir[2] / l];
  const r = drawnGroundRadius(n, d.world) + d.lift;
  return [n[0] * r, n[1] * r, n[2] * r];
}

export function TokenDropsLayer({ selfId }: { selfId?: string }) {
  const drops = useHolds(useCallback((ledger: LedgerView) => listDrops()
    .filter((d) => isLandWorld(d.world) && isDropOpen(dropView(ledger, d))), []));
  const placed = useMemo(() => drops.map((drop) => ({ drop, at: dropPoint(drop) })), [drops]);
  const ground = useRef<THREE.Group>(null);
  const [near, setNear] = useState<string[]>([]);
  const pickedAt = useRef(-Infinity);
  const pickedOn = useRef<LandWorldId>('earth');

  useEffect(() => {
    const lost = (e: Event) => {
      const { ticker, amount } = (e as CustomEvent<{ ticker: string; amount: number }>).detail;
      toast.error(`Another player picked up the ${amount.toLocaleString()} ${ticker} first`);
    };
    window.addEventListener('token-drop-lost', lost);
    return () => window.removeEventListener('token-drop-lost', lost);
  }, []);

  useFrame(({ camera }) => {
    if (placed.length === 0) return;
    const pose = getEarthPose();
    const { world: on, n, r } = landUnder([camera.position.x, camera.position.y, camera.position.z], pose);
    if (ground.current) placeOnLandWorld(ground.current, on, pose);
    const now = performance.now() / 1000;
    if (on === pickedOn.current && now - pickedAt.current < PICK_EVERY_S) return;
    pickedAt.current = now;
    pickedOn.current = on;
    const ids = placed.filter((p) => p.drop.world === on)
      .map((p) => ({ id: p.drop.id, d: Math.hypot(p.at[0] - n[0] * r, p.at[1] - n[1] * r, p.at[2] - n[2] * r) }))
      .filter((p) => p.d <= VIEW_M)
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_DRAWN)
      .map((p) => p.id)
      .sort();
    setNear((prev) => (prev.length === ids.length && prev.every((id, i) => id === ids[i]) ? prev : ids));
  });

  return (
    <group ref={ground}>
      {placed.filter((p) => near.includes(p.drop.id)).map((p) => <Marker key={p.drop.id} drop={p.drop} at={p.at} selfId={selfId} />)}
    </group>
  );
}

function Marker({ drop, at, selfId }: { drop: TokenDrop; at: Vec3; selfId?: string }) {
  const spin = useRef<THREE.Mesh>(null);
  const busy = useRef(false);
  const upright = useMemo(() => new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...at).normalize()), [at]);
  const point = (on: boolean) => { document.body.style.cursor = on ? 'pointer' : ''; };
  useEffect(() => () => point(false), []);
  useFrame(({ clock }) => {
    if (!spin.current) return;
    spin.current.rotation.y = clock.elapsedTime * 1.6;
    spin.current.position.y = 0.6 + Math.sin(clock.elapsedTime * 2) * 0.06;
  });
  const what = `${drop.amount.toLocaleString(undefined, { maximumFractionDigits: 8 })} ${drop.ticker}`;
  const pickUp = async () => {
    const body = selfId ? getBrainPhysics().getBody(selfId) : undefined;
    const p = pointToScene(at, drop.world);
    if (!body || Math.hypot(body.pos[0] - p[0], body.pos[1] - p[1], body.pos[2] - p[2]) > REACH_M) {
      toast.message(what, { description: 'Walk up to it to pick it up.' });
      return;
    }
    if (busy.current) return;
    busy.current = true;
    try {
      await claimDrop(drop);
      toast.success(`You picked up ${what}`, { description: 'It is settled once the next block holds it.' });
    } catch (err) { toast.error((err as Error).message); }
    finally { busy.current = false; }
  };
  return (
    <group position={at} quaternion={upright}>
      <mesh ref={spin} geometry={coin} material={coinMaterial} />
      <mesh geometry={beam} material={beamMaterial} raycast={() => null} />
      <mesh
        geometry={target}
        material={targetMaterial}
        position={[0, 0.6, 0]}
        onPointerDown={(e: ThreeEvent<PointerEvent>) => e.stopPropagation()}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          if (e.delta > MAX_DRAG_PX) return;
          e.stopPropagation();
          void pickUp();
        }}
        onPointerOver={() => point(true)}
        onPointerOut={() => point(false)}
      />
    </group>
  );
}
