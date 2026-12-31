/**
 * PlanetBodies — Cindra, Verdane and Nivara, from a point of light to ground
 * under your feet. Like the Moon (`MoonBody.tsx`) each is drawn as the shape
 * the physics stands on (`lib/brain/planets.ts`): close by the very triangles,
 * far off a coarser cut. What they are made of is in the shader: Cindra's
 * cracks still glow (and burn: `lib/brain/cindraLava.ts`), Verdane is banded copper-green, Nivara is blue ice.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { SoftGlobe } from '@/lib/brain/soft/softRenderer';
import { getEarthPose, getEarthPoseTime } from '@/lib/brain/earth';
import { CINDRA_VEIN_GLSL } from '@/lib/brain/cindraLava';
import { globeGeometry } from '@/lib/brain/globeGeometry';
import { PLANETS, PLANET_IDS, planetPose, type PlanetId } from '@/lib/brain/planets';
import { strataGlsl } from '@/lib/world/planetMinerals';
import { PlanetPools } from './PlanetPools';
import { ShapedGround } from './ShapedGround';
import { SUN_SHADOW_GLSL, sunShadowUniforms } from './sunShadowBinding';

/** The ground is drawn whole within this distance of its mean surface (m), and coarser past the second. */
const NEAR_M = 2400;
const FAR_M = 2700;
/** The coarse cut keeps one corner in this many. */
const COARSE = 5;

const vertexShader = /* glsl */ `
  attribute vec3 natural;
  varying vec3 vNatural;
  varying vec3 vLocal;
  varying vec3 vNormalL;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec3 vToEye;
  void main() {
    vLocal = position;
    vNatural = natural;
    vNormalL = normal;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    // Through one matrix: so far from the middle of the world two would shake.
    vec4 eye = modelViewMatrix * vec4(position, 1.0);
    vToEye = -eye.xyz;
    gl_Position = projectionMatrix * eye;
  }
`;

const head = /* glsl */ `
  varying vec3 vNatural;
  varying vec3 vLocal;
  varying vec3 vNormalL;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec3 vToEye;
  uniform vec3 uToSun;
  uniform float uRadius;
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
  float crack(vec3 p, float width) { return 1.0 - smoothstep(0.0, width, abs(noise(p) - 0.5)); }
`;

/** Each gives `base` (its colour), `glow` (its own light) and `air` (the haze at its edge). `h` is the height (m), `flatness` 1 on level ground, `near` 1 close by. */
const SURFACE: Record<PlanetId, string> = {
  cindra: /* glsl */ `
    float ash = noise(n * 5.0) * 0.6 + noise(n * 19.0) * 0.4;
    base = mix(vec3(0.17, 0.13, 0.14), vec3(0.54, 0.32, 0.24), ash);
    base = mix(base, vec3(0.66, 0.36, 0.22), smoothstep(12.0, 30.0, h) * 0.7);
    float vein = cindraVein(vNatural, n);
    float fine = crack(vLocal / 9.0, 0.05) * near;
    float ember = vein * (0.55 + 0.45 * noise(vLocal / 5.0)) + vein * fine;
    glow = vec3(1.0, 0.27, 0.05) * ember * 0.9 * flatness;
    air = vec3(0.55, 0.20, 0.10);
  `,
  verdane: /* glsl */ `
    float band = 0.5 + 0.5 * sin(h * 1.4 + noise(n * 30.0) * 2.0);
    vec3 verdigris = mix(vec3(0.14, 0.42, 0.36), vec3(0.30, 0.58, 0.46), noise(n * 9.0));
    vec3 cliff = mix(vec3(0.42, 0.22, 0.12), vec3(0.62, 0.36, 0.20), band);
    base = mix(cliff, verdigris, smoothstep(0.90, 0.985, flatness));
    base = mix(base, vec3(0.62, 0.60, 0.42), smoothstep(-8.0, -17.0, h) * 0.75);
    air = vec3(0.25, 0.60, 0.48);
  `,
  nivara: /* glsl */ `
    float frost = noise(n * 6.0) * 0.6 + noise(n * 24.0) * 0.4;
    base = mix(vec3(0.42, 0.60, 0.76), vec3(0.86, 0.93, 0.98), smoothstep(0.2, 0.75, frost));
    base = mix(base, vec3(0.10, 0.30, 0.52), smoothstep(-0.5, -5.0, h) * 0.85);
    base = mix(base, vec3(0.30, 0.50, 0.70), crack(vLocal / 60.0, 0.03) * 0.6);
    air = vec3(0.45, 0.68, 0.95);
  `,
};

