/**
 * EmberIsleLayer — the village of Ember's Brew on its island: roads, streams
 * and fields, what stands at each place (`lib/brain/emberIsle/emberIslePlan.ts`:
 * graves with their names, bridges, stalls, fences, the relics out of doors),
 * and the houses you can walk into (`emberHouses.ts`). A place has a signpost
 * only until the thing itself is there.
 *
 * One vertex-coloured mesh for the marks and what stands, one for the houses and one for
 * what shines in them, one for all lettering, which shares a single texture, instanced crops, and a few lanterns (`Lamp`), because the
 * days are short this far south. Nothing is sent or stored.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { EarthLocalGroup, at, frameQuat } from '@/components/brain/sea/JettyMesh';
import { paintSign } from '@/components/world/NameSign';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { registerSkyBlocker } from '@/lib/brain/skyBlockers';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import type { Vec3 } from '@/lib/brain/earth';
import { emberBoatDecks } from '@/lib/brain/emberIsle/emberBoats';
import { emberBankAt, emberWaterGroundAt } from '@/lib/brain/emberIsle/emberWater';
import { registerClearedGround } from '@/lib/brain/nature/clearedGround';
import {
  EMBER_BRIDGES, EMBER_FENCES, EMBER_ISLE_NORTH, EMBER_PLACES, EMBER_PROPS, EMBER_TRACES, bridgeAxis, bridgeRise, bridgeRiseAt, emberIsleNormal, fenceLine, onEmberTrace,
  planMetres, planNormal, traceRuns, type EmberBridge, type EmberProp, type TraceKind,
} from '@/lib/brain/emberIsle/emberIslePlan';
import { EMBER_ISLE_CENTRE } from '@/lib/brain/emberIsle/emberIsleSite';
import { emberHouseDecks, emberHouseSites, type HouseSite } from '@/lib/brain/emberIsle/emberHouses';
import { emberSolidDeck } from '@/lib/brain/emberIsle/emberSolids';
import { buildEmberHouse } from './emberHouseParts';
import { OneByOne } from './OneByOne';
import { emberAnimalDeck } from '@/lib/brain/emberIsle/emberAnimals';
import { EmberAnimalLayer } from './EmberAnimalLayer';
import { EmberCropLayer } from './EmberCropLayer';
import { BOARD_NUDGE, GROUND_NUDGE, MAIL_BOARD, SIGN_ARM, signArm, BRIDGE_COLORS, EMBER_PROP_PARTS, mergeParts, type Part } from './emberIsleProps';
import { EmberBees, EmberFolkLayer } from './EmberFolkLayer';
import { EMBER_SIGNS, signArms } from '@/lib/brain/emberIsle/emberSigns';
import { EmberGraveWords } from './EmberGraveWords';
import { EmberPictureLayer, frameParts } from './EmberPictureLayer';
import { EmberRelicLayer } from './EmberRelicLayer';
import { EmberTabletWords } from './EmberTabletWords';
import { Lamp } from './Lamp';
import { useCanvasTexture } from './canvasTexture';
import { submerge } from './sea/underwaterBinding';

const COLOR: Record<TraceKind, string> = {
  road: '#c9a86a', path: '#b08a55', water: '#4f9fd0', building: '#f1ead6', field: '#6b4a2e', gold: '#c9962e',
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

function buildMarks(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  const c = new THREE.Color();
  const p = new THREE.Vector3();
  EMBER_TRACES.forEach((t, order) => {
    if (t.kind === 'building' || t.kind === 'water') return; // Its house stands there, or real water does.
    c.set(COLOR[t.kind]);
    if (t.kind === 'field') {
      // Turned earth, laid in strips that follow the ground.
      const [[x0, z1], , [x1, z0]] = t.points.map(planMetres);
      const [nx, nz] = [Math.ceil((x1 - x0) / 2), Math.ceil((z1 - z0) / 2)];
      const base = pos.length / 3;
      for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
        const n = emberIsleNormal(x0 + ((x1 - x0) * i) / nx, z0 + ((z1 - z0) * j) / nz);
        p.copy(at(n, groundElevationAt(n) + LIFT_M + order * 0.002)).sub(middle);
        pos.push(p.x, p.y, p.z); nor.push(...n); col.push(c.r, c.g, c.b);
        if (i < nx && j < nz) { const k = base + i * (nz + 1) + j; idx.push(k, k + nz + 1, k + 1, k + 1, k + nz + 1, k + nz + 2); }
      }
      return;
    }
    const loop = t.closed && !t.straight;
    for (const run of traceRuns(t)) {
      const line = run;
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
        // A bridge carries it over the water: nothing of it lies on the river's bed.
        const wet = ([a, b]: [number, number]) => emberWaterGroundAt(emberIsleNormal(a, b)) !== null;
        if (i < last && !wet([x, z]) && !wet(line[i + 1])) { const k = base + i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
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
    for (const [g, color] of EMBER_PROP_PARTS[prop.kind]?.() ?? []) add(g.applyMatrix4(matrix), color);
  }
  for (const { matrix } of signArmsStanding()) add(signArm().applyMatrix4(matrix), '#8a5a30');
  for (const b of EMBER_BRIDGES) for (const [g, color] of bridgeParts(b)) add(g, color);
  for (const f of EMBER_FENCES) for (const [g, color] of fenceParts(f.points)) add(g, color);
  for (const place of EMBER_PLACES) {
    if (!place.signed && !LANTERNS.includes(place.id)) continue;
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

function buildHouses(): { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const solid: Part[] = [], glow: Part[] = [];
  for (const site of emberHouseSites()) {
    const matrix = houseMatrix(site), made = buildEmberHouse(site);
    made.parts.push(...frameParts(site.house));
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

/** Every arm of the signposts at the crossings, in place: along its own +X is the way to go. */
const signArmsStanding = () => Object.keys(EMBER_SIGNS).flatMap((id) => {
  const post = propMatrix(EMBER_PROPS.find((p) => p.id === id)!);
  // On the plan a post faces down it, so right is +X and north is −Z.
  return signArms(id).map(({ name, far, dir }, i) => ({
    name, far,
    matrix: post.clone().multiply(new THREE.Matrix4().makeRotationY(Math.atan2(dir[1], dir[0])).setPosition(0, SIGN_ARM.top - i * SIGN_ARM.step, 0)),
  }));
});

