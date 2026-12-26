import * as THREE from 'three';
import { EARTH_RADIUS, getEarthPose, quatRotate, worldPosToLocalNormal } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { POND_RIM_M } from '@/lib/brain/nature/pond';
import { getPondCarve } from '@/lib/brain/nature/pondCarve';
import { seaLevelAt } from '@/lib/brain/sea/seaSurface';
import { WATER_OPTICS_GLSL, MAX_DRY_PITS } from '@/lib/brain/sea/waterOptics';

/**
 * The three.js side of `lib/brain/sea/waterOptics.ts`. The ground shader
 * reads these uniforms itself. A body made of a stock material joins when
 * part of it is under the sea or the pond (`markSubmerged`): no body is listed.
 * Instanced meshes are not looked at; one that wants it calls `submerge` itself.
 */
export const underwaterUniforms = {
  uUwCenter: { value: new THREE.Vector3() },
  uUwLevel: { value: EARTH_RADIUS },
  uUwPond: { value: new THREE.Vector3(0, 1, 0) },
  uUwPondSize: { value: new THREE.Vector2(0, 0) },
  uUwPits: { value: Array.from({ length: MAX_DRY_PITS }, () => new THREE.Vector4(0, 1, 0, 0)) },
  /** Light entering the water at the viewer, for bodies the scene lights. */
  uUwLight: { value: new THREE.Vector3() },
};

/** Light of the scene's fill (hemisphere 0.45 + ambient 0.25). */
const SKY_FILL = 0.7;
const colour = new THREE.Color();

/** Set the water's light and level for this frame. */
export function updateUnderwater(
  camera: THREE.Vector3,
  ray: { intensity: number; color: readonly number[]; toSource: readonly number[] },
): void {
  const pose = getEarthPose();
  const c = pose.center;
  const centre = underwaterUniforms.uUwCenter.value.set(c[0], c[1], c[2]);
  const n = worldPosToLocalNormal([camera.x, camera.y, camera.z]);
  underwaterUniforms.uUwLevel.value = EARTH_RADIUS + seaLevelAt(n);
  const pond = getPondCarve();
  underwaterUniforms.uUwPond.value.set(...quatRotate(pose.spinQuat, pond.center));
  underwaterUniforms.uUwPondSize.value.set(EARTH_RADIUS + pond.level, POND_RIM_M);
  const rx = camera.x - centre.x, ry = camera.y - centre.y, rz = camera.z - centre.z;
  const s = ray.toSource;
  const height = Math.max(0, (rx * s[0] + ry * s[1] + rz * s[2]) / (Math.hypot(rx, ry, rz) || 1));
  colour.setRGB(ray.color[0], ray.color[1], ray.color[2], THREE.SRGBColorSpace);
  const direct = ray.intensity * height;
  underwaterUniforms.uUwLight.value
    .set(colour.r * direct + SKY_FILL, colour.g * direct + SKY_FILL, colour.b * direct + SKY_FILL)
    .divideScalar(Math.PI);
}

const STOCK = new Set([
  'MeshBasicMaterial', 'MeshLambertMaterial', 'MeshPhongMaterial',
  'MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshToonMaterial',
]);
const joined = new WeakSet<THREE.Material>();

/** Teach a stock material the light under water. Above the sea it draws as before. */
export function submerge(mat: THREE.Material): void {
  if (joined.has(mat)) return;
  joined.add(mat);
  const compile = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (shader, renderer) => {
    compile.call(mat, shader, renderer);
    Object.assign(shader.uniforms, underwaterUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uUwCenter;
        varying vec3 vUwPos;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 uwAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          uwAt = instanceMatrix * uwAt;
        #endif
        vUwPos = (modelMatrix * uwAt).xyz - uUwCenter;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vUwPos;
        uniform vec3 uUwLight;
        ${WATER_OPTICS_GLSL}`)
      .replace('#include <opaque_fragment>', `{
          float uwD = uwDepth(vUwPos);
          if (uwD > 0.0) outgoingLight = uwSeen(outgoingLight * uwLeft(uwD), uUwLight, vUwPos, cameraPosition - uUwCenter, uwD);
        }
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `${key}|underwater`;
  mat.needsUpdate = true;
}

/** Bodies farther off than this are not looked at (m). */
const REACH_M = 150;
const sphere = new THREE.Sphere();
const pondCentre = new THREE.Vector3();

/** Let every nearby body that reaches into the sea or the pond join. Returns how many materials did. */
export function markSubmerged(root: THREE.Object3D, camera: THREE.Vector3): number {
  const centre = underwaterUniforms.uUwCenter.value;
  const level = underwaterUniforms.uUwLevel.value;
  const pondSize = underwaterUniforms.uUwPondSize.value;
  pondCentre.copy(underwaterUniforms.uUwPond.value).multiplyScalar(pondSize.x).add(centre);
  let count = 0;
  root.traverseVisible((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh) return;
    const fresh = (Array.isArray(mesh.material) ? mesh.material : [mesh.material])
      .filter((m) => m && STOCK.has(m.type) && !joined.has(m));
    const bounds = mesh.geometry?.boundingSphere;
    if (fresh.length === 0 || !bounds) return;
    sphere.copy(bounds).applyMatrix4(mesh.matrixWorld);
    if (sphere.center.distanceTo(camera) - sphere.radius > REACH_M) return;
    const p = sphere.center;
    const low = p.distanceTo(centre) - sphere.radius;
    const inPond = low < pondSize.x && p.distanceTo(pondCentre) < pondSize.y + sphere.radius;
    if (!inPond) {
      if (low > level) return;
      // Below sea level inland (a cellar, the crater) there is no water.
      if (groundElevationAt(worldPosToLocalNormal([p.x, p.y, p.z])) >= 0) return;
    }
    fresh.forEach(submerge);
    count += fresh.length;
  });
  return count;
}
