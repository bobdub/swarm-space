import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { renderGovernor } from '@/lib/brain/renderGovernor';
import { EARTH_RADIUS } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { seaLevelAt } from '@/lib/brain/sea/seaSurface';
import { POND_RIM_M } from '@/lib/brain/nature/pond';
import { getPondCarve } from '@/lib/brain/nature/pondCarve';
import {
  MIRROR_FAR_M,
  MirrorBudget,
  discBearings,
  SEA_SIGHT_EVERY_S,
  mirrorHeightFade,
  mirrorWanted,
  seaChordPlane,
  seaBearings,
  seaHorizonM,
  seaInView,
} from '@/lib/brain/sea/waterMirror';
import {
  MIRROR_ONLY_LAYER,
  detachMirrorPicture,
  getPondMesh,
  getSeaMesh,
  groundMaterials,
  isMirrorRunning,
  pondMirrorOn,
  setMirrorRunning,
  subscribeMirrorRunning,
  waterMirrorUniforms as u,
} from './waterMirrorBinding';

/** The picture is a little wider than the view, so a tilted wave can look past its edge. */
const GUARD_BAND = 1.15;
/** Seconds for the mirror to come in or go out, so nothing pops. */
const EASE_S = 0.4;

/**
 * Draws the scene once more from the eye's mirror image under the local
 * sea surface (`lib/brain/sea/waterMirror.ts` says how, when and at what
 * cost). Everything in the scene takes part by being there. By the village
 * pond the picture is taken in the pond's level instead: one picture, one
 * level at a time, and whichever water has it fades it out before it moves.
 *
 * It runs from `scene.onBeforeRender`: after every object has moved for
 * this frame and before the screen is touched, so phones do not have to
 * put a half-drawn screen aside. The Sun's shadow map is traced once, by
 * whichever of the two draws comes first.
 */
