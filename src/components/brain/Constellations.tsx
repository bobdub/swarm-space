import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { toast } from 'sonner';
import * as THREE from 'three';
import { getEarthPose, getEarthPoseTime, WORLD_SCALE } from '@/lib/brain/earth';
import { skyCadenceAt } from '@/lib/brain/skyCadence';
import { CONSTELLATIONS, buildConstellationBuffers, constellationCentre, twinkleTime, type Vec3 } from '@/lib/brain/constellations';
import {
  FIND_CONE_DEG,
  MIN_FIND_ALTITUDE_DEG,
  MIN_FIND_STAR_OPACITY,
  figureAtDirection,
  figureReaches,
  gazeOffsetDeg,
  gazeProgress,
  nightIndexAt,
  stepGaze,
  type GazeState,
} from '@/lib/brain/starHunt';
import {
  SIGHTING_TEXT,
  foundTonight,
  isIndoors,
  logFind,
  logPointedFigure,
  setGazeProgress,
  setSkyView,
} from '@/lib/brain/starHuntStore';
import { isSkyBlocked } from '@/lib/brain/skyBlockers';

/** Same shell as the background stars (galaxy.ts puts them at 70–90 units). */
const SKY_RADIUS = 75 * WORLD_SCALE;
/** The hunt checks your gaze five times a second, not every frame. */
const HUNT_STEP_S = 0.2;
const MIN_SIN_ALT = Math.sin(MIN_FIND_ALTITUDE_DEG * Math.PI / 180);
/** A press that moves further than this (px) is a look-drag, not a click. */
const CLICK_SLOP_PX = 8;
/** A press held longer than this (ms) is not a click either. */
const CLICK_MAX_MS = 600;
/** Clicks on empty sky this high (degrees) or more say "no figure there". */
const MISS_HINT_ALT_DEG = 20;
const MISS_HINT_SIN_ALT = Math.sin(MISS_HINT_ALT_DEG * Math.PI / 180);

const starVertexShader = /* glsl */ `
  attribute float mag;
  attribute float phase;
  uniform float uTime;
  varying float vMag;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    // Behind every world, however far off: the planets lie beyond the shell the stars are drawn on.
    gl_Position.z = gl_Position.w * 0.9999999;
    // Shared-clock twinkle: uTime is the pose clock folded into one period,
    // so every peer's stars brighten and dim together.
    float twinkle = 0.9 + 0.1 * sin(uTime * 1.7 + phase) * sin(uTime * 0.6 + phase * 2.3);
    vMag = mag * twinkle;
    // Just above the background stars' 1–2.6 px: the figure's stars are the
    // brighter ones in their patch of sky, not beacons. Finding them is the game.
    gl_PointSize = mix(2.6, 4.2, mag) * twinkle;
  }
`;

const starFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uTint;
  varying float vMag;
  void main() {
    float radius = length(gl_PointCoord - vec2(0.5));
    float core = 1.0 - smoothstep(0.2, 0.5, radius);
    float alpha = core * uOpacity * (0.85 + 0.15 * vMag);
    if (alpha <= 0.001) discard;
    gl_FragColor = vec4(uTint, alpha);
  }