/** A rail fence: a post at each step, two rails between. */
function fenceParts(points: (typeof EMBER_FENCES)[number]['points']): Part[] {
  const out: Part[] = [];
  const line = fenceLine(points).map(([x, z]) => {
    const n = emberIsleNormal(x, z);
    return { n, foot: groundElevationAt(n) };
  });
  line.forEach(({ n, foot }, i) => {
    const stand = new THREE.Matrix4().compose(at(n, foot).sub(middle), frameQuat(n, EMBER_ISLE_NORTH), new THREE.Vector3(1, 1, 1));
    out.push([new THREE.CylinderGeometry(0.055, 0.07, 1.4, 6).translate(0, 0.4, 0).applyMatrix4(stand), i % 2 ? '#7a5a3a' : '#6b4a2b']);
    if (i === 0) return;
    const from = line[i - 1];
    for (const h of [0.45, 0.88]) {
      const [p, q] = [at(from.n, from.foot + h).sub(middle), at(n, foot + h).sub(middle)];
      const turn = new THREE.Matrix4().compose(p.clone().add(q).multiplyScalar(0.5), frameQuat(...slope(n, p, q)), new THREE.Vector3(1, 1, 1));
      out.push([new THREE.BoxGeometry(0.05, 0.11, p.distanceTo(q)).applyMatrix4(turn), '#9a7a52']);
    }
  });
  return out;
}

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
    return at(n, emberBankAt(n) + bridgeRise(b, along)).sub(middle);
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

interface Lettering { text: string; faces: THREE.BufferGeometry[] }

/** Every sign on the island: the bar's name, the two stalls', whose each mailbox is, and the signposts'. */
function letterings(): Lettering[] {
  const board = (w: number, h: number, y: number, z: number, m: THREE.Matrix4) => new THREE.PlaneGeometry(w, h).translate(0, y, z).applyMatrix4(m);
  const bar = emberHouseSites().find((s) => s.house.id === 'bar-floor')!;
  const stall = (id: string) => propMatrix(EMBER_PROPS.find((p) => p.id === id)!);
  return [
    { text: 'Potions of Ale', faces: [board(BOARD_W, BOARD_H, 2.95, bar.house.halfD + 0.06, houseMatrix(bar))] },
    { text: "Don't Spit", faces: [board(2, 0.5, 0.5, 1.27, stall('nates-stand'))] },
    { text: 'Rods and Reels', faces: [board(2, 0.5, 0.5, 1.27, stall('fishing-stand'))] },
    ...EMBER_PROPS.filter((p) => p.kind === 'mailbox').map((p): Lettering => ({
      text: p.name!,
      faces: [0, Math.PI].map((turn) => board(MAIL_BOARD.width, MAIL_BOARD.height, MAIL_BOARD.y, MAIL_BOARD.z, propMatrix(p).multiply(new THREE.Matrix4().makeRotationY(turn)))),
    })),
    ...signArmsStanding().map(({ name, far, matrix }): Lettering => ({
      text: far ? `${name}  ${far}` : name,
      faces: [0, Math.PI].map((turn) => new THREE.PlaneGeometry(SIGN_ARM.face.width, SIGN_ARM.face.height).rotateY(turn)
        .translate(SIGN_ARM.face.x, 0, turn ? 0.069 : 0.071 + SIGN_ARM.thick).applyMatrix4(matrix)),
    })),
    ...EMBER_PLACES.filter((p) => p.signed).map((p): Lettering => ({
      text: p.label,
      faces: [0, Math.PI].map((turn) => new THREE.PlaneGeometry(BOARD_W, BOARD_H).translate(0, POST_M - BOARD_H / 2, 0.16).rotateY(turn).applyMatrix4(standMatrix(p.at))),
    })),
  ];
}

