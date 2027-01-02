/**
 * CarvedCellsLayer — renders every dug pit on the planet.
 *
 * A pit is a real opening: the ground is cut away over it
 * (`pitHoleBinding.ts`) and this draws what is below — coloured wall bands
 * for each Earth shell the hole has passed through, and a floor tinted with
 * the current shell. The walls meet the drawn ground all the way round, so
 * there is no rim laid on top. A pit being filled shows a Dirt floor, and one
 * grassing over a green floor that rises until the pit is gone. Salt scoops
 * are the same thing, shallow, until high water washes them away.
 *
 * Only the holes nearest the viewer are open, and exactly those are drawn: an
 * opening with no walls under it would show the inside of the planet.
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { shapedWalls } from '@/lib/world/groundWalls';
import {
  PIT_RADIUS_M,
  carvedPits,
  listCarvedCells,
  hydrateCarvedCells,
  subscribeCarvedCells,
  settleCarvedCells,
  type CarvedCell,
} from '@/lib/world/carvedCellsStore';
import { DIG_STRATA, isRockShell } from '@/lib/world/digStrata';
import { EARTH_RADIUS, earthLocalToWorld, getEarthPose, quatRotate, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { HORIZON_FADE_OUTER } from '@/lib/brain/horizonFade';
import { listSaltScoops, SCOOP_DEPTH_M, SCOOP_RADIUS_M, type SaltScoop } from '@/lib/world/saltScoops';
import { underwaterUniforms } from '@/components/brain/sea/underwaterBinding';
import { MAX_PIT_HOLES, pitHoleUniforms } from '@/components/world/pitHoleBinding';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';

const SIDES = 32;
/** The wall polygon is drawn just outside the round cut, so no gap shows. */
const WALL_FIT = 1 / Math.cos(Math.PI / SIDES);
const SAND = '#b5a077';
const WET_SAND = '#8f7b58';

/** Element-derived wall tint per shell id. */
export const SHELL_COLORS: Record<string, string> = {
  grass: '#5f9e4a',
  soil: '#7b5a34',
  dirt: '#5d422a',
  mixed_earth: '#6a5847',
  bedrock: '#8b8f99',
  coal: '#2b2b30',
  oil: '#241d16',
  mixed_minerals: '#7e6f8a',
  gold: '#d4a72c',
  platinum: '#cfd6df',
  diamond_upper: '#a8e6ef',
  aquifer: '#3f8fd0',
  obsidian: '#1b1622',
  lava: '#ff5a1f',
};

export function shellColor(shellId: string): string {
  return SHELL_COLORS[shellId] ?? '#6a5847';
}

interface Band { color: string; top: number; bottom: number; grain: number }

/** How the drawn earth is grained: loose, rock, rock with gold in it, or cut diamond. */
const grainOf = (shellId: string): number => (
  shellId === 'diamond_upper' ? 3 : shellId === 'gold' ? 2 : isRockShell(shellId) ? 1 : 0
);

/** One segment per shell the pit has crossed (depths below the mouth, m). */
function shellBands(depth: number): Band[] {
  const out: Band[] = [];
  for (const s of DIG_STRATA) {
    if (s.top >= depth) break;
    out.push({ color: shellColor(s.id), top: s.top, bottom: Math.min(depth, s.bottom), grain: grainOf(s.id) });
  }
  return out;
}

/**
 * The walls and floor of a hole, in a frame whose +Y is straight up at its
 * centre and whose origin is the ground there. The top edge follows the
 * drawn ground round the mouth.
 */
