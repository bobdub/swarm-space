import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  EARTH_RADIUS,
  EARTH_SPHERE_RINGS,
  EARTH_SPHERE_SEGMENTS,
  getEarthPose,
  getEarthPoseTime,
  MOON_RADIUS,
  WORLD_SCALE,
  worldPosToLocalNormal,
} from '@/lib/brain/earth';
import { getVolcanoOrgan, SHARED_VOLCANO_ANCHOR_ID } from '@/lib/brain/volcanoOrgan';
import { buildCraterPatchGeometry, buildPondPatchGeometry, buildPondSurfaceGeometry, buildTerrainGeometry } from '@/lib/brain/terrainGeometry';
import { getCraterCarve } from '@/lib/brain/craterCarve';
import { POND_RIM_M } from '@/lib/brain/nature/pond';
import { getPondCarve } from '@/lib/brain/nature/pondCarve';
import { OBSERVATION_PALETTES, detectDefaultChannel } from '@/lib/brain/observationBias';
import { COSMO_COMPOUNDS, hexToRgb01 } from '@/lib/brain/cosmoChemistry';
import { volcanoLavaRadius } from '@/lib/brain/volcanoEffects';
import { getMantlePressure } from '@/lib/brain/lavaMantle';
import { ventGlowAt } from '@/lib/brain/eruptionCycle';
import { swellPhases, tideFrameAt } from '@/lib/brain/sea/seaSurface';
import { makeSeaMaterial } from '@/components/brain/sea/seaMaterial';
import { WATER_OPTICS_GLSL } from '@/lib/brain/sea/waterOptics';
import { underwaterUniforms } from '@/components/brain/sea/underwaterBinding';
import { groundMaterials, setPondMesh, setSeaMesh } from '@/components/brain/sea/waterMirrorBinding';
import {
  CELESTIAL_RAY_GLSL,
  SUN_SHADOW_GLSL,
  celestialRayUniforms,
  sunShadowUniforms,
} from '@/components/brain/sunShadowBinding';
import { lunarEclipse } from '@/lib/brain/celestialRay';
import { seaStateFor } from '@/lib/brain/sea/vessel';
import { weatherCurvatureBoost, windAt } from '@/lib/world/weather';
import { BEACH_LOW_M, BEACH_TOP_M } from '@/lib/brain/beach';

/**
 * Procedural blue-green Earth with shared-pose solar lighting. The
 * shader colours land/ocean from a low-frequency noise of the sphere's
 * unit-vector position so it looks alive without external assets.
 */
