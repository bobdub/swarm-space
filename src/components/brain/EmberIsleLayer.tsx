/**
 * EmberIsleLayer — the village of Ember's Brew traced on its island: roads,
 * streams and fields marked on the ground, a named signpost at each place, and
 * what stands there: graves, bridges, the troll, the gateway
 * (`lib/brain/emberIsle/emberIslePlan.ts`), and the houses you can walk into
 * (`emberHouses.ts`).
 *
 * One vertex-coloured mesh for the marks, posts and the rest, one for the houses and one for
 * what shines in them, one for the boards, whose names share a single texture, and a few lanterns (`Lamp`), because the
 * days are short this far south. Nothing is sent or stored.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EarthLocalGroup, at, frameQuat } from '@/components/brain/sea/JettyMesh';
import { paintSign } from '@/components/world/NameSign';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { registerSkyBlocker } from '@/lib/brain/skyBlockers';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import type { Vec3 } from '@/lib/brain/earth';
import { registerClearedGround } from '@/lib/brain/nature/clearedGround';
import {
  EMBER_BRIDGES, EMBER_ISLE_NORTH, EMBER_PLACES, EMBER_PROPS, EMBER_TRACES, bridgeAxis, bridgeRise, bridgeRiseAt, emberIsleNormal, onEmberTrace,
  planMetres, planNormal, traceRuns, type EmberBridge, type EmberProp, type TraceKind,
} from '@/lib/brain/emberIsle/emberIslePlan';
import { EMBER_ISLE_CENTRE } from '@/lib/brain/emberIsle/emberIsleSite';
import { emberHouseDecks, emberHouseSites, type HouseSite } from '@/lib/brain/emberIsle/emberHouses';
import { buildEmberHouse } from './emberHouseParts';
import { BRIDGE_COLORS, EMBER_PROP_PARTS, type Part } from './emberIsleProps';
import { EmberBees, EmberFolkLayer } from './EmberFolkLayer';
import { EmberTabletWords } from './EmberTabletWords';
import { Lamp } from './Lamp';
import { useCanvasTexture } from './canvasTexture';

const COLOR: Record<TraceKind, string> = {
  road: '#c9a86a', path: '#b08a55', water: '#4f9fd0', building: '#f1ead6', field: '#8a5a2e',
};
const POST = '#6b4a2b';
/** The marks lie this far over the ground, each kind a little over the last (m). */
const LIFT_M = 0.08;
const POST_M = 2.1;
const BOARD_W = 2.6;
const BOARD_H = 0.65;
const ROW_PX = 128;
const SHEET_W = 512;

/** Positions are kept relative to the island's middle: 1700 m out, 32-bit floats are coarse. */
const middle = at(EMBER_ISLE_CENTRE, 0);

/** A stream's line, ended where the sea takes over. */
function toTheSea(run: [number, number][]): [number, number][] {
  const end = run.findIndex(([x, z]) => groundElevationAt(emberIsleNormal(x, z)) < -0.2);
  return end < 0 ? run : run.slice(0, end + 1);
}