function buildHoleGeometry(normal: Vec3, radius: number, depth: number, bands: Band[], floor: string, floorGrain = 0): THREE.BufferGeometry {
  const turn = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(...normal),
  );
  const e1 = new THREE.Vector3(1, 0, 0).applyQuaternion(turn);
  const e2 = new THREE.Vector3(0, 0, 1).applyQuaternion(turn);
  const centreR = EARTH_RADIUS + groundElevationAt(normal);
  const wall = radius * WALL_FIT;
  const rim = Array.from({ length: SIDES }, (_, i) => {
    const a = (i / SIDES) * Math.PI * 2;
    const x = Math.cos(a) * wall;
    const z = Math.sin(a) * wall;
    const at = new THREE.Vector3(...normal).multiplyScalar(centreR).addScaledVector(e1, x).addScaledVector(e2, z).normalize();
    const r = EARTH_RADIUS + groundElevationAt([at.x, at.y, at.z]);
    const y = at.multiplyScalar(r).dot(new THREE.Vector3(...normal)) - centreR;
    return { x, z, y: Math.max(y, -depth) };
  });

  const positions: number[] = [];
  const colors: number[] = [];
  const grains: number[] = [];
  let grain = 0;
  const tint = new THREE.Color();
  const vertex = (x: number, y: number, z: number) => {
    positions.push(x, y, z);
    colors.push(tint.r, tint.g, tint.b);
    grains.push(grain);
  };
  bands.forEach((band, b) => {
    tint.set(band.color);
    grain = band.grain;
    for (let i = 0; i < SIDES; i++) {
      const p = rim[i];
      const q = rim[(i + 1) % SIDES];
      const top = (v: { y: number }) => (b === 0 ? v.y : Math.min(v.y, -band.top));
      const bottom = (v: { y: number }) => Math.min(v.y, -band.bottom);
      vertex(p.x, top(p), p.z); vertex(q.x, top(q), q.z); vertex(q.x, bottom(q), q.z);
      vertex(p.x, top(p), p.z); vertex(q.x, bottom(q), q.z); vertex(p.x, bottom(p), p.z);
    }
  });
  tint.set(floor);
  grain = floorGrain;
  for (let i = 0; i < SIDES; i++) {
    const p = rim[i];
    const q = rim[(i + 1) % SIDES];
    vertex(0, -depth, 0); vertex(q.x, -depth, q.z); vertex(p.x, -depth, p.z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aGrain', new THREE.Float32BufferAttribute(grains, 1));
  geo.computeVertexNormals();
  return geo;
}

/**
 * The walls' material: loose earth, rock with cracks, gold
 * in the vein, and facets of diamond at the bottom. One for every hole.
 */
const earthMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
earthMaterial.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute float aGrain;
      varying float vGrain;
      varying vec3 vEarthPos;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vGrain = aGrain;
      vEarthPos = position;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying float vGrain;
      varying vec3 vEarthPos;
      float gHash(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float gNoise(vec3 x) {
        vec3 i = floor(x); vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(gHash(i), gHash(i + vec3(1,0,0)), f.x), mix(gHash(i + vec3(0,1,0)), gHash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(gHash(i + vec3(0,0,1)), gHash(i + vec3(1,0,1)), f.x), mix(gHash(i + vec3(0,1,1)), gHash(i + vec3(1,1,1)), f.x), f.y),
          f.z);
      }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 p = vEarthPos + 64.0;
        float coarse = gNoise(p * 4.1);
        float fine = gNoise(p * 27.0);
        float rock = step(0.5, vGrain);
        float loose = 0.72 + 0.3 * coarse + 0.26 * fine;
        // Cracks run where the noise crosses its middle.
        float crack = smoothstep(0.0, 0.035, abs(gNoise(p * vec3(2.6, 4.7, 2.6)) * 0.8 + fine * 0.2 - 0.5));
        float hard = (0.55 + 0.5 * coarse + 0.2 * fine) * mix(0.35, 1.0, crack);
        diffuseColor.rgb *= mix(loose, hard, rock);
        // Gold sits in grey host rock, in veins and flecks.
        float vein = smoothstep(0.52, 0.62, gNoise(p * vec3(4.4, 8.0, 4.4) + 9.0) * 0.85 + fine * 0.15);
        vec3 host = vec3(0.22, 0.21, 0.23) * hard;
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(host, diffuseColor.rgb * 1.5, vein), step(1.5, vGrain));
        // Diamond: flat facets, each catching the light its own way as you move.
        if (vGrain > 2.5) {
          vec2 q = p.xz * 3.2;
          vec2 cell = floor(q);
          float near = 9.0; float next = 9.0; float id = 0.0;
          for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
            vec2 c = cell + vec2(float(i), float(j));
            vec2 d = c + vec2(gHash(vec3(c, 1.0)), gHash(vec3(c, 2.0))) - q;
            float l = dot(d, d);
            if (l < near) { next = near; near = l; id = gHash(vec3(c, 3.0)); }
            else if (l < next) next = l;
          }
          float edge = 1.0 - smoothstep(0.0, 0.05, sqrt(next) - sqrt(near));
          float glint = pow(0.5 + 0.5 * sin(id * 40.0 + dot(normalize(vViewPosition), vec3(9.0, 7.0, 5.0))), 6.0);
          diffuseColor.rgb = vColor.rgb * (0.5 + 0.45 * id) + vec3(0.7) * edge * 0.5 + vec3(0.6) * glint;
        }
      }`)
    // Little sun gets down a shaft, so the viewer's own lamp shows the layers.
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float below = max(0.0, -vEarthPos.y);
      float away = length(vViewPosition);
      float facing = 0.45 + 0.55 * abs(dot(normal, normalize(vViewPosition)));
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.93, 0.82) * 0.85 * facing
        * smoothstep(0.0, 1.5, below) / (1.0 + 0.012 * away * away);`)
    .replace('#include <aomap_fragment>', `#include <aomap_fragment>
      reflectedLight.directDiffuse *= exp(-0.45 * below);
      reflectedLight.directSpecular *= exp(-0.45 * below);`);
};

