/**
 * MoonBody — the Moon, from a disc in the night sky to ground under your feet.
 *
 * The same shape as the physics stands on (`lib/brain/moon.ts`): close by, the
 * very triangles; far off, a coarser cut of them. It turns to keep one face to
 * the Earth. Its shader lights it by the Sun, with what the Earth's shadow and
 * The Raven's take away.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { lunarEclipse } from '@/lib/brain/celestialRay';
import { COSMO_COMPOUNDS, hexToRgb01 } from '@/lib/brain/cosmoChemistry';
import { getEarthPose } from '@/lib/brain/earth';
import { globeGeometry } from '@/lib/brain/globeGeometry';
import { MOON_GLOBE, moonAxes } from '@/lib/brain/moon';
import { strataGlsl } from '@/lib/world/planetMinerals';
import { ShapedGround } from './ShapedGround';
import { SUN_SHADOW_GLSL, sunShadowUniforms } from './sunShadowBinding';

/** The ground is drawn whole within this distance of the Moon's middle (m), and coarser past the second. */
const NEAR_M = 2600;
const FAR_M = 2900;
/** The coarse cut keeps one corner in this many. */
const COARSE = 5;

const vertexShader = /* glsl */ `
  attribute vec3 natural;
  varying vec3 vNatural;
  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  void main() {
    vLocal = position;
    vNatural = natural;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vNatural;
  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  uniform vec3 uSunPos;
  uniform vec3 uRegolith;
  uniform vec3 uEarthPos;
  uniform float uEclipse;
  ${SUN_SHADOW_GLSL}
  float hash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i+vec3(0,0,0)),hash(i+vec3(1,0,0)),u.x),
          mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),u.x),u.y),
      mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),u.x),
          mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),u.x),u.y),u.z);
  }
  ${strataGlsl('moon')}
  void main() {
    vec3 n = normalize(vLocal);
    float far = length(vWorldPos - cameraPosition);
    // Dark seas and pale highlands, seen from home.
    float shade = noise(n * 6.0 + 7.0) * 0.6 + noise(n * 18.0 + 3.0) * 0.3 + noise(n * 40.0) * 0.1;
    // Dust and small stones, only as near as an eye could tell them apart.
    float dust = noise(vLocal * 0.6) * 0.5 + noise(vLocal * 2.3) * 0.5;
    shade += (dust - 0.5) * 0.35 * (1.0 - smoothstep(60.0, 260.0, far));
    float grit = noise(vLocal * 9.0) * 0.6 + noise(vLocal * 31.0) * 0.4;
    shade += (grit - 0.5) * 0.4 * (1.0 - smoothstep(6.0, 34.0, far));
    vec3 base = mix(uRegolith * 0.55, uRegolith * 1.10, clamp(shade, 0.0, 1.0));
    // The wall of a mine shows the layers it goes through.
    base = strata(base, length(vNatural) - length(vLocal), vLocal);
    vec3 N = normalize(vNormalW);
    float diff = max(dot(N, normalize(uSunPos - vWorldPos)), 0.0) * (1.0 - uEclipse);
    if (diff > 0.0 && far < 200.0) diff *= sunShadow(vWorldPos, N);
    // The Earth is a great lamp in this sky: its light fills the lunar night.
    float earthshine = max(dot(N, normalize(uEarthPos - vWorldPos)), 0.0);
    // In Earth's shadow the Moon keeps a dim copper glow: sunlight
    // bent and reddened through Earth's air.
    vec3 col = base * (0.12 + diff) + base * vec3(0.05, 0.08, 0.13) * earthshine + base * vec3(0.35, 0.12, 0.05) * uEclipse;
    gl_FragColor = vec4(col, 1.0);
  }
`;

/** Mounted inside the Earth's group, whose origin is the Earth's centre and whose axes are the world's. */
export function MoonBody() {
  const group = useRef<THREE.Group>(null);
  const [near, setNear] = useState(false);
  const geometry = useMemo(() => globeGeometry(MOON_GLOBE, near ? 1 : COARSE), [near]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const uniforms = useMemo(() => ({
    ...sunShadowUniforms,
    uSunPos: { value: new THREE.Vector3() },
    uEarthPos: { value: new THREE.Vector3() },
    // 1 while Earth's shadow covers the Moon: the same eclipse that takes
    // moonlight off the ground (celestialRay.ts).
    uEclipse: { value: 0 },
    // Lunar regolith compound colour: Si/O/Fe/Mg/Al/Ca blend.
    uRegolith: { value: new THREE.Vector3(...hexToRgb01(COSMO_COMPOUNDS.moon.color)) },
  }), []);
  const material = useMemo(() => {
    const made = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader });
    // The shader's two shades of regolith, for a browser that can't run it (lib/brain/soft).
    const grey = hexToRgb01(COSMO_COMPOUNDS.moon.color);
    made.userData.softGlobe = { dark: grey.map((c) => c * 0.55), light: grey.map((c) => c * 1.1) };
    return made;
  }, [uniforms]);
  useEffect(() => () => material.dispose(), [material]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3() }), []);

  useFrame(({ camera }) => {
    const g = group.current;
    if (!g) return;
    const pose = getEarthPose();
    uniforms.uSunPos.value.set(...pose.sun);
    uniforms.uEarthPos.value.set(...pose.center);
    uniforms.uEclipse.value = lunarEclipse(pose);
    g.position.set(pose.moon[0] - pose.center[0], pose.moon[1] - pose.center[1], pose.moon[2] - pose.center[2]);
    const { x, y, z } = moonAxes(pose);
    g.quaternion.setFromRotationMatrix(tmp.m.makeBasis(tmp.a.set(...x), tmp.b.set(...y), tmp.c.set(...z)));
    const far = Math.hypot(camera.position.x - pose.moon[0], camera.position.y - pose.moon[1], camera.position.z - pose.moon[2]);
    if (near ? far > FAR_M : far < NEAR_M) setNear(!near);
  });

  return (
    <group ref={group} name="moon">
      <mesh geometry={geometry} material={material} />
      {near && <ShapedGround globe={MOON_GLOBE} ground={geometry} material={material} />}
      {/* Moonlight is not a light of its own here: it is the celestial
          ray (CelestialLight.tsx) carrying sunlight off the regolith. */}
    </group>
  );
}