const earthVertex = /* glsl */ `
  varying vec3 vNormalLocal;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying float vContinents;
  varying float vVolcano;
  // Terrain is baked per vertex in JS (src/lib/brain/terrainMesh.ts): the
  // position attribute is ALREADY displaced by land lift + volcano cone,
  // and physics intersects these very triangles. The GPU no longer
  // re-derives the noise in float32 — that second terrain disagreed with
  // the physics floor around coastlines (you stood inside drawn hills).
  attribute float aContinents;
  attribute float aVolcano;

  void main() {
    vNormalLocal = normalize(position);
    // Baked slope normals, rotated into the same frame as Sun and position.
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vContinents = aContinents;
    vVolcano = aVolcano;
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const earthFragment = /* glsl */ `
  varying vec3 vNormalLocal;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying float vContinents;
  varying float vVolcano;
  uniform float uTime;
  uniform vec3 uSunPos;
  uniform vec3 uLavaPos;
  uniform vec3 uLavaColor;
  uniform float uLavaPower;
  // Observation-channel palette (Vector B). Physics classifies the
  // surface; the channel decides RGB. Hard-coded literals are *gone*
  // from the fragment so e.g. a volcano over an ocean reads volcLand,
  // not the underlying ocean blue. Source of truth = OBSERVATION_PALETTES.
  uniform vec3 uColShore;
  uniform vec3 uColLand;
  uniform vec3 uColVolc;
  uniform vec3 uColIce;
  // Volcano descriptor for in-shader volcLand classification — same
  // numbers fed to the vertex pass so visual & physics surface classes
  // can never disagree.
  uniform vec3  uVolcCenter;
  uniform float uVolcBaseR;
  uniform float uVolcHeight;
  uniform float uVolcCraterR;
  uniform float uVolcCraterD;
  uniform float uEarthR;
  // Beach band (m above mean sea level), from beach.ts: the sand a shovel
  // scoops salt from is exactly the sand drawn here.
  uniform float uBeachTop;
  uniform float uBeachLow;
  // The summit crater is cut out of the baked Earth mesh and drawn by the
  // crater patch (same shader, CRATER_PATCH defined) from the carved
  // heights physics walks on (craterCarve.ts). The village pond likewise
  // (POND_PATCH, nature/pondCarve.ts).
  uniform float uCraterHoleCos;
  uniform vec4 uPondHole; // centre (Earth-local unit normal), radius (m)
  ${SUN_SHADOW_GLSL}
  ${CELESTIAL_RAY_GLSL}
  ${WATER_OPTICS_GLSL}

  // Cheap value noise — enough for a believable continents pattern.
  float hash(vec3 p) {
    p = fract(p * vec3(443.8975, 397.2973, 491.1871));
    p += dot(p, p.yzx + 19.19);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), u.x),
          mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), u.x), u.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), u.x),
          mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), u.x), u.y),
      u.z);
  }

  void main() {
    vec3 n = normalize(vNormalLocal);
#if !defined(CRATER_PATCH) && !defined(POND_PATCH)
    if (dot(n, uVolcCenter) > uCraterHoleCos) discard;
    if (distance(n, uPondHole.xyz) * uEarthR < uPondHole.w) discard;
#endif
    // Land / volcano classification comes from the same baked values that
    // displaced the vertices, so colour and height can never disagree.
    float continents = vContinents;
    float landMask = smoothstep(0.48, 0.55, continents);
    vec3 fromCenter = vWorldPos - uUwCenter;
    float volcLift = vVolcano;
    // Shore band — landMask transition zone.
    float shoreMask = smoothstep(0.42, 0.50, continents) * (1.0 - smoothstep(0.50, 0.58, continents));
    // Mix ocean → shore → land, then overlay volcLand where uplift is
    // tall enough to count as dry surface. Polar ice last (latitude wins).
    // The sea floor's own material: sand, then darker silt with depth. The
    // blue over it is the water's doing (waterOptics.ts, below).
    float seaDepth = max(0.0, uEarthR - length(vLocalPos));
    vec3 seaFloor = mix(uColShore * 0.85, uColShore * 0.6, smoothstep(2.0, 25.0, seaDepth));
#ifdef POND_PATCH
    // The pond's bed: turf to the waterline, then wet sand, then the dark
    // silt that settles where still water is deep.
    float pondDepth = uwDepth(fromCenter);
    landMask *= 1.0 - smoothstep(-0.05, 0.08, pondDepth);
    seaFloor = mix(uColShore * 0.75, uColShore * 0.38, smoothstep(0.1, 1.5, pondDepth));
#endif
    vec3 col = mix(seaFloor, uColShore, shoreMask);
    col = mix(col, uColLand, landMask);
    float volcMask = smoothstep(2.0, 8.0, volcLift);
    col = mix(col, uColVolc, volcMask);
    float polar = smoothstep(0.78, 0.92, abs(n.y));
    // Beach: one band of the drawn ground's own height, from wet sand just
    // under the waterline to a crisp edge with the grass at uBeachTop.
    float elev = length(vLocalPos) - uEarthR;
    float beachMask = smoothstep(uBeachLow - 0.3, uBeachLow, elev)
      * (1.0 - smoothstep(uBeachTop - 0.12, uBeachTop + 0.12, elev))
      * (1.0 - volcMask) * (1.0 - polar);
    vec3 sand = uColShore * 1.12;
    col = mix(col, sand, beachMask);
    col = mix(col, uColIce, polar);

    // Near-camera ground detail: a high-frequency noise octave that only
    // contributes when the viewer is close. From orbit you see continents;
    // standing on the surface you see grass/dirt variation under your feet.
    float dist = length(cameraPosition - vWorldPos);
    float nearMix = 1.0 - smoothstep(5.0, 400.0, dist);
    if (nearMix > 0.001) {
      // Multi-octave ground detail across grass-blade → boulder scales.
      // Sample in Earth-LOCAL space so the painted dirt rotates *with*
      // the planet's spin. Sampling in world space made the grass slide
      // under the player's feet every frame — read as "sinking through
      // the floor" even though physics had them pinned to the shell.
      float micro1 = noise(vLocalPos * 0.8);
      float micro2 = noise(vLocalPos * 4.0);
      float micro3 = noise(vLocalPos * 18.0);
      float micro = micro1 * 0.5 + micro2 * 0.3 + micro3 * 0.2;
      // Ground micro-variation tinted by the channel's land color so
      // grass/dirt match the orbit-distance land color exactly.
      vec3 grassDark = uColLand * 0.55;
      vec3 grassLight = uColLand * 1.25;
      vec3 dirt = uColShore;
      vec3 groundCol = mix(grassDark, grassLight, micro);
      groundCol = mix(groundCol, dirt, smoothstep(0.65, 0.85, micro2));
      // Where the planet shader said "land", paint ground. Out at sea the
      // terrain is the sea floor under the see-through water surface.
      vec3 seaBed = seaFloor * (0.75 + micro * 0.4);
      // Basalt/ash retains its volcanic material even at walking distance.
      vec3 volcanicStone = uColVolc * (0.55 + micro * 0.65);
      vec3 surfaceCol = mix(seaBed, groundCol, landMask);
      surfaceCol = mix(surfaceCol, volcanicStone, volcMask);
      // Sand: fine ripples, darker where the sea wets it.
      float wet = 1.0 - smoothstep(-0.1, 0.45, elev);
      vec3 drySand = sand * (0.9 + micro2 * 0.16 + micro3 * 0.08);
      vec3 beachCol = mix(drySand, drySand * 0.72, wet);
      surfaceCol = mix(surfaceCol, beachCol, beachMask);
      surfaceCol = mix(surfaceCol, uColIce * (0.85 + micro * 0.15), polar);
      col = mix(col, surfaceCol, nearMix);
    }

    // Sun direction derived from the real scene Sun's world position —
    // no abstract sky box, no painted sun. The lit hemisphere of Earth
    // matches wherever the <pointLight> actually is.
    vec3 nW = normalize(vNormalWorld);
    vec3 lightDir = normalize(uSunPos - vWorldPos);
    float diff = max(dot(nW, lightDir), 0.0);
    // By night the same sunlight arrives second hand, scattered off the
    // Moon's regolith (celestialRay.ts).
    vec3 moonlight = moonlightAt(vWorldPos, nW, uSunPos);
    // The same rays every lit body reads: where something stands between
    // this ground and the active body (Sun by day, Moon by night), the
    // direct light is gone and sky fill stays.
    // Under water the ray was bent at the surface, so its shadow is looked
    // up where it came through.
    float water = 0.0;
#ifndef CRATER_PATCH
    // Polar ice floats: it is seen dry, whatever lies under it.
    water = max(0.0, uwDepth(fromCenter)) * (1.0 - polar);
#endif
    vec3 toSurface = vec3(0.0);
    if (water > 0.0) {
      vec3 toLight = mix(lightDir, normalize(uMoonPos - vWorldPos), uRayMoon);
      toSurface = uwToSurface(normalize(fromCenter), toLight, water);
    }
    float shade = sunShadow(vWorldPos + toSurface, nW);
    diff *= mix(shade, 1.0, uRayMoon);
    moonlight *= mix(1.0, shade, uRayMoon);
    float ambient = 0.25;
    // This shader lights in display space; water works on linear light.
    vec3 rayLeft = pow(uwLeft(length(toSurface)), vec3(1.0 / 2.2));
    vec3 skyLeft = pow(uwLeft(water * 1.2), vec3(1.0 / 2.2));
    col *= ambient * skyLeft + (diff * 1.1 + moonlight) * rayLeft;
    // Custom terrain shaders do not receive scene point lights automatically.
    // Add local incandescent fill with Lambert incidence and inverse-square falloff.
    vec3 toLava = uLavaPos - vWorldPos;
    float lavaDistanceSq = max(dot(toLava, toLava), 0.01);
    float lavaIncidence = max(dot(normalize(vNormalWorld), normalize(toLava)), 0.0);
    col += uLavaColor * uColVolc * lavaIncidence * uLavaPower / lavaDistanceSq;

    if (water > 0.0) {
      vec3 up = normalize(fromCenter);
      vec3 entering = vec3(ambient + 1.1 * max(dot(up, lightDir), 0.0)) + moonlightAt(vWorldPos, up, uSunPos);
      col = pow(uwSeen(pow(max(col, 0.0), vec3(2.2)), pow(entering, vec3(2.2)), fromCenter, cameraPosition - uUwCenter, water), vec3(1.0 / 2.2));
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

/** Seconds between sea-state reads at the camera (weather moves slowly). */
const SEA_STATE_EVERY_S = 0.5;
/** How far inside the rim the Earth mesh's crater hole starts (m). */
const CRATER_HOLE_OVERLAP_M = 0.6;
/** The same for the pond's bank, which leaves the meadow very gently (m). */
const POND_HOLE_OVERLAP_M = 0.12;
/** Share of the open sea's waves that a few metres of pond can raise. */
const POND_RIPPLE = 0.3;

export function EarthBody() {
  const ref = useRef<THREE.Mesh>(null);
  const groupRef = useRef<THREE.Group>(null);
  const moonGroupRef = useRef<THREE.Group>(null);
  const moonMatRef = useRef<THREE.ShaderMaterial>(null);
  const matRef = useRef<THREE.ShaderMaterial>(null);
  // Spawn Coherence: capture the live pose ONCE at mount so the first
  // painted frame already places Earth at its live center / spin angle.
  // Without this, EarthBody renders at world origin until useFrame's
  // first tick — which is the "spawn in space" flash.
  const initialPose = useMemo(() => getEarthPose(), []);
  const lavaSite = useMemo(() => {
    const organ = getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID);
    return new THREE.Vector3(...organ.centerNormal).multiplyScalar(volcanoLavaRadius(organ) + 0.3);
  }, []);
  const lavaPosition = useMemo(() => new THREE.Vector3(), []);
  const lavaSpin = useMemo(() => new THREE.Quaternion(), []);
  const terrainGeometry = useMemo(() => buildTerrainGeometry(), []);
  useEffect(() => () => terrainGeometry.dispose(), [terrainGeometry]);
  const craterGeometry = useMemo(() => buildCraterPatchGeometry(), []);
  useEffect(() => () => craterGeometry.dispose(), [craterGeometry]);
  const pondBed = useMemo(() => buildPondPatchGeometry(terrainGeometry), [terrainGeometry]);
  useEffect(() => () => pondBed.dispose(), [pondBed]);
  const pondSurface = useMemo(() => buildPondSurfaceGeometry(), []);
  useEffect(() => () => pondSurface.dispose(), [pondSurface]);
  const seaGeometry = useMemo(() => new THREE.SphereGeometry(EARTH_RADIUS, EARTH_SPHERE_SEGMENTS, EARTH_SPHERE_RINGS), []);
  useEffect(() => () => seaGeometry.dispose(), [seaGeometry]);
  // The Moon is placed from the shared-epoch pose (earth.ts), never from
  // local elapsed time, so every peer sees the same Moon in the same phase.
  const initialMoonPos = useMemo<[number, number, number]>(() => [
    initialPose.moon[0] - initialPose.center[0],
    initialPose.moon[1] - initialPose.center[1],
    initialPose.moon[2] - initialPose.center[2],
  ], [initialPose]);
  const uniforms = useMemo(
    () => {
      const organ = getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID);
      const channel = detectDefaultChannel();
      const palette = OBSERVATION_PALETTES[channel];
      const v3 = (rgb: readonly number[]) => new THREE.Vector3(rgb[0], rgb[1], rgb[2]);
      return {
        ...sunShadowUniforms,
        ...celestialRayUniforms,
        ...underwaterUniforms,
        uTime: { value: 0 },
        // Sourced from the shared-epoch pose Sun (updated each frame) so shader,
        // scene light, and daylight-biased spawn can never disagree.
        uSunPos: { value: new THREE.Vector3(...initialPose.sun) },
        uLavaPos: { value: lavaSite.clone().applyQuaternion(new THREE.Quaternion(...initialPose.spinQuat)).add(new THREE.Vector3(...initialPose.center)) },
        uLavaColor: { value: new THREE.Color('hsl(20, 100%, 58%)') },
        uLavaPower: { value: 8 },
        // Volcano organ — same descriptor as collision + mantle vent.
        uVolcCenter: {
          value: new THREE.Vector3(
            organ.centerNormal[0],
            organ.centerNormal[1],
            organ.centerNormal[2],
          ),
        },
        uVolcBaseR: { value: organ.baseRadius },
        uVolcHeight: { value: organ.height },
        uVolcCraterR: { value: organ.craterRadius },
        uVolcCraterD: { value: organ.craterDepth },
        uEarthR: { value: EARTH_RADIUS },
        uBeachTop: { value: BEACH_TOP_M },
        uBeachLow: { value: BEACH_LOW_M },
        // Hole a little inside the rim: the patch overlaps the mesh there.
        uPondHole: { value: new THREE.Vector4(...getPondCarve().center, POND_RIM_M - POND_HOLE_OVERLAP_M) },
        uCraterHoleCos: { value: Math.cos((getCraterCarve().rimR - CRATER_HOLE_OVERLAP_M) / EARTH_RADIUS) },
        // Observation channel palette — per-channel colors for each
        // physics SurfaceClass. Switching the channel never alters the
        // classification, only the rendered RGB.
        uColShore: { value: v3(palette.shore) },
        uColLand:  { value: v3(palette.land) },
        uColVolc:  { value: v3(palette.volcLand) },
        uColIce:   { value: v3(palette.ice) },
      };
    },
    [initialPose, lavaSite],
  );
  // The carved crater: drawn by the Earth shader itself (shared uniforms,
  // so Sun and lava glow stay in step), without the crater hole.
  const craterMat = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: earthVertex,
    fragmentShader: earthFragment,
    uniforms,
    defines: { CRATER_PATCH: 1 },
    side: THREE.DoubleSide,
    // Wins the thin overlap band at the rim where both surfaces coincide.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }), [uniforms]);
  useEffect(() => () => craterMat.dispose(), [craterMat]);
  // The pond's bed and bank: the Earth shader again, over the pond's hole.
  const pondMat = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: earthVertex,
    fragmentShader: earthFragment,
    uniforms,
    defines: { POND_PATCH: 1 },
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }), [uniforms]);
  useEffect(() => () => pondMat.dispose(), [pondMat]);
  // Moon shader: cratered grey lit by the same Sun. Direction recomputed
  // each frame against the moon's live world position.
  const sea = useMemo(() => makeSeaMaterial(), []);
  useEffect(() => () => sea.mat.dispose(), [sea]);
  const pondWater = useMemo(() => makeSeaMaterial({ pond: true }), []);
  useEffect(() => () => pondWater.mat.dispose(), [pondWater]);
  const pondRef = useRef<THREE.Mesh>(null);
  useEffect(() => { setPondMesh(pondRef.current); return () => setPondMesh(null); }, []);
  const seaRef = useRef<THREE.Mesh>(null);
  useEffect(() => { setSeaMesh(seaRef.current); return () => setSeaMesh(null); }, []);
  useEffect(() => {
    const ground = [matRef.current, craterMat, pondMat].filter((m): m is THREE.ShaderMaterial => !!m);
    ground.forEach((m) => groundMaterials.add(m));
    return () => ground.forEach((m) => groundMaterials.delete(m));
  }, [craterMat, pondMat]);
  const seaStateAt = useRef(-Infinity);
  const swellPhase = useMemo<number[]>(() => [], []);
  const camWorld = useMemo(() => new THREE.Vector3(), []);
  const moonUniforms = useMemo(
    () => ({
      uSunPos: { value: new THREE.Vector3(...initialPose.sun) },
      // 1 while Earth's shadow covers the Moon: the same eclipse that takes
      // moonlight off the ground (celestialRay.ts).
      uEclipse: { value: lunarEclipse(initialPose) },
      // Lunar regolith compound colour — Si/O/Fe/Mg/Al/Ca blend.
      uRegolith: {
        value: new THREE.Vector3(...hexToRgb01(COSMO_COMPOUNDS.moon.color)),
      },
    }),
    [initialPose],
  );

  useFrame(({ camera }, dt) => {
    if (matRef.current) {
      (matRef.current.uniforms.uTime.value as number) += dt;
    }
    // Follow the live Earth pose so the visible planet tracks the field
    // basin written by updateEarthPin(). Spin angle is sourced from the
    // pose so render and physics never disagree.
    const pose = getEarthPose();
    if (groupRef.current) {
      groupRef.current.position.set(pose.center[0], pose.center[1], pose.center[2]);
    }
    if (ref.current) ref.current.rotation.y = pose.spinAngle;

    // The sea spins with the planet (its swell is fixed to the Earth) and
    // takes its tide and swell from the shared clock.
    if (seaRef.current) seaRef.current.rotation.y = pose.spinAngle;
    const tNow = getEarthPoseTime();
    const tide = tideFrameAt(tNow);
    sea.uniforms.uTideMoon.value.set(tide.moon[0], tide.moon[1], tide.moon[2]);
    sea.uniforms.uTideSun.value.set(tide.sun[0], tide.sun[1], tide.sun[2]);
    swellPhases(tNow, swellPhase);
    sea.uniforms.uSwellPhase.value.set(swellPhase[0], swellPhase[1], swellPhase[2]);
    pondWater.uniforms.uSwellPhase.value.copy(sea.uniforms.uSwellPhase.value);
    // Sea state where the viewer is: the same rule that rocks the boats.
    if (Math.abs(tNow - seaStateAt.current) >= SEA_STATE_EVERY_S) {
      seaStateAt.current = tNow;
      camera.getWorldPosition(camWorld);
      const n = worldPosToLocalNormal([camWorld.x, camWorld.y, camWorld.z], pose);
      const w = windAt(n);
      sea.uniforms.uSea.value = seaStateFor(Math.hypot(w[0], w[1], w[2]), weatherCurvatureBoost(n));
      pondWater.uniforms.uSea.value = sea.uniforms.uSea.value * POND_RIPPLE;
    }

    // The Sun travels with the solar system — keep both shaders lit by
    // its live position.
    if (matRef.current) {
      (matRef.current.uniforms.uSunPos.value as THREE.Vector3).set(pose.sun[0], pose.sun[1], pose.sun[2]);
      lavaSpin.set(...pose.spinQuat);
      lavaPosition.copy(lavaSite).applyQuaternion(lavaSpin);
      lavaPosition.x += pose.center[0];
      lavaPosition.y += pose.center[1];
      lavaPosition.z += pose.center[2];
      (matRef.current.uniforms.uLavaPos.value as THREE.Vector3).copy(lavaPosition);
      // Vent glow follows the shared eruption cycle (faint while the magma
      // rests deep in the conduit); shared mantle pressure shades it.
      matRef.current.uniforms.uLavaPower.value = (1 + 19 * ventGlowAt(tNow))
        * (0.85 + 0.3 * Math.max(0, Math.min(1, getMantlePressure(tNow))));
    }
    if (moonMatRef.current) {
      (moonMatRef.current.uniforms.uSunPos.value as THREE.Vector3).set(pose.sun[0], pose.sun[1], pose.sun[2]);
      moonMatRef.current.uniforms.uEclipse.value = lunarEclipse(pose);
    }

    // Moon orbit from the shared-epoch pose — relative to Earth's group.
    if (moonGroupRef.current) {
      moonGroupRef.current.position.set(
        pose.moon[0] - pose.center[0],
        pose.moon[1] - pose.center[1],
        pose.moon[2] - pose.center[2],
      );
    }
  });

  return (
    <group
      ref={groupRef}
      position={initialPose.center}
    >
      <mesh ref={ref} rotation-y={initialPose.spinAngle}>
        {/* High-tessellation sphere so the volcano vertex displacement
            actually resolves a cone instead of falling between vertices.
            Segment counts come from earth.ts so SURFACE_TESS_CLEARANCE
            (which feeds BODY_SHELL_RADIUS) always matches the rendered
            chord deflection — no more "analytic ground sits 11 m below
            the visible ground" phasing. */}
        <primitive object={terrainGeometry} attach="geometry" />
        <shaderMaterial
          ref={matRef}
          vertexShader={earthVertex}
          fragmentShader={earthFragment}
          uniforms={uniforms}
          side={THREE.DoubleSide}
        />
        {/* Summit crater: the bowl and the open vent mouth, carved from the
            same heights the walker stands on (craterCarve.ts). */}
        <mesh geometry={craterGeometry} material={craterMat} />
        {/* The village pond: its bed, and the still water over it. */}
        <mesh geometry={pondBed} material={pondMat} />
        <mesh ref={pondRef} geometry={pondSurface} material={pondWater.mat} renderOrder={1} onBeforeRender={pondWater.onBeforeRender} />
      </mesh>
      {/* Sea surface at sea level, raised and lowered by the shared tide
          (sea/seaSurface.ts) — the same tide swimmers and boats float on. Out at sea the terrain below is the sea
          floor (shallows → shelf → deep ocean bed), seen through the water;
          over land the terrain is higher and hides this sphere by depth. */}
      <mesh ref={seaRef} renderOrder={1} rotation-y={initialPose.spinAngle} onBeforeRender={sea.onBeforeRender}>
        <primitive object={seaGeometry} attach="geometry" />
        <primitive object={sea.mat} attach="material" />
      </mesh>
      {/* Moon — orbits Earth, lit by the same Sun; what it scatters back
          is the night's celestial ray (lib/brain/celestialRay.ts). */}
      <group ref={moonGroupRef} position={initialMoonPos}>
        <mesh>
          <sphereGeometry args={[MOON_RADIUS, 32, 24]} />
          <shaderMaterial
            ref={moonMatRef}
            uniforms={moonUniforms}
            vertexShader={/* glsl */ `
              varying vec3 vNormalLocal;
              varying vec3 vWorldPos;
              void main() {
                vNormalLocal = normalize(position);
                vec4 wp = modelMatrix * vec4(position, 1.0);
                vWorldPos = wp.xyz;
                gl_Position = projectionMatrix * viewMatrix * wp;
              }
            `}
            fragmentShader={/* glsl */ `
              varying vec3 vNormalLocal;
              varying vec3 vWorldPos;
              uniform vec3 uSunPos;
              uniform vec3 uRegolith;
              uniform float uEclipse;
              float hash(vec3 p) {
                p = fract(p * vec3(443.8975, 397.2973, 491.1871));
                p += dot(p, p.yzx + 19.19);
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
              void main() {
                vec3 n = normalize(vNormalLocal);
                float craters = noise(n * 6.0) * 0.6 + noise(n * 18.0) * 0.3 + noise(n * 40.0) * 0.1;
                // Regolith compound colour modulated by crater shadow noise.
                vec3 dark = uRegolith * 0.55;
                vec3 lite = uRegolith * 1.10;
                vec3 base = mix(dark, lite, craters);
                vec3 lightDir = normalize(uSunPos - vWorldPos);
                float diff = max(dot(n, lightDir), 0.0) * (1.0 - uEclipse);
                // In Earth's shadow the Moon keeps a dim copper glow: sunlight
                // bent and reddened through Earth's air.
                vec3 col = base * (0.12 + diff * 1.0) + base * vec3(0.35, 0.12, 0.05) * uEclipse;
                gl_FragColor = vec4(col, 1.0);
              }
            `}
          />
        </mesh>
        {/* Moonlight is not a light of its own here: it is the celestial
            ray (CelestialLight.tsx) carrying sunlight off the regolith. */}
      </group>
    </group>
  );
}