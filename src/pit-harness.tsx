import { createRoot } from 'react-dom/client';
import { Canvas, useFrame } from '@react-three/fiber';
import { EarthBody } from '@/components/brain/EarthBody';
import { CelestialLight } from '@/components/brain/CelestialLight';
import { CarvedCellsLayer } from '@/components/world/CarvedCellsLayer';
import { beginEarthFrame, endEarthFrame, earthLocalToWorld, getEarthPose, setEarthPoseTime, EARTH_RADIUS, quatRotate } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { digSpotAt } from '@/lib/world/digPit';
import { carveCell, hydrateCarvedCells } from '@/lib/world/carvedCellsStore';
import { tangentToSurfaceLocal } from '@/lib/world/landGrid';
import { addSaltScoop } from '@/lib/world/saltScoops';

const q = new URLSearchParams(location.search);
const unit = (v: number[]) => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l] as [number, number, number]; };
localStorage.clear();
hydrateCarvedCells();
const spot = digSpotAt(unit(tangentToSurfaceLocal(101, 41)));
const depth = Number(q.get('depth') ?? 6.8);
for (let d = 0; d < depth - 0.01; d += 3.4) carveCell(spot.normal, 3.4, spot.cellKey);
// Noon over the spot, so the light reaches it.
let T = 30_000_000, best = -2, bestT = T;
for (let i = 0; i < 400; i++) {
  setEarthPoseTime(T + i * 60); endEarthFrame();
  const p = getEarthPose();
  const n = quatRotate(p.spinQuat, spot.normal);
  const s = unit([p.sun[0] - p.center[0], p.sun[1] - p.center[1], p.sun[2] - p.center[2]]);
  const d = n[0] * s[0] + n[1] * s[1] + n[2] * s[2];
  if (d > best) { best = d; bestT = T + i * 60; }
}
setEarthPoseTime(bestT); endEarthFrame();
const side = unit(tangentToSurfaceLocal(101 + 0.8, 44.4));
addSaltScoop(unit(tangentToSurfaceLocal(102.6, 41)), bestT);

function Look() {
  useFrame(({ camera }) => {
    const pose = getEarthPose();
    const inside = q.get('inside') === '1';
    const at = (n: [number, number, number], lift: number) => {
      const r = EARTH_RADIUS + groundElevationAt(spot.normal) + lift;
      return earthLocalToWorld([n[0] * r, n[1] * r, n[2] * r], pose);
    };
    const up = quatRotate(pose.spinQuat, spot.normal);
    const eye = inside ? at(spot.normal, -depth + 1.6) : at(side, 2.6);
    const look = inside ? at(unit(tangentToSurfaceLocal(101 + 0.3, 40)), -depth + 0.8) : at(spot.normal, -1.2);
    camera.up.set(up[0], up[1], up[2]);
    camera.position.set(eye[0], eye[1], eye[2]);
    camera.lookAt(look[0], look[1], look[2]);
    camera.updateMatrixWorld();
  });
  return null;
}

createRoot(document.getElementById('root')!).render(
  <Canvas shadows="percentage" camera={{ fov: 70, near: 0.1, far: 60000 }}>
    <Look />
    <CelestialLight />
    <hemisphereLight args={['hsl(210, 70%, 55%)', 'hsl(30, 30%, 25%)', 0.45]} />
    <ambientLight intensity={0.25} color="hsl(220, 40%, 60%)" />
    <EarthBody />
    <CarvedCellsLayer />
  </Canvas>,
);