function buildMarks(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  const c = new THREE.Color();
  const p = new THREE.Vector3();
  EMBER_TRACES.forEach((t, order) => {
    if (t.kind === 'building') return; // Its house stands there.
    c.set(COLOR[t.kind]);
    const loop = t.closed && !t.straight;
    for (const run of traceRuns(t)) {
      const line = t.kind === 'water' ? toTheSea(run) : run;
      const last = line.length - 1;
      const base = pos.length / 3;
      line.forEach(([x, z], i) => {
        const before = i > 0 ? line[i - 1] : loop ? line[last - 1] : line[i];
        const after = i < last ? line[i + 1] : loop ? line[1] : line[i];
        const dx = after[0] - before[0], dz = after[1] - before[1];
        const l = Math.hypot(dx, dz) || 1;
        for (const s of [-1, 1]) {
          const w = (s * t.widthM) / 2;
          const n = emberIsleNormal(x + (dz / l) * w, z - (dx / l) * w);
          p.copy(at(n, groundElevationAt(n) + LIFT_M + order * 0.002)).sub(middle);
          pos.push(p.x, p.y, p.z);
          nor.push(...n);
          col.push(c.r, c.g, c.b);
        }
        if (i < last) { const k = base + i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      });
    }
  });
  /** Merge one coloured part, already in the island's own frame. */
  const add = (g: THREE.BufferGeometry, color: string) => {
    c.set(color);
    const base = pos.length / 3;
    pos.push(...g.getAttribute('position').array);
    nor.push(...g.getAttribute('normal').array);
    const count = g.getAttribute('position').count;
    for (let i = 0; i < count; i++) col.push(c.r, c.g, c.b);
    if (g.index) for (const i of g.index.array) idx.push(base + i);
    else for (let i = 0; i < count; i++) idx.push(base + i);
    g.dispose();
  };
  for (const prop of EMBER_PROPS) {
    const matrix = propMatrix(prop);
    for (const [g, color] of EMBER_PROP_PARTS[prop.kind]()) add(g.applyMatrix4(matrix), color);
  }
  for (const b of EMBER_BRIDGES) for (const [g, color] of bridgeParts(b)) add(g, color);
  for (const place of EMBER_PLACES) {
    add(new THREE.CylinderGeometry(0.06, 0.08, POST_M + 0.4, 7).translate(0, (POST_M - 0.4) / 2, 0).applyMatrix4(standMatrix(place.at)), POST);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** A house's own frame on the island: x right, y up from its floor, z out of the front door. */
function houseMatrix({ frame, floor }: HouseSite): THREE.Matrix4 {
  const back = new THREE.Vector3(...frame.forward);
  return new THREE.Matrix4()
    .makeBasis(new THREE.Vector3(...frame.right), new THREE.Vector3(...frame.normal), back.negate())
    .setPosition(at(frame.normal, floor).sub(middle));
}

/** Coloured parts as one mesh. */
function mergeParts(parts: Part[]): THREE.BufferGeometry {
  const c = new THREE.Color();
  const flat = parts.map(([part, color]) => {
    const g = part.index ? part.toNonIndexed() : part;
    if (g !== part) part.dispose();
    g.deleteAttribute('uv');
    c.set(color);
    const count = g.getAttribute('position').count;
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  });
  const merged = mergeGeometries(flat)!;
  for (const g of flat) g.dispose();
  return merged;
}

function buildHouses(): { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const solid: Part[] = [], glow: Part[] = [];
  for (const site of emberHouseSites()) {
    const matrix = houseMatrix(site), made = buildEmberHouse(site);
    for (const [g] of [...made.parts, ...made.glow]) g.applyMatrix4(matrix);
    solid.push(...made.parts); glow.push(...made.glow);
  }
  return { solid: mergeParts(solid), glow: mergeParts(glow) };
}

/** Stands something at a place, its front (+Z) facing down the plan. */
function standMatrix(where: (typeof EMBER_PLACES)[number]['at']): THREE.Matrix4 {
  const normal = planNormal(where);
  return new THREE.Matrix4().compose(
    at(normal, groundElevationAt(normal)).sub(middle), frameQuat(normal, EMBER_ISLE_NORTH), new THREE.Vector3(1, 1, 1),
  );
}

/** Where a prop stands, turned as the plan says. */
const propMatrix = (prop: EmberProp) => standMatrix(prop.at).multiply(new THREE.Matrix4().makeRotationY(prop.turn ?? 0));

/** A bridge's deck in short planks along its arch, with a rail or a parapet each side. */
function bridgeParts(b: EmberBridge): [THREE.BufferGeometry, string][] {
  const out: [THREE.BufferGeometry, string][] = [];
  const [deck, side] = BRIDGE_COLORS[b.look];
  const [mx, mz] = planMetres(b.at);
  const [ax, az] = bridgeAxis(b);
  const step = 0.5;
  const thick = b.look === 'stone' ? 0.45 : 0.14;
  const point = (along: number) => {
    const n = emberIsleNormal(mx + ax * along, mz + az * along);
    return at(n, groundElevationAt(n) + bridgeRise(b, along)).sub(middle);
  };
  for (let s = -b.halfM; s < b.halfM - 1e-6; s += step) {
    const [p, q] = [point(s), point(s + step)];
    const up = emberIsleNormal(mx + ax * (s + step / 2), mz + az * (s + step / 2));
    const turn = new THREE.Matrix4().compose(p.clone().add(q).multiplyScalar(0.5), frameQuat(...slope(up, p, q)), new THREE.Vector3(1, 1, 1));
    const l = p.distanceTo(q) + 0.04;
    out.push([new THREE.BoxGeometry(b.widthM, thick, l).translate(0, -thick / 2, 0).applyMatrix4(turn), deck]);
    for (const k of [-1, 1]) {
      const x = k * (b.widthM / 2 - 0.12);
      if (b.look === 'stone') out.push([new THREE.BoxGeometry(0.28, 0.7, l).translate(x, 0.35, 0).applyMatrix4(turn), side]);
      else out.push([new THREE.BoxGeometry(0.08, 0.08, l).translate(x, 0.85, 0).applyMatrix4(turn), side], [new THREE.BoxGeometry(0.08, 0.85, 0.08).translate(x, 0.42, 0).applyMatrix4(turn), side]);
    }
  }
  return out;
}

/** Up and forward for a plank that runs from `p` to `q`. */
function slope(up: Vec3, p: THREE.Vector3, q: THREE.Vector3): [Vec3, Vec3] {
  const f = q.clone().sub(p).normalize();
  const u = new THREE.Vector3(...up);
  u.addScaledVector(f, -u.dot(f)).normalize();
  return [u.toArray() as Vec3, f.toArray() as Vec3];
}

/** Each board's two faces, showing its own row of the shared sheet of names. */
function buildBoards(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const bar = emberHouseSites().find((s) => s.house.id === 'bar-floor')!;
  EMBER_PLACES.forEach((place, row) => {
    const faces = [0, Math.PI].map((turn) => new THREE.PlaneGeometry(BOARD_W, BOARD_H)
      .translate(0, POST_M - BOARD_H / 2, 0.16).rotateY(turn).applyMatrix4(standMatrix(place.at)));
    // The bar has its name over the door as well.
    if (place.id === 'bar') faces.push(new THREE.PlaneGeometry(BOARD_W, BOARD_H).translate(0, 2.95, bar.house.halfD + 0.06).applyMatrix4(houseMatrix(bar)));
    for (const g of faces) {
      const base = pos.length / 3;
      pos.push(...g.getAttribute('position').array);
      nor.push(...g.getAttribute('normal').array);
      const u = g.getAttribute('uv');
      for (let i = 0; i < u.count; i++) uv.push(u.getX(i), 1 - (row + 1 - u.getY(i)) / EMBER_PLACES.length);
      for (const i of g.index!.array) idx.push(base + i);
      g.dispose();
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** The days are short this far south, so these places have a lantern on their signpost. */
const LANTERNS = ['bar', 'well', 'farm', 'cane', 'sue', 'throne-road', 'frog-bridge', 'stand', 'jill', 'fishing-stand'];
const LANTERN = '#ffc56b';

function Lantern({ id }: { id: string }) {
  const position = useMemo(() => {
    const n = planNormal(EMBER_PLACES.find((p) => p.id === id)!.at);
    return at(n, groundElevationAt(n) + POST_M + 0.32).sub(middle);
  }, [id]);
  return (
    <group position={position}>
      <mesh>
        <sphereGeometry args={[0.15, 12, 8]} />
        <meshBasicMaterial color={LANTERN} />
      </mesh>
      <Lamp color={LANTERN} intensity={14} distance={24} decay={1.4} />
    </group>
  );
}

/** Lit like the ground they lie on, which keeps a quarter of its colour in the dark (`EarthBody`). */
function makeInks(onGround: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, emissive: '#ffffff', emissiveIntensity: 0.14,
    polygonOffset: onGround, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= vColor.rgb;',
    );
  };
  return m;
}

export function EmberIsleLayer() {
  const marks = useMemo(buildMarks, []);
  const boards = useMemo(buildBoards, []);
  const houses = useMemo(buildHouses, []);
  const inks = useMemo(() => makeInks(true), []);
  const paint = useMemo(() => makeInks(false), []);
  useEffect(() => () => {
    for (const it of [marks, boards, houses.solid, houses.glow, inks, paint]) it.dispose();
  }, [marks, boards, houses, inks, paint]);
  // Nobody finds stars through a wall or a roof.
  const walls = useRef<THREE.Mesh>(null);
  useEffect(() => (walls.current ? registerSkyBlocker(walls.current) : undefined), []);
  // The houses' floors, stairs and walls.
  useEffect(() => {
    const offs = emberHouseDecks().map(registerDeckSurface);
    return () => offs.forEach((off) => off());
  }, []);
  // The bridges hold you up; from below you walk under them.
  useEffect(() => {
    const offs = EMBER_BRIDGES.map((b) => registerDeckSurface({
      id: `ember-isle:${b.id}`,
      elevationAt: (n) => {
        const rise = bridgeRiseAt(b, n);
        return rise === null ? null : groundElevationAt(n) + rise;
      },
    }));
    return () => offs.forEach((off) => off());
  }, []);
  // Trees and boulders keep off the roads and the signposts.
  useEffect(() => registerClearedGround(onEmberTrace), []);
  const names = useCanvasTexture(SHEET_W, ROW_PX * EMBER_PLACES.length, useCallback((ctx) => {
    EMBER_PLACES.forEach((place, row) => {
      ctx.save();
      ctx.translate(0, row * ROW_PX);
      paintSign(ctx, SHEET_W, ROW_PX, place.label);
      ctx.restore();
    });
  }, []));
  return (
    <EarthLocalGroup>
      <group position={middle}>
        <mesh geometry={marks} receiveShadow>
          <primitive object={inks} attach="material" />
        </mesh>
        <mesh ref={walls} geometry={houses.solid} material={paint} castShadow receiveShadow dispose={null} />
        <mesh geometry={houses.glow} dispose={null}><meshBasicMaterial vertexColors /></mesh>
        {emberHouseSites().map((site) => site.house.lamp && (
          <Lamp key={site.house.id} color={LANTERN} intensity={16} distance={16} decay={1.4}
            position={new THREE.Vector3(...site.house.lamp).applyMatrix4(houseMatrix(site)).toArray()} />
        ))}
        <EmberTabletWords matrix={propMatrix(EMBER_PROPS.find((p) => p.kind === 'tablet')!)} />
        <EmberFolkLayer middle={middle} />
        <EmberBees middle={middle} />
        {LANTERNS.map((id) => <Lantern key={id} id={id} />)}
        <mesh geometry={boards}>
          <meshStandardMaterial map={names} emissiveMap={names} emissive="#ffffff" emissiveIntensity={0.35} roughness={0.8} />
        </mesh>
      </group>
    </EarthLocalGroup>
  );
}
