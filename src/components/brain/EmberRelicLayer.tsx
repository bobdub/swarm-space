/**
 * EmberRelicLayer — the gleam over each relic of Ember's Brew
 * (`lib/brain/emberIsle/emberRelics.ts`), what a click or a tap on it meets,
 * and the barkeeper's sword once it is out of its grave. The scroll itself is
 * `RelicScroll.tsx`.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { toast } from 'sonner';
import * as THREE from 'three';
import { at } from '@/components/brain/sea/JettyMesh';
import { EMBER_RELICS, RELIC_REACH_M, metresToRelic, relicPlaces } from '@/lib/brain/emberIsle/emberRelics';
import { openRelic, useRelics } from '@/lib/brain/emberIsle/relicStore';
import { selfFeet } from '@/lib/brain/emberIsle/selfFeet';
import { mergeParts, type Part } from './emberIsleProps';

const GLEAM = '#ffd877';
/** The gleam floats this far over its relic (m), and is seen from this far. */
const OVER_M = 0.42;
const VIEW_M = 45;
/** A press that slides further than this (px) is looking around. */
const MAX_DRAG_PX = 10;
/** A click carries a little further than the button does (m). */
const CLICK_M = RELIC_REACH_M + 2.5;

const UP = new THREE.Vector3(0, 1, 0);
/** What a finger meets: the relic and the gleam over it, as one. */
const target = new THREE.SphereGeometry(0.42, 8, 6).scale(1, 1.4, 1).translate(0, OVER_M / 2, 0);
const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true });
const point = (on: boolean) => { document.body.style.cursor = on ? 'pointer' : ''; };

/** The sword standing by the opened grave, its blade in the heap of earth. */
function swordParts(): Part[] {
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
  return [
    [box(0.72, 0.02, 1.45, 0, 0.095, 1.1), '#150e0a'],
    [new THREE.SphereGeometry(0.42, 10, 6).scale(1, 0.55, 1.6).translate(0.85, 0.02, 1.1), '#5b4028'],
    [new THREE.SphereGeometry(0.28, 9, 6).scale(1, 0.6, 1.2).translate(0.8, 0.05, 1.9), '#6b4a2e'],
    [box(0.1, 1.05, 0.025, 0, 0.1, 1.1), '#dbe4ea'], [box(0.42, 0.07, 0.08, 0, 1.12, 1.1), '#d9ac3e'],
    [new THREE.CylinderGeometry(0.03, 0.03, 0.24, 8).translate(0, 1.31, 1.1), '#4a3420'], [new THREE.SphereGeometry(0.055, 10, 7).translate(0, 1.46, 1.1), '#d9ac3e'],
  ];
}

export function EmberRelicLayer({ middle, selfId, grave }: { middle: THREE.Vector3; selfId?: string; grave: THREE.Matrix4 }) {
  const { dug } = useRelics();
  const relics = useMemo(() => EMBER_RELICS.filter((r) => dug || !r.buried).map((relic) => {
    const { normal, elevation } = relicPlaces().get(relic.id)!;
    const up = new THREE.Vector3(...normal);
    return { relic, up, at: at(normal, elevation).sub(middle), upright: new THREE.Quaternion().setFromUnitVectors(UP, up) };
  }), [dug, middle]);
  const gleams = useRef<THREE.InstancedMesh>(null);
  const eye = useMemo(() => new THREE.Vector3(), []);
  const tools = useMemo(() => ({ m: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() }), []);
  const sword = useMemo(() => mergeParts(swordParts()), []);
  useEffect(() => () => { sword.dispose(); point(false); }, [sword]);

  useFrame(({ camera, clock }) => {
    const mesh = gleams.current;
    if (!mesh) return;
    mesh.worldToLocal(eye.setFromMatrixPosition(camera.matrixWorld));
    const { m, p, q, s } = tools, t = clock.elapsedTime;
    let any = false;
    relics.forEach((r, i) => {
      const near = eye.distanceTo(r.at) < VIEW_M;
      any ||= near;
      const size = near ? 1 + 0.15 * Math.sin(t * 2.6 + i) : 0;
      p.copy(r.at).addScaledVector(r.up, OVER_M + 0.05 * Math.sin(t * 1.8 + i * 1.3));
      q.setFromAxisAngle(r.up, t * 1.4 + i).multiply(r.upright);
      mesh.setMatrixAt(i, m.compose(p, q, s.set(size * 0.7, size * 1.25, size * 0.7)));
    });
    mesh.visible = any;
    mesh.instanceMatrix.needsUpdate = true;
  });

  const read = (id: string, name: string) => (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > MAX_DRAG_PX) return;
    e.stopPropagation();
    const me = selfFeet(selfId);
    if (!me || metresToRelic(id, me.normal, me.elevation) > CLICK_M) {
      toast.message(name, { description: 'Walk up to it to read it.' });
      return;
    }
    openRelic(id);
  };

  return (
    <>
      <instancedMesh key={relics.length} ref={gleams} args={[undefined, undefined, relics.length]} frustumCulled={false} raycast={() => null}>
        <octahedronGeometry args={[0.075]} />
        <meshBasicMaterial color={GLEAM} toneMapped={false} />
      </instancedMesh>
      {relics.map(({ relic, at: where, upright }) => (
        <mesh key={relic.id} position={where} quaternion={upright} geometry={target} material={unseen} dispose={null}
          onClick={read(relic.id, relic.name)} onPointerOver={() => point(true)} onPointerOut={() => point(false)} />
      ))}
      {dug && (
        <mesh geometry={sword} matrixAutoUpdate={false} matrix={grave} castShadow dispose={null}>
          <meshStandardMaterial vertexColors roughness={0.6} metalness={0.1} />
        </mesh>
      )}
    </>
  );
}