export function WaterMirrorPass(): null {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const get = useThree((s) => s.get);
  const mirror = useRef<{ step: (dt: number) => void } | null>(null);

  useEffect(() => {
    if (!gl.capabilities.isWebGL2) return;
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const budget = new MirrorBudget(coarse);
    const target = new THREE.WebGLRenderTarget(4, 4, {
      depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType),
      colorSpace: gl.outputColorSpace as THREE.ColorSpace,
      generateMipmaps: false,
    });
    // Ask three for the screen's own colour output (tone mapping and
    // encoding) in this target. Every surface then agrees with what is on
    // screen, and every material keeps the one program it already has
    // instead of compiling and swapping a second one for the mirror.
    (target as THREE.WebGLRenderTarget & { isXRRenderTarget?: boolean }).isXRRenderTarget = true;

    const eye = new THREE.PerspectiveCamera();
    eye.layers.enable(MIRROR_ONLY_LAYER);
    const size = new THREE.Vector2();
    const camPos = new THREE.Vector3();
    const local = new THREE.Vector3();
    const up = new THREE.Vector3();
    const foot = new THREE.Vector3();
    const ahead = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const point = new THREE.Vector3();
    const look = new THREE.Vector3();
    const camUp = new THREE.Vector3();
    const rot = new THREE.Matrix4();
    const plane = new THREE.Plane();
    const clip = new THREE.Vector4();
    const corner = new THREE.Vector4();
    const clear = new THREE.Color();
    const black = new THREE.Color(0);

    let dt = 0;
    let amount = 0;
    let frame = 0;
    let drawn = false;
    /** Which water the picture is of. */
    let ofPond = false;
    let busy = false;
    let bearings: number[] = [];
    let lookIn = 0;
    const east = new THREE.Vector3();
    const north = new THREE.Vector3();
    const gaze = new THREE.Vector3();
    const toLocal = new THREE.Matrix4();

    const reflectDir = (v: THREE.Vector3) => v.addScaledVector(up, -2 * v.dot(up));

    function draw(camera: THREE.PerspectiveCamera, sea: THREE.Object3D, height: number, level: number): void {
      // The mirror eye: position, gaze and up reflected in the sea's
      // tangent plane under the viewer, at the height of the tide.
      foot.copy(camPos).addScaledVector(up, -height);
      eye.position.copy(camPos).addScaledVector(up, -2 * height);
      rot.extractRotation(camera.matrixWorld);
      look.set(0, 0, -1).applyMatrix4(rot);
      camUp.set(0, 1, 0).applyMatrix4(rot);
      ahead.copy(look).addScaledVector(up, -look.dot(up));
      if (ahead.lengthSq() < 1e-4) ahead.copy(camUp).addScaledVector(up, -camUp.dot(up));
      ahead.normalize();
      reflectDir(look);
      reflectDir(camUp);
      eye.up.copy(camUp);
      eye.lookAt(look.add(eye.position));
      eye.updateMatrixWorld();

      eye.near = camera.near;
      eye.far = MIRROR_FAR_M;
      eye.aspect = camera.aspect;
      eye.fov = 2 * THREE.MathUtils.RAD2DEG
        * Math.atan(Math.tan((camera.getEffectiveFOV() * THREE.MathUtils.DEG2RAD) / 2) * GUARD_BAND);
      eye.updateProjectionMatrix();

      // Tilt the near plane onto the sea (Lengyel's oblique frustum), so
      // what lies under water is not drawn at all.
      const chord = seaChordPlane(height);
      normal.copy(up).addScaledVector(ahead, chord.slope).normalize();
      point.copy(foot).addScaledVector(up, chord.lift);
      plane.setFromNormalAndCoplanarPoint(normal, point).applyMatrix4(eye.matrixWorldInverse);
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const e = eye.projectionMatrix.elements;
      corner.set(
        (Math.sign(clip.x) + e[8]) / e[0],
        (Math.sign(clip.y) + e[9]) / e[5],
        -1,
        (1 + e[10]) / e[14],
      );
      clip.multiplyScalar(2 / clip.dot(corner));
      e[2] = clip.x;
      e[6] = clip.y;
      e[10] = clip.z + 1;
      e[14] = clip.w;
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();

      gl.getDrawingBufferSize(size);
      const w = Math.max(16, Math.round(size.x * budget.scale));
      const h = Math.max(16, Math.round(size.y * budget.scale));
      if (target.width !== w || target.height !== h) target.setSize(w, h);

      // The picture's frame, relative to the viewer in the sea's own
      // (Earth-local) axes, so it stays true while the Earth turns under a
      // picture drawn a frame ago.
      u.uWmEye.value.copy(local);
      u.uWmMatrix.value.makeTranslation(local.x, local.y, local.z)
        .premultiply(sea.matrixWorld)
        .premultiply(eye.matrixWorldInverse)
        .premultiply(eye.projectionMatrix);
      u.uWmInverse.value.copy(u.uWmMatrix.value).invert();
      u.uWmLevel.value = level;
      u.uWmHorizon.value = seaHorizonM(height);
      u.uWmExposure.value = gl.toneMappingExposure;

      const background = scene.background;
      const seaVisible = sea.visible;
      const pond = getPondMesh();
      const pondVisible = pond?.visible ?? false;
      const autoUpdate = scene.matrixWorldAutoUpdate;
      const previous = gl.getRenderTarget();
      const alpha = gl.getClearAlpha();
      gl.getClearColor(clear);
      const sky = skyGroup;
      const skyVisible = sky?.visible ?? false;
      busy = true;
      try {
        // An empty picture is "no answer": the sky ray fills it.
        scene.background = null;
        scene.matrixWorldAutoUpdate = false;
        sea.visible = false;
        if (pond) pond.visible = false;
        if (sky) sky.visible = false;
        // Only the culling state changes; the program stays the same.
        groundMaterials.forEach((m) => { m.side = THREE.FrontSide; });
        gl.setClearColor(black, 0);
        gl.setRenderTarget(target);
        gl.render(scene, eye);
        drawn = true;
      } finally {
        gl.setRenderTarget(previous);
        gl.setClearColor(clear, alpha);
        groundMaterials.forEach((m) => { m.side = THREE.DoubleSide; });
        if (sky) sky.visible = skyVisible;
        sea.visible = seaVisible;
        if (pond) pond.visible = pondVisible;
        scene.matrixWorldAutoUpdate = autoUpdate;
        scene.background = background;
        busy = false;
      }
      u.uWmColor.value = target.texture;
      if (target.depthTexture) u.uWmDepth.value = target.depthTexture;
    }

    /** The viewer's north and east in the Earth's frame. (`local` holds the eye.) */
    function takeBearings(): void {
      const n = point.copy(local).normalize();
      east.set(n.z, 0, -n.x);
      if (east.lengthSq() < 1e-6) east.set(1, 0, 0);
      east.normalize();
      north.crossVectors(n, east).normalize();
    }

    /** Is any of these bearings inside the view? */
    function looksAt(camera: THREE.PerspectiveCamera, sea: THREE.Object3D, at: readonly number[]): boolean {
      gaze.set(0, 0, -1).transformDirection(camera.matrixWorld)
        .transformDirection(toLocal.copy(sea.matrixWorld).invert());
      const halfV = (camera.getEffectiveFOV() * THREE.MathUtils.DEG2RAD) / 2;
      return seaInView(
        at,
        Math.atan2(gaze.dot(east), gaze.dot(north)),
        Math.asin(THREE.MathUtils.clamp(gaze.dot(point), -1, 1)),
        halfV,
        Math.atan(Math.tan(halfV) * camera.aspect),
      );
    }

    /** Is the pond in front of this camera, and the camera over its level and the ground? */
    function pondInSight(camera: THREE.PerspectiveCamera, sea: THREE.Object3D, elevation: number): boolean {
      if (!getPondMesh()) return false;
      const c = getPondCarve().center;
      gaze.set(c[0], c[1], c[2]).multiplyScalar(EARTH_RADIUS).addScaledVector(point, -EARTH_RADIUS);
      const at = discBearings(gaze.dot(north), gaze.dot(east), POND_RIM_M);
      return at.length > 0 && looksAt(camera, sea, at) && groundElevationAt([point.x, point.y, point.z]) < elevation;
    }

    /** Is there open water in front of this camera? */
    function seaInSight(camera: THREE.PerspectiveCamera, sea: THREE.Object3D, height: number, tide: number): boolean {
      if (lookIn <= 0) {
        lookIn = SEA_SIGHT_EVERY_S;
        bearings = mirrorHeightFade(height) > 0
          ? seaBearings(point.toArray(), north.toArray(), east.toArray(), height, (at) => groundElevationAt(at) - tide)
          : [];
      }
      return looksAt(camera, sea, bearings);
    }

    function beforeRender(_r: unknown, _s: unknown, camera: THREE.Camera, into: unknown): void {
      if (busy || into || camera !== get().camera) return;
      const sea = getSeaMesh();
      if (!sea || !(camera instanceof THREE.PerspectiveCamera)) return;
      camPos.setFromMatrixPosition(camera.matrixWorld);
      sea.worldToLocal(local.copy(camPos));
      const radius = local.length() || 1;
      const tide = seaLevelAt([local.x / radius, local.y / radius, local.z / radius]);
      up.copy(local).divideScalar(radius).transformDirection(sea.matrixWorld);

      lookIn -= dt;
      takeBearings();
      const pondLevel = getPondCarve().level;
      // The pond first: beside it, the open sea is behind the village's trees.
      const toPond = pondInSight(camera, sea, radius - EARTH_RADIUS);
      const inSight = toPond || seaInSight(camera, sea, radius - EARTH_RADIUS - tide, tide);
      if (inSight && toPond !== ofPond && amount === 0) { ofPond = toPond; drawn = false; }
      const level = EARTH_RADIUS + (ofPond ? pondLevel : tide);
      const height = radius - level;
      const wanted = mirrorWanted({ eyeHeight: height, seaInSight: inSight, paused: budget.paused });
      budget.step(dt, renderGovernor.pressure(), wanted);
      setMirrorRunning(wanted);
      // Come in only over a picture drawn since the last rest.
      if (!wanted && amount === 0) drawn = false;
      const goal = wanted && drawn && toPond === ofPond ? 1 : 0;
      amount = goal > amount ? Math.min(goal, amount + dt / EASE_S) : Math.max(goal, amount - dt / EASE_S);
      dt = 0;
      if (wanted && (frame++ % budget.every === 0 || !drawn)) draw(camera, sea, height, level);
      const on = amount * mirrorHeightFade(height);
      u.uWmOn.value = ofPond ? 0 : on;
      pondMirrorOn.value = ofPond ? on : 0;
    }

    mirror.current = { step: (d) => { dt += d; } };
    const before = scene.onBeforeRender;
    scene.onBeforeRender = beforeRender as typeof scene.onBeforeRender;
    return () => {
      mirror.current = null;
      scene.onBeforeRender = before;
      setMirrorRunning(false);
      detachMirrorPicture();
      target.depthTexture?.dispose();
      target.dispose();
    };
  }, [gl, scene, get]);

  useFrame((_, dt) => mirror.current?.step(dt));
  return null;
}

let skyGroup: THREE.Group | null = null;

/**
 * The sky itself: air, stars and constellations. The water already reflects it by
 * following R (`wrSky`), so it is left out of the mirror's picture, where it
 * would cover the rays that meet nothing.
 */
export function MirrorSky({ children }: { children: ReactNode }): JSX.Element {
  return <group ref={(g) => { skyGroup = g; }}>{children}</group>;
}

/**
 * Bodies the viewer cannot see directly but the water can: in first person
 * your own body is behind your eyes, yet it stands over the water. Mounted
 * only while the mirror runs, and it casts no shadow, as before.
 */
export function MirrorOnly({ children }: { children: ReactNode }): JSX.Element | null {
  const on = useSyncExternalStore(subscribeMirrorRunning, isMirrorRunning, () => false);
  const ref = useRef<THREE.Group>(null);
  // Meshes can mount late (models, labels), so the small group is walked
  // each frame before anything is drawn.
  useFrame(() => {
    ref.current?.traverse((o) => {
      o.layers.set(MIRROR_ONLY_LAYER);
      o.userData.sunShadow = false;
      o.castShadow = false;
    });
  });
  return on ? <group ref={ref}>{children}</group> : null;
}