interface Opening { key: string; normal: Vec3; radius: number; lift: number; depth: number; hole: ReactElement }

const up = new THREE.Vector3();
const toEye = new THREE.Vector3();

export function CarvedCellsLayer() {
  const [cells, setCells] = useState<CarvedCell[]>([]);
  const [scoops, setScoops] = useState<SaltScoop[]>([]);
  /** Keys of the open holes, nearest first. */
  const [near, setNear] = useState<string[]>([]);
  const nextSort = useRef(0);
  const lifts = useRef(new Map<string, number>());

  useEffect(() => {
    hydrateCarvedCells();
    setCells(listCarvedCells());
    return subscribeCarvedCells(() => setCells(listCarvedCells()));
  }, []);

  // Filled pits grass over by themselves: raise their floors every few
  // seconds (a no-op when none are growing).
  useEffect(() => {
    const id = window.setInterval(() => { settleCarvedCells(); }, 5000);
    return () => window.clearInterval(id);
  }, []);

  // New salt marks appear, and high water takes old ones.
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = listSaltScoops();
      setScoops((prev) => (prev.length === next.length && prev.every((s, i) => s.id === next[i].id) ? prev : next));
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  // Close every opening when the layer goes.
  useEffect(() => () => {
    for (const v of pitHoleUniforms.uPitHoles.value) v.w = 0;
    for (const v of underwaterUniforms.uUwPits.value) v.w = 0;
  }, []);

  const openings = useMemo(() => {
    const liftOf = (key: string, normal: Vec3) => {
      let lift = lifts.current.get(key);
      if (lift === undefined) lifts.current.set(key, lift = groundElevationAt(normal));
      return lift;
    };
    const all = new Map<string, Opening>();
    for (const c of cells) {
      all.set(c.cellKey, {
        key: c.cellKey, normal: c.normal, radius: PIT_RADIUS_M, lift: liftOf(c.cellKey, c.normal), depth: c.depth,
        hole: <Pit key={c.cellKey} cell={c} />,
      });
    }
    for (const s of scoops) {
      const key = `scoop:${s.id}`;
      all.set(key, {
        key, normal: s.normal, radius: SCOOP_RADIUS_M, lift: liftOf(key, s.normal), depth: SCOOP_DEPTH_M,
        hole: <Scoop key={key} scoop={s} />,
      });
    }
    return all;
  }, [cells, scoops]);
  useEffect(() => { nextSort.current = 0; }, [openings]);

  const open = useMemo(
    () => near.map((key) => openings.get(key)).filter((o): o is Opening => !!o),
    [near, openings],
  );

  useFrame(({ camera, clock }) => {
    // The walker stands in the same holes that are drawn.
    getBrainPhysics().setPits(carvedPits);
    getBrainPhysics().setShapedWalls(shapedWalls);
    const pose = getEarthPose();
    if (clock.elapsedTime >= nextSort.current) {
      nextSort.current = clock.elapsedTime + 0.25;
      const next = [...openings.values()]
        .map((o) => {
          const r = EARTH_RADIUS + o.lift;
          const w = earthLocalToWorld([o.normal[0] * r, o.normal[1] * r, o.normal[2] * r], pose);
          const u = quatRotate(pose.spinQuat, o.normal);
          up.set(u[0], u[1], u[2]);
          toEye.set(camera.position.x - w[0], camera.position.y - w[1], camera.position.z - w[2]);
          // To the nearest point of the shaft, so its depth never closes it over whoever is down it.
          const along = Math.min(0, Math.max(-o.depth, toEye.dot(up)));
          return { key: o.key, d: toEye.addScaledVector(up, -along).length() };
        })
        .filter((e) => e.d < HORIZON_FADE_OUTER)
        .sort((a, b) => a.d - b.d)
        .slice(0, MAX_PIT_HOLES)
        .map((e) => e.key);
      setNear((prev) => (prev.length === next.length && prev.every((k, i) => k === next[i]) ? prev : next));
    }
    const holes = pitHoleUniforms.uPitHoles.value;
    for (let i = 0; i < holes.length; i++) {
      const o = open[i];
      if (o) holes[i].set(o.normal[0], o.normal[1], o.normal[2], o.radius);
      else holes[i].w = 0;
    }
    // The water keeps out of the nearest holes; theirs is a world direction.
    const deep = open.filter((o) => o.radius === PIT_RADIUS_M);
    const dry = underwaterUniforms.uUwPits.value;
    for (let i = 0; i < dry.length; i++) {
      const o = deep[i];
      if (!o) { dry[i].w = 0; continue; }
      const n = quatRotate(pose.spinQuat, o.normal);
      dry[i].set(n[0], n[1], n[2], o.radius * WALL_FIT * 1.02);
    }
  });

  return <>{open.map((o) => o.hole)}</>;
}

