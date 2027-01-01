/**
 * Swarms on the wing: a young queen and the workers who go with her, first
 * gathering at her mother's hive, then flying to the tree where they will
 * build. Where they are is a pure function of the shared clock
 * (`nature/wildHives.ts`), so everyone sees the same swarm at the same spot.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { QueenModel, useBeeMeshes } from '@/components/brain/nature/beeMeshes';
import { EARTH_RADIUS, getEarthPose, getEarthPoseTime, quatRotate, type Vec3 } from '@/lib/brain/earth';
import { D_PHENO } from '@/lib/brain/evolution/model';
import { swarmPlaceAt, swarmsAt, type SwarmFlight } from '@/lib/brain/nature/wildHives';

/** Workers drawn with a swarm. */
const BEES = 24;
/** A swarm further than this (m) from the camera is not drawn. */
const VIEW_M = 160;
/** Its bees are made when it comes this near (m), a little before that, and taken away past the second. */
const START_M = 190;
const STOP_M = 220;

/** How far (m) from the camera a swarm is now. */
function awayFrom(camera: THREE.Camera, flight: SwarmFlight, t: number): number {
  const pose = getEarthPose();
  const at = swarmPlaceAt(flight, t);
  const up = quatRotate(pose.spinQuat, at.n);
  const r = EARTH_RADIUS + at.height;
  const { x, y, z } = camera.position;
  return Math.hypot(pose.center[0] + up[0] * r - x, pose.center[1] + up[1] * r - y, pose.center[2] + up[2] * r - z);
}

/** The swarms somebody is near enough to see; those anywhere else on Earth cost nothing but this look each second. */
export function SwarmFlights() {
  const { camera } = useThree();
  const [flights, setFlights] = useState<SwarmFlight[]>([]);
  useEffect(() => {
    const read = () => {
      const t = getEarthPoseTime();
      const flying = swarmsAt(t).map((f) => ({ f, away: awayFrom(camera, f, t) }));
      setFlights((old) => {
        const now = flying.filter(({ f, away }) => away < (old.includes(f) ? STOP_M : START_M)).map(({ f }) => f);
        return old.length === now.length && old.every((f, i) => f === now[i]) ? old : now;
      });
    };
    read();
    const timer = window.setInterval(read, 1000);
    return () => window.clearInterval(timer);
  }, [camera]);
  return <>{flights.map((f) => <Swarm key={f.colony.id} flight={f} />)}</>;
}

function Swarm({ flight }: { flight: SwarmFlight }) {
  const { camera } = useThree();
  const { queen } = flight.colony;
  const looks = useMemo(() => Array.from(queen.looks), [queen]);
  const mass = queen.derived[D_PHENO + 5];
  const bees = useBeeMeshes(BEES, looks, mass);
  const groupRef = useRef<THREE.Group>(null);
  const queenRef = useRef<THREE.Group>(null);
  const tmp = useMemo(() => ({
    m: new THREE.Matrix4(), up: new THREE.Vector3(), fwd: new THREE.Vector3(), right: new THREE.Vector3(), e: new THREE.Euler(),
  }), []);

  useFrame(() => {
    const group = groupRef.current;
    if (!group) return;
    const t = getEarthPoseTime();
    const pose = getEarthPose();
    const at = swarmPlaceAt(flight, t);
    const up = quatRotate(pose.spinQuat, at.n);
    const r = EARTH_RADIUS + at.height;
    group.position.set(pose.center[0] + up[0] * r, pose.center[1] + up[1] * r, pose.center[2] + up[2] * r);
    group.visible = group.position.distanceTo(camera.position) < VIEW_M;
    if (!group.visible) return;
    const dir = quatRotate(pose.spinQuat, at.dir as Vec3);
    tmp.up.set(up[0], up[1], up[2]);
    tmp.fwd.set(dir[0], dir[1], dir[2]).addScaledVector(tmp.up, -tmp.up.dot(tmp.fwd)).normalize();
    tmp.right.crossVectors(tmp.up, tmp.fwd);
    group.quaternion.setFromRotationMatrix(tmp.m.makeBasis(tmp.right, tmp.up, tmp.fwd));

    const flying = t >= flight.leavesAt;
    // More and more of them come out while they gather; on the wing they stream out behind her.
    const out = flying ? BEES : Math.ceil(BEES * Math.min(1, (t - flight.gathersAt) / (flight.leavesAt - flight.gathersAt)));
    const stretch = flying ? 1.6 : 1;
    bees.begin();
    for (let i = 0; i < out; i++) {
      const w = 1.7 + (i % 5) * 0.33;
      const a = t * w + i * 2.399;
      const ring = 0.45 + ((i * 7) % 11) * 0.075;
      const x = Math.cos(a) * ring;
      const z = Math.sin(a) * ring * stretch - (flying ? 0.5 : 0);
      const y = Math.sin(t * 1.3 * w + i) * 0.35;
      tmp.e.set(0, flying ? Math.cos(a) * 0.5 : -a, 0);
      bees.put([x, y, z], tmp.e, Math.sin(t * 90 + i) * 0.7, false);
    }
    bees.end();
    if (queenRef.current) {
      queenRef.current.visible = flying;
      queenRef.current.position.set(0, Math.sin(t * 2.1) * 0.08, 0.2);
    }
  });

  return (
    <group ref={groupRef}>
      <group ref={queenRef} scale={1.3}>
        <QueenModel looks={looks} bodyMass={mass} />
      </group>
      {bees.objects.map((m) => <primitive key={m.uuid} object={m} />)}
    </group>
  );
}