/** Every lettered face, showing its own place on the shared sheet, two in a row. */
function buildBoards(rows: readonly Lettering[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  rows.forEach(({ faces }, i) => {
    const [column, row] = [i % 2, Math.floor(i / 2)], down = Math.ceil(rows.length / 2);
    for (const g of faces) {
      const base = pos.length / 3;
      pos.push(...g.getAttribute('position').array);
      nor.push(...g.getAttribute('normal').array);
      const u = g.getAttribute('uv');
      for (let k = 0; k < u.count; k++) uv.push((column + u.getX(k)) / 2, 1 - (row + 1 - u.getY(k)) / down);
      for (const k of g.index!.array) idx.push(base + k);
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

/** The days are short this far south, so these places have a lantern on a post. */
const LANTERNS = ['bar', 'well', 'farm', 'cane', 'sue', 'throne-road', 'frog-bridge', 'stand', 'jill', 'fishing-stand', 'stump', 'cabin'];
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
    polygonOffset: onGround, polygonOffsetFactor: GROUND_NUDGE.factor, polygonOffsetUnits: GROUND_NUDGE.units,
  });
  m.userData.softGlow = 'emissive';
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= vColor.rgb;',
    );
  };
  // One mesh for the whole island, so its middle says nothing of the plug and the ship's keel in the water.
  submerge(m);
  return m;
}

// Trees and boulders keep off the roads, the fields and every house. From the start, not from
// when the layer is up: a boulder placed before then stood in Farmer Bill's front room.
registerClearedGround(onEmberTrace);

export function EmberIsleLayer({ selfId }: { selfId?: string }) {
  const marks = useMemo(buildMarks, []);
  const rows = useMemo(letterings, []);
  const boards = useMemo(() => buildBoards(rows), [rows]);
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
  // The two boats and the bridges hold you up; from below you walk under them.
  useEffect(() => {
    const offs = [...emberBoatDecks().map(registerDeckSurface), ...EMBER_BRIDGES.map((b) => registerDeckSurface({
      id: `ember-isle:${b.id}`,
      elevationAt: (n) => {
        const rise = bridgeRiseAt(b, n);
        return rise === null ? null : emberBankAt(n) + rise;
      },
    }))];
    return () => offs.forEach((off) => off());
  }, []);
  // Trunks, stumps, stalls and fences.
  useEffect(() => registerDeckSurface(emberSolidDeck()), []);
  // The cows and the wolves, wherever they are.
  useEffect(() => registerDeckSurface(emberAnimalDeck()), []);
  const names = useCanvasTexture(SHEET_W * 2, ROW_PX * Math.ceil(rows.length / 2), useCallback((ctx) => {
    rows.forEach(({ text }, i) => {
      ctx.save();
      ctx.translate((i % 2) * SHEET_W, Math.floor(i / 2) * ROW_PX);
      paintSign(ctx, SHEET_W, ROW_PX, text);
      ctx.restore();
    });
  }, [rows]));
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
        {/* All this at once, with the rest of the world, held the page up for most of a second. */}
        <OneByOne>
          <EmberGraveWords place={propMatrix} />
          <EmberPictureLayer sites={emberHouseSites()} matrixOf={houseMatrix} />
          <EmberTabletWords matrix={propMatrix(EMBER_PROPS.find((p) => p.kind === 'tablet')!)} />
          <EmberCropLayer middle={middle} material={paint} />
          <EmberRelicLayer middle={middle} selfId={selfId} grave={propMatrix(EMBER_PROPS.find((p) => p.id === 'bartender')!)} />
          <EmberFolkLayer middle={middle} />
          <EmberAnimalLayer middle={middle} />
          <EmberBees middle={middle} />
        </OneByOne>
        {LANTERNS.map((id) => <Lantern key={id} id={id} />)}
        <mesh geometry={boards}>
          <meshStandardMaterial map={names} emissiveMap={names} emissive="#ffffff" emissiveIntensity={0.35} roughness={0.8}
            polygonOffset polygonOffsetFactor={BOARD_NUDGE.factor} polygonOffsetUnits={BOARD_NUDGE.units} />
        </mesh>
      </group>
    </EarthLocalGroup>
  );
}