/** Keeps a hole's mesh welded to the turning ground. */
function Hole({ normal, geometry }: { normal: Vec3; geometry: THREE.BufferGeometry }) {
  const mesh = useRef<THREE.Mesh>(null);
  const lift = useMemo(() => groundElevationAt(normal), [normal]);
  const turn = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...normal)),
    [normal],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const pose = getEarthPose();
    const r = EARTH_RADIUS + lift;
    const at = earthLocalToWorld([normal[0] * r, normal[1] * r, normal[2] * r], pose);
    m.position.set(at[0], at[1], at[2]);
    // The planet's turn, then the hole's own, so its edge never slips round.
    m.quaternion.set(pose.spinQuat[0], pose.spinQuat[1], pose.spinQuat[2], pose.spinQuat[3]).multiply(turn);
  });

  return <mesh ref={mesh} geometry={geometry} material={earthMaterial} />;
}

function Pit({ cell }: { cell: CarvedCell }) {
  const geometry = useMemo(
    () => buildHoleGeometry(cell.normal, PIT_RADIUS_M, cell.depth, shellBands(cell.depth), shellColor(cell.shellId), grainOf(cell.shellId)),
    [cell.normal, cell.depth, cell.shellId],
  );
  return <Hole normal={cell.normal} geometry={geometry} />;
}

function Scoop({ scoop }: { scoop: SaltScoop }) {
  const geometry = useMemo(
    () => buildHoleGeometry(
      scoop.normal,
      SCOOP_RADIUS_M,
      SCOOP_DEPTH_M,
      [{ color: SAND, top: 0, bottom: SCOOP_DEPTH_M, grain: 0 }],
      WET_SAND,
    ),
    [scoop.normal],
  );
  return <Hole normal={scoop.normal} geometry={geometry} />;
}

export default CarvedCellsLayer;
