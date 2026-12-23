import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { getEarthPose, getEarthPoseTime, worldPosToLocalNormal, EARTH_RADIUS } from '@/lib/brain/earth';
import { classify } from '@/lib/brain/evolution/landmarks';
import { speciesName } from '@/lib/brain/evolution/lineage';
import { AXES } from '@/lib/brain/evolution/constants';
import { D_PHENO } from '@/lib/brain/evolution/model';
import { POND_GENESIS_S, SPAWN_SECONDS, isAdult, spawnAt } from '@/lib/brain/evolution/pondFishLife';
import { setPondInspection } from '@/lib/brain/evolution/pondInspectStore';
import { stagePath } from '@/lib/brain/evolution/stages';
import { getPondCarve } from '@/lib/brain/nature/pondCarve';
import { getShoal } from '@/lib/brain/nature/pondShoal';

/** Beside the pond: this close to its centre (m). */
const INSPECT_M = 13;

/** Keeps the pond's readout up to date while the viewer is beside it. Draws nothing. */
export function PondLifeWatch() {
  const { camera } = useThree();
  useEffect(() => {
    const read = () => {
      const p = camera.position;
      const pose = getEarthPose();
      const alt = Math.hypot(p.x - pose.center[0], p.y - pose.center[1], p.z - pose.center[2]) - EARTH_RADIUS;
      const n = worldPosToLocalNormal([p.x, p.y, p.z], pose);
      const c = getPondCarve().center;
      const { fish, life } = getShoal();
      if (alt > 40 || EARTH_RADIUS * Math.hypot(n[0] - c[0], n[1] - c[1], n[2] - c[2]) > INSPECT_M || fish.length === 0) {
        setPondInspection(null);
        return;
      }
      const now = life.now;
      const mean = Array.from({ length: AXES }, (_, i) => fish.reduce((s, f) => s + f.derived[D_PHENO + i], 0) / fish.length);
      const { nearest, novel } = classify(mean);
      const t = getEarthPoseTime();
      const grown = fish.filter((f) => isAdult(f, now.spawn)).length;
      setPondInspection({
        stages: stagePath('fish'),
        species: speciesName(now.speciesId),
        generation: Math.max(...fish.map((f) => f.generation)),
        grown,
        fry: fish.length - grown,
        resemblance: novel ? `Novel, nearest to ${nearest.name}` : `Resembles ${nearest.name}`,
        nextSpawnMin: Math.max(1, Math.ceil((POND_GENESIS_S + (spawnAt(t) + 1) * SPAWN_SECONDS - t) / 60)),
      });
    };
    const timer = window.setInterval(read, 1000);
    return () => { window.clearInterval(timer); setPondInspection(null); };
  }, [camera]);
  return null;
}
