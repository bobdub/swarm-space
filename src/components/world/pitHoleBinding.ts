/**
 * pitHoleBinding — the openings cut in the ground (and the sea surface) over
 * dug holes. A fixed-size list, filled each frame by `CarvedCellsLayer` with
 * the holes nearest the camera.
 */
import * as THREE from 'three';

export const MAX_PIT_HOLES = 16;

/** Earth-local unit normal and radius (m) of each opening; radius 0 is an empty slot. */
export const pitHoleUniforms = {
  uPitHoles: { value: Array.from({ length: MAX_PIT_HOLES }, () => new THREE.Vector4(0, 1, 0, 0)) },
};

/** `inPitHole(n, r, minRadius)`: is Earth-local direction `n`, `r` metres out, inside an opening that wide? */
export const PIT_HOLE_GLSL = /* glsl */ `
uniform vec4 uPitHoles[${MAX_PIT_HOLES}];
bool inPitHole(vec3 n, float r, float minRadius) {
  for (int i = 0; i < ${MAX_PIT_HOLES}; i++) {
    vec4 h = uPitHoles[i];
    if (h.w > minRadius && distance(n, h.xyz) * r < h.w) return true;
  }
  return false;
}
`;
