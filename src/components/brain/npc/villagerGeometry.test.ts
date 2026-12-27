import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildNpcBodyGraph } from '@/lib/brain/npc/npcBody';
import { seedFromString } from '@/lib/brain/npc/personalitySeed';
import { INITIAL_NPCS } from '@/lib/brain/npc/seedCommunity';
import { villagerPlan } from '@/lib/brain/npc/rig/bodyPlan';
import { jointCount } from '@/lib/brain/npc/rig/pose';
import { restJoints, villagerGeometry } from './villagerGeometry';

describe('villagerGeometry', () => {
  it.each([...INITIAL_NPCS, { name: 'AriaBren-abc1', sex: 'female' as const, baseString: 'x' }])('models $name whole, standing on the ground', ({ name, sex, baseString }) => {
    const seed = seedFromString(baseString);
    const plan = villagerPlan({ id: name, name, sex, seed, ageYears: 1, body: buildNpcBodyGraph(seed) });
    const g = villagerGeometry(plan);
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    expect(min.y).toBeGreaterThan(-0.005);
    expect(min.y).toBeLessThan(0.01);
    expect(max.y).toBeGreaterThan(plan.headY + plan.headR * 0.8);
    // Still one light mesh.
    expect(g.getAttribute('position').count).toBeLessThan(8000);

    const joints = g.getAttribute('skinIndex');
    const shares = g.getAttribute('skinWeight');
    for (let i = 0; i < joints.count; i++) {
      if (Math.max(joints.getX(i), joints.getY(i)) >= jointCount(plan)) throw new Error(`joint of vertex ${i}`);
      if (Math.abs(shares.getX(i) + shares.getY(i) - 1) > 1e-6) throw new Error(`shares of vertex ${i}`);
    }
    expect(restJoints(plan)).toHaveLength(jointCount(plan));
    // Faces look outward: the signed volume is positive.
    const p = g.getAttribute('position');
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let volume = 0;
    const corner = g.index!;
    const at = (v: THREE.Vector3, i: number) => v.fromBufferAttribute(p, corner.getX(i));
    for (let i = 0; i < corner.count; i += 3) volume += at(a, i).dot(at(b, i + 1).cross(at(c, i + 2)));
    expect(volume).toBeGreaterThan(0);
    g.dispose();
  });
});
