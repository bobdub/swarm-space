import * as THREE from 'three';
import { SEA_SWELL_GLSL, SEA_TIDE_GLSL } from '@/lib/brain/sea/seaSurface';
import { FRESH_WATER } from '@/lib/brain/sea/waterReflection';
import { EARTH_RADIUS } from '@/lib/brain/earth';
import { PIT_HOLE_GLSL, pitHoleUniforms } from '@/components/world/pitHoleBinding';
import { pondMirrorOn } from './waterMirrorBinding';
import { bindWaterReflection } from './waterReflectionBinding';

/** Visual slope gain on the swell normals: real 10 cm swells barely tilt
 *  the surface, so the glints are drawn a few times steeper than the
 *  heights (heights, and the tide, are drawn true). */
const SWELL_SLOPE_GAIN = 4;

/**
 * The see-through sea: Phong (so its highlight is the glint of the celestial
 * ray, the Sun's by day and the Moon's by night), with the shared tide lifting
 * its vertices and the swell tilting its normals. Everything comes from
 * `sea/seaSurface.ts` on the shared clock, so every peer sees one sea and
 * swimmers and hulls float on the same tide the water is drawn at.
 *
 * What the surface reflects (the scene nearby and the sky, by Fresnel's law) is the standalone
 * `lib/brain/sea/waterReflection.ts`, bound here in one call; this file
 * only hands it the swell normal (`seaLocalNormal`). The surface has no
 * colour of its own: light it does not reflect goes in, and the seabed and
 * the bodies below carry the water's colour and the shadows
 * (`lib/brain/sea/waterOptics.ts`). Being Phong, the surface still loses the
 * ray's glint wherever the ray was blocked, by day or by night.
 *
 * `pond` makes the village pond's surface instead: fresh water, no tide,
 * and its own share of the mirror picture. Its ripples are the same trains
 * at a much smaller `uSea`, because no wind has room to raise a swell there.
 */
export function makeSeaMaterial({ pond = false }: { pond?: boolean } = {}) {
  const uniforms = {
    uTideMoon: { value: new THREE.Vector3(0, 1, 0) },
    uTideSun: { value: new THREE.Vector3(1, 0, 0) },
    uSwellPhase: { value: new THREE.Vector3() },
    uSea: { value: 1 },
    uSlopeGain: { value: SWELL_SLOPE_GAIN },
  };
  const reflection = pond ? bindWaterReflection(FRESH_WATER, pondMirrorOn) : bindWaterReflection();
  const mat = new THREE.MeshPhongMaterial({
    color: 0x000000,
    transparent: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    shininess: 80,
    depthWrite: false,
  });
  // Still water as a plain colour and how much it covers, for a browser that can't run the shader (lib/brain/soft). The sea has
  // its colour from the ground's own drawing there.
  if (pond) mat.userData.softWater = [0.012, 0.075, 0.12, 0.75];
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, reflection.uniforms, pitHoleUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        ${SEA_TIDE_GLSL}
        varying vec3 vSeaLocal;
        varying float vSeaDist;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSeaLocal = position;
        ${pond ? '' : 'transformed += normalize(position) * seaTide(normalize(position));'}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vSeaDist = length((modelMatrix * vec4(transformed, 1.0)).xyz - cameraPosition);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${SEA_SWELL_GLSL}
        uniform float uSlopeGain;
        uniform mat3 normalMatrix;
        ${pond ? '' : PIT_HOLE_GLSL}
        varying vec3 vSeaLocal;
        varying float vSeaDist;
        vec3 seaLocalNormal;
        vec3 seaTrueNormal;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 seaN = normalize(vSeaLocal);
          // A hole dug below sea level stays dry (salt marks are too small to cut).
          ${pond ? '' : `if (inPitHole(seaN, ${EARTH_RADIUS.toFixed(1)}, 0.6)) discard;`}
          vec3 seaG = seaSwellSlope(seaN, vSeaDist);
          seaTrueNormal = normalize(seaN - seaG);
          seaLocalNormal = normalize(seaN - seaG * uSlopeGain);
          normal = normalize(normalMatrix * seaLocalNormal);
        }`);
    reflection.patch(shader);
  };
  // The two shaders differ, and three tells programs apart by this key.
  mat.customProgramCacheKey = () => (pond ? 'pond-surface' : 'sea-surface');
  return { mat, uniforms, onBeforeRender: reflection.onBeforeRender };
}
