/**
 * FarWorlds — the worlds too far off for the camera to draw as they are
 * (`PlanetBodies.tsx`, `MoonBody.tsx`, `EarthBody.tsx`): each a point of light
 * on its true bearing, growing into a small lit disc as you come near, until
 * the world itself takes over. Out in space the Sun is drawn too.
 */
import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { EARTH_RADIUS, MOON_RADIUS, getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { PLANETS, PLANET_IDS } from '@/lib/brain/planets';
import { skyCadenceAt } from '@/lib/brain/skyCadence';

/** A world farther off than this (m) is a point; the camera sees to 160 km. */
const FAR_M = 150_000;
/** As wide in the Earth's sky as the real Sun. */
const SUN_RADIUS = 113_000;
/** A point is never smaller than this (CSS pixels). */
const LEAST_PX = 5;
/** The Sun's glare reaches this many times its own width, and at least so far across (CSS pixels). */
const GLARE = 9;
const GLARE_PX = 46;
const COLOURS = ['#fff3d6', '#7fb2ea', '#cfcac2', '#e08a5c', '#74c2a0', '#a9d0f5'];
const RADII = [SUN_RADIUS, EARTH_RADIUS, MOON_RADIUS, ...PLANET_IDS.map((id) => PLANETS[id].radius)];

const vertexShader = /* glsl */ `
  attribute float size;
  attribute float bright;
  attribute vec3 tint;
  attribute vec3 toSun;
  varying float vBright;
  varying vec3 vTint;
  varying vec3 vSun;
  void main() {
    vBright = bright;
    vTint = tint;
    vSun = mat3(viewMatrix) * toSun;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
    gl_PointSize = size;
  }
`;
const fragmentShader = /* glsl */ `
  varying float vBright;
  varying vec3 vTint;
  varying vec3 vSun;
  void main() {
    vec2 p = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) * 2.0 - 1.0;
    float r = length(p);
    if (r >= 1.0 || vBright <= 0.001) discard;
    // The Sun has no other to light it: a white disc in its own glare.
    if (dot(vSun, vSun) < 0.5) {
      float glare = pow(1.0 - r, 3.0) * 0.55 + (1.0 - smoothstep(${(1 / GLARE).toFixed(3)}, ${(1.5 / GLARE).toFixed(3)}, r));
      gl_FragColor = vec4(mix(vTint, vec3(1.0), clamp(glare, 0.0, 1.0)), min(glare, 1.0) * vBright);
      return;
    }
    float lit = 0.3 + 0.7 * max(dot(vec3(p, sqrt(1.0 - r * r)), vSun), 0.0);
    gl_FragColor = vec4(vTint * lit, vBright * (1.0 - smoothstep(0.8, 1.0, r)));
  }
`;

export function FarWorlds() {
  const { geometry, material, set } = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    const set = (name: string, width: number) => {
      const a = new THREE.BufferAttribute(new Float32Array(RADII.length * width), width);
      geometry.setAttribute(name, a);
      return a;
    };
    const attributes = { position: set('position', 3), toSun: set('toSun', 3), size: set('size', 1), bright: set('bright', 1) };
    const tint = set('tint', 3);
    COLOURS.forEach((c, i) => { const { r, g, b } = new THREE.Color(c); tint.setXYZ(i, r, g, b); });
    return {
      geometry, set: attributes,
      material: new THREE.ShaderMaterial({ vertexShader, fragmentShader, transparent: true, depthWrite: false }),
    };
  }, []);

  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);

  useFrame(({ camera, gl, size }) => {
    const pose = getEarthPose();
    const eye = camera.position.toArray() as Vec3;
    const { starOpacity, spaceMix } = skyCadenceAt(eye, pose);
    const ratio = gl.getPixelRatio();
    /** Pixels to a radian in the middle of the view. */
    const perRad = (size.height * ratio) / (2 * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov ?? 60) / 2));
    [pose.sun, pose.center, pose.moon, ...pose.planets].forEach((at, i) => {
      const d: Vec3 = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]];
      const far = Math.hypot(...d);
      set.position.setXYZ(i, eye[0] + (d[0] / far) * FAR_M, eye[1] + (d[1] / far) * FAR_M, eye[2] + (d[2] / far) * FAR_M);
      const wide = ((2 * RADII[i]) / far) * perRad;
      set.size.setX(i, i ? Math.max(LEAST_PX * ratio, wide) : Math.max(GLARE_PX * ratio, wide * GLARE));
      set.bright.setX(i, i === 0 ? spaceMix : far > FAR_M ? starOpacity : 0);
      const s: Vec3 = [pose.sun[0] - at[0], pose.sun[1] - at[1], pose.sun[2] - at[2]];
      const l = i ? Math.hypot(...s) : 1;
      set.toSun.setXYZ(i, s[0] / l, s[1] / l, s[2] / l);
    });
    for (const a of Object.values(set)) a.needsUpdate = true;
  });

  return <points name="far-worlds" geometry={geometry} material={material} frustumCulled={false} renderOrder={-1} />;
}
