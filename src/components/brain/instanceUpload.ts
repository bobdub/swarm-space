import type * as THREE from 'three';

/** Send only the first `count` items of a buffer to the graphics card, not all it has room for. */
export function sendUsed(attribute: THREE.InstancedBufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  if (count === 0) return;
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

/** Draw the first `count` instances of a mesh, as just written. */
export function sendInstances(mesh: THREE.InstancedMesh, count: number): void {
  mesh.count = count;
  sendUsed(mesh.instanceMatrix, count);
  if (mesh.instanceColor) sendUsed(mesh.instanceColor, count);
}