`;

/**
 * The Cat, the Dragon, the Pirate Ship and the Flask, drawn as stars only.
 *
 * One draw call baked once at mount. Each frame follows the camera and
 * writes two uniforms, exactly like StarField: the figures keep fixed
 * celestial directions and Earth turns under them on the shared pose clock,
 * so every peer sees the same sky.
 *
 * The same loop runs the star hunt (`starHunt.ts`) at 5 Hz: holding your
 * gaze on any figure after dark logs the find (each figure once a night),
 * and it tells the star log which figure, if any, sits in your view so a
 * sighting you name there can be checked.
 *
 * Clicking or tapping a figure in the sky logs it straight away, under the
 * same rules (outdoors, after dark, high enough, once a night). A drag to
 * look around is not a click.
 */
export function Constellations() {
  const groupRef = useRef<THREE.Group>(null);
  const buffers = useMemo(() => buildConstellationBuffers(SKY_RADIUS), []);
  const centres = useMemo(() => new Map(CONSTELLATIONS.map((c) => [c.id, constellationCentre(c)])), []);
  const starUniforms = useMemo(() => ({
    uOpacity: { value: 0 },
    uTime: { value: 0 },
    // The background stars' own tint: the figures differ only in strength.
    uTint: { value: new THREE.Color('hsl(220, 80%, 92%)') },
  }), []);
  const hunt = useRef<{ acc: number; gaze: GazeState; target: string | null; forward: THREE.Vector3 }>({
    acc: 0,
    gaze: { held: 0, found: false },
    target: null,
    forward: new THREE.Vector3(),
  });
  const gl = useThree((st) => st.gl);
  const getThree = useThree((st) => st.get);
  const reaches = useMemo(() => figureReaches(), []);

  useEffect(() => {
    const canvas = gl.domElement;
    const ray = new THREE.Vector3();
    let press: { id: number; x: number; y: number; t: number } | null = null;
    // A press that ever strays past the slop is a look-drag, even if it
    // comes back to where it started before release.
    const onMove = (e: PointerEvent) => {
      if (press && press.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > CLICK_SLOP_PX) press = null;
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.target !== canvas) { press = null; return; }
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
    };
    const onUp = (e: PointerEvent) => {
      const p = press;
      press = null;
      if (!p || p.id !== e.pointerId || e.target !== canvas) return;
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > CLICK_SLOP_PX) return;
      if (performance.now() - p.t > CLICK_MAX_MS) return;
      const camera = getThree().camera;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      ray.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
        0.5,
      ).unproject(camera).sub(camera.position).normalize();
      const dir: Vec3 = [ray.x, ray.y, ray.z];
      const pose = getEarthPose();
      const camPos: Vec3 = [camera.position.x, camera.position.y, camera.position.z];
      // Nothing to see in daylight or under the roof: a click there stays a
      // plain click, and never hints where a hidden figure is.
      const dark = skyCadenceAt(camPos, pose).starOpacity >= MIN_FIND_STAR_OPACITY;
      if (!dark || isIndoors()) return;
      // Nor through a ship's wall. Her windows are open to the sky.
      if (isSkyBlocked(camera, ray)) return;
      const ux = camPos[0] - pose.center[0];
      const uy = camPos[1] - pose.center[1];
      const uz = camPos[2] - pose.center[2];
      const ul = Math.hypot(ux, uy, uz) || 1;
      const sinAltOf = (d: Vec3) => (d[0] * ux + d[1] * uy + d[2] * uz) / ul;
      const id = figureAtDirection(dir, reaches);
      if (!id) {
        if (sinAltOf(dir) >= MISS_HINT_SIN_ALT) {
          toast('No constellation there. The charts in the bar show their shapes.', { id: 'star-log' });
        }
        return;
      }
      const centre = reaches.find((r) => r.id === id)!.centre;
      const result = logPointedFigure(id, {
        night: nightIndexAt(getEarthPoseTime()),
        dark,
        indoors: false,
        highEnough: sinAltOf(centre) >= MIN_SIN_ALT,
      });
      // A find raises its own toast from the star hunt HUD.
      if (result !== 'logged') toast(SIGHTING_TEXT[result], { id: 'star-log' });
    };
    const onCancel = () => { press = null; };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [gl, getThree, reaches]);

  useFrame(({ camera }, delta) => {
    const group = groupRef.current;
    if (!group) return;
    group.position.copy(camera.position);
    const pose = getEarthPose();
    const camPos: Vec3 = [camera.position.x, camera.position.y, camera.position.z];
    const starOpacity = skyCadenceAt(camPos, pose).starOpacity;
    group.visible = starOpacity > 0.002;
    if (group.visible) {
      starUniforms.uOpacity.value = starOpacity;
      starUniforms.uTime.value = twinkleTime(getEarthPoseTime());
    }

    // ── Star hunt, 5 Hz ──
    const h = hunt.current;
    h.acc += delta;
    if (h.acc < HUNT_STEP_S) return;
    const dt = Math.min(h.acc, 1);
    h.acc = 0;
    const night = nightIndexAt(getEarthPoseTime());
    const indoors = isIndoors();
    const dark = starOpacity >= MIN_FIND_STAR_OPACITY;
    // Which unfound figure, high enough to count, your gaze holds.
    let target: string | null = null;
    if (dark && !indoors) {
      const ux = camPos[0] - pose.center[0];
      const uy = camPos[1] - pose.center[1];
      const uz = camPos[2] - pose.center[2];
      const ul = Math.hypot(ux, uy, uz) || 1;
      camera.getWorldDirection(h.forward);
      const fwd: Vec3 = [h.forward.x, h.forward.y, h.forward.z];
      let best = FIND_CONE_DEG;
      for (const [id, centre] of centres) {
        const sinAlt = (centre[0] * ux + centre[1] * uy + centre[2] * uz) / ul;
        const off = gazeOffsetDeg(fwd, centre);
        if (off > best || sinAlt < MIN_SIN_ALT || foundTonight(id, night)) continue;
        best = off;
        target = id;
      }
      if (target && isSkyBlocked(camera, h.forward)) target = null;
    }
    setSkyView({ night, dark, indoors });
    // Moving from one figure to another starts the hold over.
    if (target !== h.target) h.gaze = { held: 0, found: false };
    h.target = target;
    h.gaze = stepGaze(h.gaze, target !== null, dt);
    if (h.gaze.found && target) {
      h.gaze = { held: 0, found: false };
      h.target = null;
      logFind(target, night);
      return;
    }
    setGazeProgress(gazeProgress(h.gaze.held));
  });

  return (
    <group ref={groupRef} visible={false}>
      <points renderOrder={-2} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute
            attach="attributes-position"
            args={[buffers.starPositions, 3]}
            count={buffers.starPositions.length / 3}
            array={buffers.starPositions}
            itemSize={3}
          />
          <bufferAttribute
            attach="attributes-mag"
            args={[buffers.starMags, 1]}
            count={buffers.starMags.length}
            array={buffers.starMags}
            itemSize={1}
          />
          <bufferAttribute
            attach="attributes-phase"
            args={[buffers.starPhases, 1]}
            count={buffers.starPhases.length}
            array={buffers.starPhases}
            itemSize={1}
          />
        </bufferGeometry>
        <shaderMaterial
          vertexShader={starVertexShader}
          fragmentShader={starFragmentShader}
          uniforms={starUniforms}
          transparent
          depthWrite={false}
        />
      </points>
    </group>
  );
}