/** The two ends of each surface above, for a browser that can't run the shader (lib/brain/soft). */
const PLAIN: Record<PlanetId, SoftGlobe> = {
  cindra: { dark: [0.17, 0.13, 0.14], light: [0.54, 0.32, 0.24] },
  verdane: { dark: [0.14, 0.42, 0.36], light: [0.46, 0.5, 0.36] },
  nivara: { dark: [0.42, 0.6, 0.76], light: [0.86, 0.93, 0.98] },
};

const fragmentShader = (id: PlanetId) => /* glsl */ `
  ${head}
  ${id === 'cindra' ? CINDRA_VEIN_GLSL : ''}
  ${strataGlsl(id)}
  void main() {
    vec3 n = normalize(vLocal);
    float h = length(vLocal) - uRadius;
    float far = length(vToEye);
    float near = 1.0 - smoothstep(60.0, 300.0, far);
    float flatness = clamp(dot(normalize(vNormalL), n), 0.0, 1.0);
    vec3 base; vec3 glow = vec3(0.0); vec3 air;
    ${SURFACE[id]}
    // The wall of a mine shows the layers it goes through.
    base = strata(base, length(vNatural) - length(vLocal), vLocal);
    // Dust and grit, only as near as an eye could tell them apart.
    float dust = noise(vLocal * 0.6) * 0.5 + noise(vLocal * 2.3) * 0.5;
    float grit = noise(vLocal * 9.0) * 0.6 + noise(vLocal * 31.0) * 0.4;
    base *= 1.0 + (dust - 0.5) * 0.5 * near + (grit - 0.5) * 0.6 * (1.0 - smoothstep(6.0, 34.0, far));
    vec3 N = normalize(vNormalW);
    float sun = dot(N, uToSun);
    float diff = max(sun, 0.0);
    if (diff > 0.0 && far < 200.0) diff *= sunShadow(vWorldPos, N);
    vec3 col = base * (0.14 + 1.15 * diff) + glow;
    // A breath of air, seen only edge-on and from outside, on the side that has day.
    float up = dot(normalize(mat3(viewMatrix) * N), normalize(vToEye));
    col += air * pow(1.0 - clamp(up, 0.0, 1.0), 3.0) * smoothstep(-0.2, 0.5, sun) * smoothstep(300.0, 1200.0, far) * 0.6;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function PlanetBody({ id }: { id: PlanetId }) {
  const planet = PLANETS[id];
  const group = useRef<THREE.Group>(null);
  const [near, setNear] = useState(false);
  const geometry = useMemo(() => globeGeometry(planet.globe, near ? 1 : COARSE), [planet, near]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const uniforms = useMemo(() => ({ ...sunShadowUniforms, uToSun: { value: new THREE.Vector3() }, uRadius: { value: planet.radius } }), [planet]);
  const pools = useMemo(() => ({ toSun: { value: new THREE.Vector3() }, time: { value: 0 } }), []);
  const material = useMemo(() => {
    const made = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader: fragmentShader(id) });
    made.userData.softGlobe = PLAIN[id];
    return made;
  }, [uniforms, id]);
  useEffect(() => () => material.dispose(), [material]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3() }), []);

  useFrame(({ camera }) => {
    const g = group.current;
    if (!g) return;
    const pose = getEarthPose();
    const { at, x, y, z } = planetPose(id, pose);
    uniforms.uToSun.value.set(pose.sun[0] - at[0], pose.sun[1] - at[1], pose.sun[2] - at[2]).normalize();
    g.position.set(at[0] - pose.center[0], at[1] - pose.center[1], at[2] - pose.center[2]);
    g.quaternion.setFromRotationMatrix(tmp.m.makeBasis(tmp.a.set(...x), tmp.b.set(...y), tmp.c.set(...z)));
    if (near) {
      pools.toSun.value.copy(uniforms.uToSun.value).applyQuaternion(tmp.q.copy(g.quaternion).invert());
      // Short enough for a shader's numbers; the jump comes once in a few hours.
      pools.time.value = getEarthPoseTime() % 10_000;
    }
    const far = Math.hypot(camera.position.x - at[0], camera.position.y - at[1], camera.position.z - at[2]) - planet.radius;
    if (near ? far > FAR_M : far < NEAR_M) setNear(!near);
  });

  return (
    <group ref={group} name={id}>
      <mesh geometry={geometry} material={material} />
      {near && <ShapedGround globe={planet.globe} ground={geometry} material={material} />}
      {near && <PlanetPools id={id} {...pools} />}
    </group>
  );
}

/** Mounted inside the Earth's group, whose origin is the Earth's centre and whose axes are the world's. */
export function PlanetBodies() {
  return <>{PLANET_IDS.map((id) => <PlanetBody key={id} id={id} />)}</>;
}
