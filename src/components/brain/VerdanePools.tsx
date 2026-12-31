/**
 * The water of Verdane's pools (`lib/brain/verdanePools.ts`), drawn in the
 * planet's own frame. Like the Earth's sea it has no painted colour: one layer
 * takes from the bed what that much water takes (the catalog's optics), the
 * other adds what its surface sends back of the Sun and the thin air.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { Vec3 } from '@/lib/brain/earth';
import { tangents } from '@/lib/brain/evolution/nurseries';
import { PLANETS } from '@/lib/brain/planets';
import { FRESH_WATER } from '@/lib/brain/sea/waterReflection';
import { attenuation } from '@/lib/brain/sea/waterOptics';
import { POOL_WATER_M, VERDANE_POOLS } from '@/lib/brain/verdanePools';

const AROUND = 72;
const RINGS = 24;

/** The pools' surfaces, round as the planet is, with the water under each point. */
function poolGeometry(): THREE.BufferGeometry {
  const { radius, globe } = PLANETS.verdane;
  const at: number[] = [];
  const depth: number[] = [];
  const index: number[] = [];
  for (const { n, level } of VERDANE_POOLS) {
    const first = depth.length;
    const [e1, e2] = tangents(n);
    const put = (r: number, a: number) => {
      const [c, s] = [(Math.cos(a) * r) / radius, (Math.sin(a) * r) / radius];
      const v = n.map((x, k) => x + e1[k] * c + e2[k] * s);
      const l = Math.hypot(...v);
      const u = v.map((x) => x / l) as Vec3;
      at.push(...u.map((x) => x * (radius + level)));
      depth.push(level - globe.groundAt(u));
    };
    put(0, 0);
    for (let i = 1; i <= RINGS; i++) for (let k = 0; k < AROUND; k++) put((i / RINGS) * POOL_WATER_M, (k / AROUND) * Math.PI * 2);
    const id = (i: number, k: number) => first + 1 + (i - 1) * AROUND + (k % AROUND);
    for (let k = 0; k < AROUND; k++) {
      index.push(first, id(1, k), id(1, k + 1));
      for (let i = 1; i < RINGS; i++) index.push(id(i, k), id(i + 1, k), id(i + 1, k + 1), id(i, k), id(i + 1, k + 1), id(i, k + 1));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('depth', new THREE.Float32BufferAttribute(depth, 1));
  g.setIndex(index);
  return g;
}

const vertexShader = /* glsl */ `
  attribute float depth;
  varying float vDepth;
  varying vec3 vLocal;
  varying vec3 vToEye;
  void main() {
    vDepth = depth;
    vLocal = position;
    vec4 eye = modelViewMatrix * vec4(position, 1.0);
    vToEye = -eye.xyz;
    gl_Position = projectionMatrix * eye;
  }
`;

const taken = /* glsl */ `
  varying float vDepth;
  varying vec3 vLocal;
  varying vec3 vToEye;
  void main() {
    if (vDepth < 0.0) discard;
    vec3 up = normalize(normalMatrix * normalize(vLocal));
    float c = abs(dot(up, normalize(vToEye)));
    // Down to the bed as daylight came, and back up along the bent ray.
    float path = vDepth * (1.0 + 1.0 / sqrt(1.0 - (1.0 - c * c) / (uIor * uIor)));
    gl_FragColor = vec4(exp(-uK * path), 1.0);
  }
`;

const sentBack = /* glsl */ `
  uniform vec3 uToSun;
  uniform float uTime;
  varying float vDepth;
  varying vec3 vLocal;
  varying vec3 vToEye;
  void main() {
    if (vDepth < 0.0) discard;
    vec3 n = normalize(vLocal);
    // Small ripples, gone from afar where they would only flicker.
    float near = 1.0 - smoothstep(30.0, 160.0, length(vToEye));
    vec3 p = vLocal * 1.7;
    vec3 slope = vec3(sin(p.y + p.z * 1.3 + uTime * 1.1), sin(p.z + p.x * 1.2 - uTime * 0.9), sin(p.x + p.y * 1.4 + uTime * 1.3))
      + 0.6 * vec3(sin(p.z * 2.7 - uTime * 1.9), sin(p.x * 2.9 + uTime * 1.7), sin(p.y * 2.6 + uTime * 2.1));
    vec3 N = normalize(n + (slope - n * dot(slope, n)) * 0.022 * near);
    vec3 toEye = normalize(vToEye);
    vec3 Nv = normalize(normalMatrix * N);
    float c = clamp(dot(Nv, toEye), 0.0, 1.0);
    float r0 = (uIor - 1.0) / (uIor + 1.0);
    float f = r0 * r0 + (1.0 - r0 * r0) * pow(1.0 - c, 5.0);
    float day = smoothstep(-0.1, 0.4, dot(n, uToSun));
    vec3 sunV = normalize(normalMatrix * uToSun);
    float glint = pow(max(dot(reflect(-toEye, Nv), sunV), 0.0), 420.0) * step(0.0, dot(n, uToSun));
    gl_FragColor = vec4(f * vec3(0.25, 0.60, 0.48) * (0.05 + 0.95 * day) + vec3(1.0, 0.96, 0.88) * glint * (0.6 + 4.0 * f), 1.0);
  }
`;

const CONSTANTS = `uniform mat3 normalMatrix;\nconst vec3 uK = vec3(${attenuation().map((k) => k.toFixed(6)).join(', ')});\nconst float uIor = ${FRESH_WATER.ior.toFixed(4)};\n`;

/** `toSun`: which way the Sun is, in the planet's frame. Both uniforms are kept up by the planet. */
export function VerdanePools({ toSun, time }: { toSun: { value: THREE.Vector3 }; time: { value: number } }) {
  const geometry = useMemo(() => poolGeometry(), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const uniforms = useMemo(() => ({ uToSun: toSun, uTime: time }), [toSun, time]);
  return (
    <>
      <mesh geometry={geometry} renderOrder={2}>
        <shaderMaterial
          vertexShader={vertexShader} fragmentShader={CONSTANTS + taken} transparent depthWrite={false} side={THREE.DoubleSide}
          blending={THREE.CustomBlending} blendSrc={THREE.ZeroFactor} blendDst={THREE.SrcColorFactor}
        />
      </mesh>
      <mesh geometry={geometry} renderOrder={3}>
        <shaderMaterial
          uniforms={uniforms} vertexShader={vertexShader} fragmentShader={CONSTANTS + sentBack} transparent depthWrite={false} side={THREE.DoubleSide}
          blending={THREE.CustomBlending} blendSrc={THREE.OneFactor} blendDst={THREE.OneFactor}
        />
      </mesh>
    </>
  );
}
