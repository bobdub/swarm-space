import * as THREE from 'three';

/** Nobody and nothing that lives on the island of Ember's Brew can be seen from here on (m, from its middle): it is at most 900 m to its end, and people show from 220 m. */
const FAR_M = 1300;
const eye = new THREE.Vector3(), middle = new THREE.Vector3();

/** Is the viewer far from the island? `isle` is the group at its middle. Then who lives there need not be worked out at all. */
export const farFromEmber = (camera: THREE.Camera, isle: THREE.Object3D | null): boolean =>
  !!isle && eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(middle.setFromMatrixPosition(isle.matrixWorld)) > FAR_M;
