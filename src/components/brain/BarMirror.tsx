import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { getEarthPose, HUMAN_HEIGHT } from '@/lib/brain/earth';
import { skyCadenceAt } from '@/lib/brain/skyCadence';
import { listReflectables } from '@/lib/brain/mirrorReflectables';
import { COMPOUND_TABLE } from '@/lib/virtualHub/compoundCatalog';
import {
  buildMirrorScene,
  GLASS_IOR,
  MAX_BOXES,
  MAX_CYLINDERS,
  MAX_FIGURES,
  MAX_LAMPS,
  METAL_REFLECTANCE,
  MIRROR_COMPOUND,
  MIRROR_FRAME,
  MIRROR_H,
  MIRROR_W,
  type BarRoomLayout,
  type V3,
} from '@/lib/brain/barMirror';

/**
 * BarMirror — one framed back-bar mirror, drawn in its block's frame with
 * the glass centre at the origin, facing −z (into the room).
 *
 * The glass is one quad with a fragment shader that follows the reflected
 * ray R = V − 2(V·N)N through an analytic copy of the bar (see
 * `lib/brain/barMirror.ts`). It never renders the scene again: no
 * CubeCamera, no render target, one draw call for the glass.
 */

const VERT = /* glsl */ `
varying vec3 vLocal;
varying vec2 vUv;
void main() {
  vLocal = position;
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
#define MAX_BOXES ${MAX_BOXES}
#define MAX_CYLINDERS ${MAX_CYLINDERS}
#define MAX_LAMPS ${MAX_LAMPS}
#define MAX_FIGURES ${MAX_FIGURES}

uniform vec3 uCam;
uniform vec3 uRoomMin;
uniform vec3 uRoomMax;
uniform vec3 uDoor;
uniform vec3 uWallColor;
uniform vec3 uFloorColor;
uniform vec3 uCeilColor;
uniform int uBoxCount;
uniform vec3 uBoxMin[MAX_BOXES];
uniform vec3 uBoxMax[MAX_BOXES];
uniform vec3 uBoxColor[MAX_BOXES];
uniform int uCylCount;
uniform vec3 uCyl[MAX_CYLINDERS];
uniform vec2 uCylY[MAX_CYLINDERS];
uniform vec3 uCylColor[MAX_CYLINDERS];
uniform int uLampCount;
uniform vec3 uLampPos[MAX_LAMPS];
uniform vec3 uLampColor[MAX_LAMPS];
uniform vec3 uLampParams[MAX_LAMPS];
uniform float uLampsOn;
uniform int uFigCount;
uniform vec4 uFig[MAX_FIGURES];
uniform vec3 uFigColor[MAX_FIGURES];
uniform vec3 uSunDir;
uniform float uDaylight;
uniform float uTwilight;
uniform vec3 uTint;
uniform float uR0;
uniform float uMetal;

varying vec3 vLocal;
varying vec2 vUv;

const float FAR = 1e5;

vec3 skyColor(vec3 d) {
  vec3 night = vec3(0.004, 0.006, 0.018);
  vec3 zenith = vec3(0.16, 0.36, 0.85);
  vec3 horizon = vec3(0.62, 0.74, 0.9);
  vec3 day = mix(horizon, zenith, clamp(d.y * 1.6, 0.0, 1.0));
  vec3 c = mix(night, day, uDaylight);
  c += vec3(0.9, 0.42, 0.18) * uTwilight * (1.0 - clamp(abs(d.y) * 2.0, 0.0, 1.0)) * 0.7;
  float s = dot(d, uSunDir);
  c += vec3(1.0, 0.92, 0.75) * smoothstep(0.9993, 0.9998, s) * 6.0 * step(-0.02, uSunDir.y);
  if (d.y < 0.0) {
    // Village green outside the door, lit by the sky.
    c = vec3(0.12, 0.2, 0.08) * (0.04 + 0.9 * uDaylight);
  }
  return c;
}

vec3 shade(vec3 p, vec3 n, vec3 albedo) {
  // Sky light through the doorway, plus a little bounce from the lamps.
  vec3 light = vec3(0.035) + vec3(0.5, 0.58, 0.7) * uDaylight * 0.22 + vec3(0.05, 0.034, 0.022) * uLampsOn;
  for (int i = 0; i < MAX_LAMPS; i++) {
    if (i >= uLampCount) break;
    vec3 l = uLampPos[i] - p;
    float d = length(l);
    l /= max(d, 1e-4);
    float range = uLampParams[i].y;
    float att = uLampParams[i].x / (1.0 + 4.0 * d * d / (range * range));
    att *= 1.0 - smoothstep(range * 0.8, range * 1.5, d);
    light += uLampColor[i] * max(dot(n, l), 0.0) * att * uLampsOn;
  }
  return albedo * light;
}

float boxHit(vec3 ro, vec3 rd, vec3 bmin, vec3 bmax, out vec3 n) {
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bmin - ro) * inv;
  vec3 t1 = (bmax - ro) * inv;
  vec3 tn = min(t0, t1);
  vec3 tf = max(t0, t1);
  float tin = max(max(tn.x, tn.y), tn.z);
  float tout = min(min(tf.x, tf.y), tf.z);
  if (tin > tout || tin <= 0.0) return -1.0;
  n = tin == tn.x ? vec3(-sign(rd.x), 0.0, 0.0) : tin == tn.y ? vec3(0.0, -sign(rd.y), 0.0) : vec3(0.0, 0.0, -sign(rd.z));
  return tin;
}

float cylHit(vec3 ro, vec3 rd, vec3 c, vec2 yr, out vec3 n) {
  vec2 oc = ro.xz - c.xy;
  vec2 d = rd.xz;
  float a = dot(d, d);
  if (a > 1e-6) {
    float b = dot(oc, d);
    float h = b * b - a * (dot(oc, oc) - c.z * c.z);
    if (h >= 0.0) {
      float t = (-b - sqrt(h)) / a;
      float y = ro.y + t * rd.y;
      if (t > 0.0 && y > yr.x && y < yr.y) {
        vec2 q = (oc + t * d) / c.z;
        n = vec3(q.x, 0.0, q.y);
        return t;
      }
    }
  }
  if (rd.y < 0.0) {
    float t = (yr.y - ro.y) / rd.y;
    vec2 q = oc + t * d;
    if (t > 0.0 && dot(q, q) < c.z * c.z) { n = vec3(0.0, 1.0, 0.0); return t; }
  }
  return -1.0;
}

float sphereHit(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float h = b * b - dot(oc, oc) + r * r;
  if (h < 0.0) return -1.0;
  return -b - sqrt(h);
}

// Capsule from pa to pb, radius r (Inigo Quilez's closed form).
float capsuleHit(vec3 ro, vec3 rd, vec3 pa, vec3 pb, float r) {
  vec3 ba = pb - pa;
  vec3 oa = ro - pa;
  float baba = dot(ba, ba);
  float bard = dot(ba, rd);
  float baoa = dot(ba, oa);
  float rdoa = dot(rd, oa);
  float oaoa = dot(oa, oa);
  float a = baba - bard * bard;
  float b = baba * rdoa - baoa * bard;
  float c = baba * oaoa - baoa * baoa - r * r * baba;
  float h = b * b - a * c;
  if (h >= 0.0) {
    float t = (-b - sqrt(h)) / a;
    float y = baoa + t * bard;
    if (y > 0.0 && y < baba) return t;
    vec3 oc = (y <= 0.0) ? oa : ro - pb;
    b = dot(rd, oc);
    c = dot(oc, oc) - r * r;
    h = b * b - c;
    if (h > 0.0) return -b - sqrt(h);
  }
  return -1.0;
}

vec3 trace(vec3 ro, vec3 rd) {
  // The room shell, seen from inside: the nearest face the ray leaves by.
  vec3 tf = max((uRoomMin - ro) / rd, (uRoomMax - ro) / rd);
  float t = min(min(tf.x, tf.y), tf.z);
  vec3 p = ro + rd * t;
  vec3 n;
  vec3 albedo;
  bool sky = false;
  if (t == tf.y) {
    n = vec3(0.0, -sign(rd.y), 0.0);
    albedo = rd.y > 0.0 ? uCeilColor : uFloorColor;
  } else if (t == tf.x) {
    n = vec3(-sign(rd.x), 0.0, 0.0);
    albedo = uWallColor;
  } else {
    n = vec3(0.0, 0.0, -sign(rd.z));
    albedo = uWallColor;
    // The south doorway opens onto the sky and the green.
    if (rd.z < 0.0 && p.x > uDoor.x && p.x < uDoor.y && p.y < uDoor.z) sky = true;
  }
  float best = t;
  vec3 hn;
  for (int i = 0; i < MAX_BOXES; i++) {
    if (i >= uBoxCount) break;
    float tb = boxHit(ro, rd, uBoxMin[i], uBoxMax[i], hn);
    if (tb > 0.0 && tb < best) { best = tb; n = hn; albedo = uBoxColor[i]; sky = false; }
  }
  for (int i = 0; i < MAX_CYLINDERS; i++) {
    if (i >= uCylCount) break;
    float tc = cylHit(ro, rd, uCyl[i], uCylY[i], hn);
    if (tc > 0.0 && tc < best) { best = tc; n = hn; albedo = uCylColor[i]; sky = false; }
  }
  for (int i = 0; i < MAX_FIGURES; i++) {
    if (i >= uFigCount) break;
    vec3 feet = uFig[i].xyz;
    float r = uFig[i].w;
    vec3 pa = feet + vec3(0.0, r, 0.0);
    vec3 pb = feet + vec3(0.0, 1.22, 0.0);
    float tc = capsuleHit(ro, rd, pa, pb, r);
    if (tc > 0.0 && tc < best) {
      best = tc;
      vec3 q = ro + rd * tc;
      vec3 axis = pa + clamp(dot(q - pa, pb - pa) / dot(pb - pa, pb - pa), 0.0, 1.0) * (pb - pa);
      n = normalize(q - axis);
      albedo = uFigColor[i];
      sky = false;
    }
    vec3 head = feet + vec3(0.0, 1.52, 0.0);
    float th = sphereHit(ro, rd, head, 0.17);
    if (th > 0.0 && th < best) {
      best = th;
      n = normalize(ro + rd * th - head);
      albedo = uFigColor[i];
      sky = false;
    }
  }
  // Lamp fixtures glow when the bar lights are on.
  for (int i = 0; i < MAX_LAMPS; i++) {
    if (i >= uLampCount) break;
    float tl = sphereHit(ro, rd, uLampPos[i], uLampParams[i].z);
    if (tl > 0.0 && tl < best) {
      return mix(vec3(0.02, 0.016, 0.012), uLampColor[i] * 2.4, uLampsOn);
    }
  }
  if (sky && best == t) return skyColor(rd);
  return shade(ro + rd * best, n, albedo);
}

void main() {
  vec3 v = normalize(vLocal - uCam);
  vec3 nrm = vec3(0.0, 0.0, -1.0);
  vec3 r = reflect(v, nrm);
  // Laminate reflectance: Schlick at the glass, the metal coat behind it.
  float cosT = clamp(-dot(v, nrm), 0.0, 1.0);
  float rg = uR0 + (1.0 - uR0) * pow(1.0 - cosT, 5.0);
  float refl = rg + (1.0 - rg) * (1.0 - rg) * uMetal;
  vec3 col = trace(vLocal + r * 0.001, r) * refl * mix(vec3(1.0), uTint, 1.0 - rg);
  // A soft bevel where the glass meets the frame.
  vec2 e = min(vUv, 1.0 - vUv);
  col *= mix(0.7, 1.0, smoothstep(0.0, 0.012, min(e.x * ${MIRROR_W.toFixed(2)}, e.y * ${MIRROR_H.toFixed(2)})));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const OAK = new THREE.Color(COMPOUND_TABLE.door_single.color).lerp(new THREE.Color('#120c08'), 0.72);
const BRASS = '#b08d57';

function v3(a: V3): THREE.Vector3 { return new THREE.Vector3(a[0], a[1], a[2]); }
function padded<T>(items: T[], size: number, filler: () => T): T[] {
  const out = items.slice(0, size);
  while (out.length < size) out.push(filler());
  return out;
}

export function BarMirror({
  room,
  site,
  lightsOn,
}: {
  room: BarRoomLayout;
  /** Glass centre in the bar's site frame (right, up, forward). */
  site: V3;
  lightsOn: boolean;
}) {
  const geometry = useMemo(() => {
    // PlaneGeometry faces +z; turn it to face −z so the mesh needs no transform
    // and its local space is the block's.
    const g = new THREE.PlaneGeometry(MIRROR_W, MIRROR_H);
    g.rotateY(Math.PI);
    return g;
  }, []);

  const material = useMemo(() => {
    const scene = buildMirrorScene(room, site);
    const color = (hex: string) => new THREE.Color(hex);
    const tint = new THREE.Color('#ffffff').lerp(new THREE.Color(MIRROR_COMPOUND.color), 0.06);
    return new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uCam: { value: new THREE.Vector3(0, 0, -3) },
        uRoomMin: { value: v3(scene.roomMin) },
        uRoomMax: { value: v3(scene.roomMax) },
        uDoor: { value: v3(scene.door) },
        uWallColor: { value: color(room.wallColor) },
        uFloorColor: { value: color(room.floorColor) },
        uCeilColor: { value: color(room.ceilingColor) },
        uBoxCount: { value: scene.boxMin.length },
        uBoxMin: { value: padded(scene.boxMin.map(v3), MAX_BOXES, () => new THREE.Vector3()) },
        uBoxMax: { value: padded(scene.boxMax.map(v3), MAX_BOXES, () => new THREE.Vector3()) },
        uBoxColor: { value: padded(scene.boxColor.map(color), MAX_BOXES, () => new THREE.Color()) },
        uCylCount: { value: scene.cyl.length },
        uCyl: { value: padded(scene.cyl.map(v3), MAX_CYLINDERS, () => new THREE.Vector3()) },
        uCylY: { value: padded(scene.cylY.map(([a, b]) => new THREE.Vector2(a, b)), MAX_CYLINDERS, () => new THREE.Vector2()) },
        uCylColor: { value: padded(scene.cylColor.map(color), MAX_CYLINDERS, () => new THREE.Color()) },
        uLampCount: { value: scene.lampPos.length },
        uLampPos: { value: padded(scene.lampPos.map(v3), MAX_LAMPS, () => new THREE.Vector3()) },
        uLampColor: { value: padded(scene.lampColor.map(color), MAX_LAMPS, () => new THREE.Color()) },
        uLampParams: { value: padded(scene.lampParams.map(v3), MAX_LAMPS, () => new THREE.Vector3()) },
        uLampsOn: { value: 1 },
        uFigCount: { value: 0 },
        uFig: { value: Array.from({ length: MAX_FIGURES }, () => new THREE.Vector4()) },
        uFigColor: { value: Array.from({ length: MAX_FIGURES }, () => new THREE.Color()) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uDaylight: { value: 1 },
        uTwilight: { value: 0 },
        uTint: { value: tint },
        uR0: { value: ((GLASS_IOR - 1) / (GLASS_IOR + 1)) ** 2 },
        uMetal: { value: METAL_REFLECTANCE },
      },
    });
  }, [room, site]);

  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  useEffect(() => { material.uniforms.uLampsOn.value = lightsOn ? 1 : 0; }, [material, lightsOn]);

  // Per-draw inputs, read in onBeforeRender so the matrices are this frame's
  // and nothing runs while the mirror is off screen.
  const onBeforeRender = useMemo(() => {
    const tmp = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const room = { min: new THREE.Vector3(), max: new THREE.Vector3() };
    return function (this: THREE.Mesh, _r: THREE.WebGLRenderer, _s: THREE.Scene, camera: THREE.Camera) {
      const u = material.uniforms;
      room.min.copy(u.uRoomMin.value);
      room.max.copy(u.uRoomMax.value);
      const cam = u.uCam.value as THREE.Vector3;
      cam.setFromMatrixPosition(camera.matrixWorld);
      this.worldToLocal(cam);

      // Avatars this device is drawing, where it draws them.
      const figs = u.uFig.value as THREE.Vector4[];
      const figColors = u.uFigColor.value as THREE.Color[];
      let count = 0;
      let selfShown = false;
      for (const entry of listReflectables()) {
        if (count >= MAX_FIGURES) break;
        if (!entry.object.visible) continue;
        tmp.setFromMatrixPosition(entry.object.matrixWorld);
        this.worldToLocal(tmp);
        if (tmp.x < room.min.x - 1 || tmp.x > room.max.x + 1 || tmp.z < room.min.z - 1 || tmp.z > room.max.z) continue;
        if (entry.self) selfShown = true;
        figs[count].set(tmp.x, tmp.y - HUMAN_HEIGHT / 2, tmp.z, 0.26);
        figColors[count].copy(entry.color);
        count++;
      }
      // First person draws no body for you; the mirror still shows you.
      if (!selfShown && count < MAX_FIGURES
        && cam.x > room.min.x && cam.x < room.max.x && cam.z > room.min.z && cam.z < room.max.z) {
        figs[count].set(cam.x, cam.y - 1.6, cam.z + 0.15, 0.26);
        figColors[count].setRGB(0.35, 0.33, 0.3);
        count++;
      }
      u.uFigCount.value = count;

      // The sky through the doorway, on the shared Earth clock.
      const pose = getEarthPose();
      this.getWorldPosition(worldPos);
      const sky = skyCadenceAt([worldPos.x, worldPos.y, worldPos.z], pose);
      u.uDaylight.value = sky.daylight;
      u.uTwilight.value = sky.twilight;
      const sun = u.uSunDir.value as THREE.Vector3;
      sun.set(pose.sun[0], pose.sun[1], pose.sun[2]);
      this.worldToLocal(sun).normalize();
    };
  }, [material]);

  const fw = MIRROR_W + MIRROR_FRAME * 2;
  const fh = MIRROR_H + MIRROR_FRAME * 2;
  return (
    <group>
      <mesh geometry={geometry} material={material} onBeforeRender={onBeforeRender} frustumCulled />
      {/* Backing board between the glass and the wall. */}
      <mesh position={[0, 0, 0.02]}>
        <boxGeometry args={[fw, fh, 0.03]} />
        <meshStandardMaterial color={OAK} roughness={0.8} />
      </mesh>
      {/* Bog-oak frame. */}
      {[
        { p: [0, MIRROR_H / 2 + MIRROR_FRAME / 2, -0.015] as V3, s: [fw, MIRROR_FRAME, 0.06] as V3 },
        { p: [0, -MIRROR_H / 2 - MIRROR_FRAME / 2, -0.015] as V3, s: [fw, MIRROR_FRAME, 0.06] as V3 },
        { p: [MIRROR_W / 2 + MIRROR_FRAME / 2, 0, -0.015] as V3, s: [MIRROR_FRAME, MIRROR_H, 0.06] as V3 },
        { p: [-MIRROR_W / 2 - MIRROR_FRAME / 2, 0, -0.015] as V3, s: [MIRROR_FRAME, MIRROR_H, 0.06] as V3 },
      ].map(({ p, s }, i) => (
        <mesh key={i} position={p} castShadow>
          <boxGeometry args={s} />
          <meshStandardMaterial color={OAK} roughness={0.55} />
        </mesh>
      ))}
      {/* Brass brackets at the corners. */}
      {[-1, 1].flatMap((sx) => [-1, 1].map((sy) => (
        <mesh key={`${sx}${sy}`} position={[sx * (fw / 2 - 0.06), sy * (fh / 2 - 0.06), -0.05]}>
          <cylinderGeometry args={[0.03, 0.03, 0.02, 12]} />
          <meshStandardMaterial color={BRASS} metalness={0.85} roughness={0.3} />
        </mesh>
      )))}
    </group>
  );
}
