/** Two static meshes for the Magical Eye: faceted stone and emissive inlay.
 * No new lights, textures, timers or per-frame allocations. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  DRAGON_ROOST_BLOCKS, DRAGON_ROOST_PROFILE, DRAGON_ROOST_RADIUS_M,
  DRAGON_ROOST_SEGMENTS, DRAGON_ROOST_TOP_M, roostVertexScale, roostOutlineRadius, type RoostBlock,
} from '@/lib/brain/dragonRoost';

function colored(geometry: THREE.BufferGeometry, color: string, facets = false) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  g.deleteAttribute('uv');
  const p = g.getAttribute('position'), c = new THREE.Color(color);
  const colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) {
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
    const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    const shade = facets ? 0.78 + 0.22 * (0.5 + 0.5 * Math.sin(x * 1.7 + z * 0.85)) : 1;
    for (let k = 0; k < 3; k++) colors.set([c.r * shade, c.g * shade, c.b * shade], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
function merged(parts: THREE.BufferGeometry[]) {
  const g = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  g.computeBoundingSphere();
  return g;
}

function triangles(vertices: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.computeVertexNormals();
  return g;
}
function ringPoint(r: number, height: number, i: number): number[] {
  const theta = i * 2 * Math.PI / DRAGON_ROOST_SEGMENTS;
  const rr = r * roostVertexScale(i % DRAGON_ROOST_SEGMENTS);
  return [rr * Math.sin(theta), height, rr * Math.cos(theta)];
}
function wallGeometry(b: RoostBlock, y: number) {
  if (!b.taper) return new THREE.BoxGeometry(b.halfX * 2, b.top - b.bottom, b.halfZ * 2)
    .translate(b.x, y + (b.top + b.bottom) / 2, b.z);
  const positions: number[] = [];
  const corners = (height: number, scale: number) => [
    [b.x - b.halfX * scale, y + height, b.z - b.halfZ * scale],
    [b.x - b.halfX * scale, y + height, b.z + b.halfZ * scale],
    [b.x + b.halfX * scale, y + height, b.z + b.halfZ * scale],
    [b.x + b.halfX * scale, y + height, b.z - b.halfZ * scale],
  ];
  const base = corners(b.bottom, 1), top = corners(b.top, b.taper);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    positions.push(...base[i], ...base[j], ...top[j], ...base[i], ...top[j], ...top[i]);
  }
  positions.push(...top[0], ...top[1], ...top[2], ...top[0], ...top[2], ...top[3]);
  return triangles(positions);
}

export function buildDragonRoostGeometry() {
  const rock: THREE.BufferGeometry[] = [];
  const light: THREE.BufferGeometry[] = [];
  const halo: THREE.BufferGeometry[] = [];
  const throne: THREE.BufferGeometry[] = [];
  const y = DRAGON_ROOST_TOP_M;
  // Each faceted ring shares its exact uneven outline and profile with
  // the physics. No separate collision cone or floating cap.
  const shades = ['#555866', '#424652', '#303745', '#202835'];
  for (let i = 1; i < DRAGON_ROOST_PROFILE.length; i++) {
    const a = DRAGON_ROOST_PROFILE[i - 1], b = DRAGON_ROOST_PROFILE[i];
    const v: number[] = [];
    for (let j = 0; j < DRAGON_ROOST_SEGMENTS; j++) {
      const p = ringPoint(a.r, a.y, j), q = ringPoint(a.r, a.y, j + 1);
      const r = ringPoint(b.r, b.y, j), t = ringPoint(b.r, b.y, j + 1);
      v.push(...p, ...r, ...t, ...p, ...t, ...q);
    }
    rock.push(colored(triangles(v), shades[i - 1], true));
  }
  const top: number[] = [];
  for (let i = 0; i < DRAGON_ROOST_SEGMENTS; i++) {
    top.push(0, y, 0, ...ringPoint(DRAGON_ROOST_RADIUS_M, y, i), ...ringPoint(DRAGON_ROOST_RADIUS_M, y, i + 1));
  }
  rock.push(colored(triangles(top), '#696c78', true));

  // Angled and faceted basalt chimneys replace ordinary rectangular walls.
  for (const block of DRAGON_ROOST_BLOCKS) (block.x >= -3 && block.x <= 3 ? throne : rock).push(colored(wallGeometry(block, y), block.color));
  // A slim pale summit floor inlay rather than another support surface.
  for (const [r, color] of [[8.25, '#a79c84'], [9.1, '#424654']] as const) {
    rock.push(colored(new THREE.TorusGeometry(r, 0.035, 4, 64)
      .rotateX(Math.PI / 2).translate(0, y + 0.04, -8), color));
  }

  // The eye is a three-dimensional luminous emblem between the walls.
  // Love (gold) and Death (violet) share a single dark pupil.
  const eyeY = y + 16.2, eyeZ = -8.4;
  const gold = '#ffbd59', violet = '#d790ff';
  for (const side of [-1, 1]) {
    const color = side < 0 ? gold : violet;
    for (const sign of [-1, 1]) {
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(side * 12.7, eyeY, eyeZ),
        new THREE.Vector3(side * 6.4, eyeY + sign * 5.3, eyeZ),
        new THREE.Vector3(0, eyeY + sign * 5.3, eyeZ),
      );
      light.push(colored(new THREE.TubeGeometry(curve, 18, 0.32, 6, false), color));
      halo.push(colored(new THREE.TubeGeometry(curve, 18, 0.92, 6, false), color));
    }
    const iris = new THREE.TorusGeometry(4.55, 0.23, 6, 36, Math.PI);
    iris.rotateZ(side < 0 ? Math.PI / 2 : -Math.PI / 2);
    iris.translate(0, eyeY, eyeZ + 0.05);
    light.push(colored(iris, color));
  }
  rock.push(colored(new THREE.SphereGeometry(1, 32, 16).scale(4.3, 4.3, 0.6)
    .translate(0, eyeY, eyeZ), '#111224'));
  light.push(colored(new THREE.SphereGeometry(1, 12, 8).scale(0.35, 3.5, 0.12)
    .translate(0, eyeY, eyeZ + 0.65), '#fff0cb'));
  // The poem's rainbows lie below the throne. Seven thin veins emerge
  // from the water along the actual front rock face, never a floating ring.
  const spectrum = ['#d95d75', '#e9a354', '#ecda71', '#80c994', '#69bce2', '#7c81dc', '#c785d9'];
  for (let i = 0; i < spectrum.length; i++) {
    const theta = -0.13 + i * 0.041;
    const scale = roostOutlineRadius(theta);
    const pt = (r: number, h: number) => new THREE.Vector3((r * scale + 0.10) * Math.sin(theta), h + 0.07, (r * scale + 0.10) * Math.cos(theta));
    const line = new THREE.LineCurve3(pt(87.6, -1.16), pt(78, 6.94));
    light.push(colored(new THREE.TubeGeometry(line, 1, 0.23, 5, false), spectrum[i]));
  }
  return { rock: merged(rock), light: merged(light), halo: merged(halo), throne: merged(throne) };
}
