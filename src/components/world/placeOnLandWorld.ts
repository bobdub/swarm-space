import * as THREE from 'three';
import type { EarthPose } from '@/lib/brain/earth';
import { earthLocalPointToWorld } from '@/lib/brain/footing';
import { landWorldFrame, type LandWorldId } from '@/lib/world/landGrid';

const basis = new THREE.Matrix4();
const [x, y, z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const turn = new THREE.Quaternion();

/** Set a group down in the frame of a world, so what is in it stays on that world's ground as it turns. */
export function placeOnLandWorld(group: THREE.Object3D, world: LandWorldId, pose: EarthPose): void {
  const f = landWorldFrame(world, pose);
  group.position.set(...earthLocalPointToWorld(f.origin, pose));
  const [qx, qy, qz, qw] = pose.spinQuat;
  group.quaternion.set(qx, qy, qz, qw).multiply(
    turn.setFromRotationMatrix(basis.makeBasis(x.set(...f.x), y.set(...f.y), z.set(...f.z))),
  );
}
