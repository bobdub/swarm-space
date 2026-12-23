import * as THREE from 'three';
import { getEarthPose } from '@/lib/brain/earth';
import { skyCadenceAt } from '@/lib/brain/skyCadence';
import { COSMO_COMPOUNDS, hexToRgb01 } from '@/lib/brain/cosmoChemistry';
import {
  SEA_WATER,
  WATER_REFLECTION_GLSL,
  mediumR0,
  type ReflectiveMedium,
} from '@/lib/brain/sea/waterReflection';
import { waterMirrorUniforms } from './waterMirrorBinding';

/**
 * The one place the sea material meets `waterReflection.ts`: the uniforms,
 * the two shader patches, and the per-draw update of where the eye and the
 * Sun are. The host shader must provide `vec3 seaLocalNormal` (Earth-local
 * swell normal as drawn), `vec3 seaTrueNormal` (at its real slope) and `varying float vSeaDist`. No scene object is listed
 * here: what stands in the Sun's light reaches the water as its shadow,
 * through the scene's own light, and what stands over the water reaches
 * it through the mirrored view (`WaterMirrorPass.tsx`).
 */

interface ShaderLike { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string }

/** `mirrorOn` is this surface's own share of the mirror picture (0..1). */
export function bindWaterReflection(
  medium: ReflectiveMedium = SEA_WATER,
  mirrorOn: THREE.IUniform<number> = waterMirrorUniforms.uWmOn,
) {
  const uniforms = {
    ...waterMirrorUniforms,
    uWmOn: mirrorOn,
    uWrCam: { value: new THREE.Vector3(0, 1e6, 0) },
    uWrR0: { value: mediumR0(medium) },
    uWrTint: { value: new THREE.Vector3(...medium.tint) },
    uWrAir: { value: 1 },
    uWrSun: { value: new THREE.Vector3(0, 1, 0) },
    uWrSkyTint: { value: new THREE.Vector3(...hexToRgb01(COSMO_COMPOUNDS.atmosphere.color)) },
    uWrDaylight: { value: 1 },
    uWrTwilight: { value: 0 },
  };

  function patch(shader: ShaderLike): void {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWrPos;`)
      .replace('#include <project_vertex>', `vWrPos = transformed;
        #include <project_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWrPos;
        ${WATER_REFLECTION_GLSL}`)
      .replace('#include <opaque_fragment>', `
        // The surface only reflects: Fresnel's share of the ray's light, and
        // the celestial ray's glint, which a shadow has already removed.
        // The rest of the light goes in, and what lies below answers for it
        // (waterOptics.ts), so nothing else is drawn here.
        vec4 wr = waterReflection(vWrPos, seaLocalNormal, seaTrueNormal, vSeaDist);
        vec3 wrGlint = reflectedLight.directSpecular;
        outgoingLight = wr.rgb;
        diffuseColor.a = 1.0;
        #include <opaque_fragment>`)
      .replace('#include <fog_fragment>', `#include <fog_fragment>
        #if defined( TONE_MAPPING )
          wrGlint = toneMapping(wrGlint);
        #endif
        wrGlint = linearToOutputTexel(vec4(wrGlint, 1.0)).rgb;
        #ifdef USE_FOG
          wrGlint *= 1.0 - fogFactor;
        #endif
        // Weighted for a One / OneMinusSrcAlpha blend: the glint adds. This
        // comes after the fog, or fog would add in full where nothing is
        // reflected (the whole sea, from orbit).
        gl_FragColor = vec4(gl_FragColor.rgb * wr.a + wrGlint, wr.a);`);
  }

  const camWorld = new THREE.Vector3();
  const tmp = new THREE.Vector3();

  function onBeforeRender(this: THREE.Object3D, _r: unknown, _s: unknown, camera: THREE.Camera): void {
    const cam = uniforms.uWrCam.value;
    camWorld.setFromMatrixPosition(camera.matrixWorld);
    this.worldToLocal(cam.copy(camWorld));

    const pose = getEarthPose();
    const cadence = skyCadenceAt([camWorld.x, camWorld.y, camWorld.z], pose);
    uniforms.uWrDaylight.value = cadence.daylight;
    uniforms.uWrTwilight.value = cadence.twilight;
    // From orbit the sea keeps its own colour: no sky rim round the planet.
    uniforms.uWrAir.value = 1 - cadence.spaceMix;
    this.worldToLocal(tmp.set(pose.sun[0], pose.sun[1], pose.sun[2]));
    uniforms.uWrSun.value.copy(tmp.sub(cam).normalize());
  }

  return { uniforms, patch, onBeforeRender };
}
