import * as THREE from 'three';
import {
  SUN_SHADOW_DEPTH_BIAS,
  SUN_SHADOW_NORMAL_BIAS_M,
  shadowRoleFor,
} from '@/lib/brain/sunShadow';

/**
 * The three.js side of `lib/brain/sunShadow.ts`.
 *
 * Stock lit materials read the Sun's shadow map through three's own light
 * code once a mesh is marked (`markSunShadows`). Hand-written shaders (the
 * ground) read the very same map through `sunShadowUniforms` and
 * `SUN_SHADOW_GLSL`, so the ground, the water and every lit body agree on
 * one set of rays. `SunLight.tsx` owns the light and fills the uniforms.
 */

/** Shared by every hand-written shader that receives the Sun's shadow. */
export const sunShadowUniforms = {
  uSunShadowMap: { value: null as THREE.Texture | null },
  uSunShadowMatrix: { value: new THREE.Matrix4() },
  uSunShadowTexel: { value: 1 / 2048 },
  uSunShadowOn: { value: 0 },
};

/**
 * Fragment declarations and `float sunShadow(vec3 worldPos, vec3 worldNormal)`:
 * 1 where the Sun's ray arrives, 0 where something stood in its way.
 */
export const SUN_SHADOW_GLSL = /* glsl */ `
#include <packing>
uniform sampler2D uSunShadowMap;
uniform mat4 uSunShadowMatrix;
uniform float uSunShadowTexel;
uniform float uSunShadowOn;
float sunShadowTap(vec2 uv, float z) {
  return step(z, unpackRGBAToDepth(texture2D(uSunShadowMap, uv)));
}
float sunShadow(vec3 worldPos, vec3 worldNormal) {
  if (uSunShadowOn < 0.5) return 1.0;
  vec4 sc = uSunShadowMatrix * vec4(worldPos + worldNormal * ${SUN_SHADOW_NORMAL_BIAS_M.toFixed(3)}, 1.0);
  vec3 c = sc.xyz / sc.w;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0 || c.z < 0.0) return 1.0;
  float z = c.z - ${SUN_SHADOW_DEPTH_BIAS.toFixed(5)};
  float lit = 0.0;
  for (int i = -1; i <= 1; i++) {
    for (int j = -1; j <= 1; j++) {
      lit += sunShadowTap(c.xy + vec2(float(i), float(j)) * uSunShadowTexel, z);
    }
  }
  lit /= 9.0;
  // The traced box ends; let the shadow thin out toward its edge.
  float edge = min(min(c.x, 1.0 - c.x), min(c.y, 1.0 - c.y));
  return mix(1.0, lit, smoothstep(0.0, 0.06, edge));
}
`;

const seen = new WeakSet<THREE.Object3D>();

/**
 * Give every mesh not yet seen its role under the Sun. A role already
 * granted in the scene (`castShadow` / `receiveShadow` set by its author)
 * is kept. Returns how many meshes were newly marked.
 */
export function markSunShadows(root: THREE.Object3D): number {
  let marked = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || seen.has(mesh)) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (mats.length === 0 || mats.some((m) => !m)) return;
    seen.add(mesh);
    const geo = mesh.geometry;
    let radius = Infinity;
    if (geo) {
      if (!geo.boundingSphere) { try { geo.computeBoundingSphere(); } catch { /* keep Infinity */ } }
      const r = geo.boundingSphere?.radius;
      if (typeof r === 'number' && Number.isFinite(r)) radius = r;
    }
    const role = shadowRoleFor({
      materialTypes: mats.map((m) => m.type),
      seeThrough: mats.some((m) => m.transparent || m.opacity < 1 || m.depthWrite === false),
      radius,
      instanced: (mesh as unknown as THREE.InstancedMesh).isInstancedMesh === true,
      optedOut: mesh.userData?.sunShadow === false,
    });
    if (role.cast) mesh.castShadow = true;
    if (role.receive) mesh.receiveShadow = true;
    marked++;
  });
  return marked;
}
