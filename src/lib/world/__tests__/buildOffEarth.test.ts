import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'me', username: 'me' }) }));

import '@/lib/brain/moon';
import '@/lib/brain/planets';
import { blockWorldBasis } from '@/lib/brain/blockFrame';
import { blockWorldPos, getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { beginEarthFrame, endEarthFrame, getEarthPose, setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { BODY_LIFT_M, toFrame, worldToEarthLocal } from '@/lib/brain/footing';
import { BLANK_BAR_ID, FIRE_PIT_ID, JETTY_ID, USER_HOUSE_ID, getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { _resetDecksForTest, deckElevationAt, registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { PHYSICS_HZ, UqrcPhysics, getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import {
  dirToScene, drawnGroundRadius, groundToScene, landUnder, landWorldFrame, pointToScene, type LandWorldId,
} from '@/lib/brain/worldGround';
import { readObstacles } from '@/lib/raven/ship/flight';
import { edgeBlocked, placementFootprint, type FenceEdge } from '../landFences';
import { LAND_WORLDS, chordMetres, normalToTangent } from '../landGrid';
import { PLOT_CELL, tangentToCell, type LandPlot } from '../landPlots';
import {
  movedPlacementHandle, placePrefabAtHit, placementLocalDir, placementTurn, placementWorldPoint, standingFrame,
} from '../placementController';
import { builtOn, roadConnects } from '../roads';
import { appraiseBlock } from '../realEstateAppraisal';
import { structureDeck } from '../structureDeck';
import {
  fitToGround, normalToSite, pieceFrame, piecesOverlap, siteToNormal, snapPieceDir, snapStructureDir, structureFrame,
} from '../structureFrame';
import { checkStructure, type StructureCheck } from '../structureRules';
import { buildingShape } from '../structureShape';
import { standingStructures } from '../standingStructures';
import {
  _resetWorldPlacementsForTest, acceptPeerPlacement, buildGlobalPlacementSnapshot, listPlacements, recordLocalPlacement,
  removeLocalPlacement, updateLocalPlacement,
} from '../worldPlacementsStore';
import { setBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';

// Light, the default, raises no buildings.
setBuilderRenderMode('game');

const AWAY = LAND_WORLDS.filter((w) => w !== 'earth');
const T0 = 12_345;
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
const apart = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const spots = (count: number): Vec3[] => Array.from({ length: count }, (_, i) => {
  const y = 1 - (2 * i + 1) / count, r = Math.sqrt(1 - y * y), a = i * 2.399963;
  return [r * Math.cos(a), y, r * Math.sin(a)];
});
const HOUSE = buildingShape(USER_HOUSE_ID)!;
/** A spot flat enough for a house, squared up with the land. */
function houseSpot(world: LandWorldId): Vec3 {
  for (const n of spots(400)) {
    const dir = snapStructureDir(n, 0, HOUSE, world);
    if (fitToGround(structureFrame(dir, 0, world), HOUSE).drop < 0.5) return dir;
  }
  throw new Error(`no level ground on ${world}`);
}
const blockId = (r: { prefabId: string; placementId: string }) => `${r.prefabId}:${r.placementId}`;
const put = (prefabId: string, dir: Vec3, world: LandWorldId, yaw = 0, over: { upOffset?: number; placementId?: string } = {}) => placePrefabAtHit({
  hitPoint: groundToScene(dir, world), prefabId, actorId: 'me', noLabour: true, ...standingFrame(prefabId, dir, yaw, world), ...over,
})!;

beforeEach(() => { _resetWorldPlacementsForTest(); setEarthPoseTime(T0); });
afterEach(() => {
  for (const b of getBuilderBlockEngine().listBlocks()) getBuilderBlockEngine().removeBlock(b.bodyId);
  _resetWorldPlacementsForTest(); _resetDecksForTest(); endEarthFrame(); setEarthPoseTime(null);
});

describe.each(AWAY)('building on %s', (world) => {
  const dir = houseSpot(world);

  it('stands on the ground there, upright, and turns with it', () => {
    const handle = put('wall_oak', dir, world, 0.3, { upOffset: 1 });
    expect(handle.world).toBe(world);
    for (const seconds of [T0, T0 + 900, T0 + 50_000]) {
      setEarthPoseTime(seconds); endEarthFrame();
      const block = getBuilderBlockEngine().getBlock(blockId(handle))!;
      expect(apart(blockWorldPos(block), groundToScene(dir, world, 1))).toBeLessThan(0.001);
      const { m } = blockWorldBasis(block);
      expect(apart([m.elements[4], m.elements[5], m.elements[6]], dirToScene(dir, world))).toBeLessThan(1e-6);
      expect(apart([m.elements[8], m.elements[9], m.elements[10]], dirToScene(handle.localForward!, world))).toBeLessThan(1e-6);
    }
  });

  it('is saved, moved, turned and taken away', async () => {
    const saved = await recordLocalPlacement(put('wall_oak', dir, world, Math.PI / 2));
    expect(placementTurn(saved)).toBeCloseTo(Math.PI / 2, 6);
    const to = siteToNormal(structureFrame(dir, 0, world), 5, 0);
    const hit = groundToScene(to, world);
    // The world has gone on between the ghost's last frame and the save.
    const moved = await updateLocalPlacement(movedPlacementHandle(saved, hit, 0, 2));
    expect(moved!.world).toBe(world);
    expect(chordMetres(placementLocalDir(moved!), to, world)).toBeLessThan(0.01);
    expect(placementTurn(moved!)).toBeCloseTo(0, 6);
    setEarthPoseTime(T0 + 4000); endEarthFrame();
    const now = listPlacements().find((r) => r.placementId === saved.placementId)!;
    expect(landUnder(placementWorldPoint(now)).world).toBe(world);
    expect(apart(blockWorldPos(getBuilderBlockEngine().getBlock(blockId(now))!), groundToScene(to, world, 2))).toBeLessThan(0.02);
    await removeLocalPlacement(saved.placementId);
    expect(listPlacements()).toHaveLength(0);
    expect(getBuilderBlockEngine().getBlock(blockId(now))).toBeUndefined();
  });

  it('reaches a peer as it was built, and a peer with a bad record leaves nothing', async () => {
    await recordLocalPlacement(put(FIRE_PIT_ID, dir, world, 0, { placementId: 'pit-1' }));
    const [wire] = JSON.parse(JSON.stringify(buildGlobalPlacementSnapshot()));
    _resetWorldPlacementsForTest();
    for (const bad of [{ world: 'pluto' }, { localNormal: undefined }, { localForward: [0, 0, 9] }, { localRight: 'x' }]) {
      acceptPeerPlacement({ ...wire, placementId: `bad-${JSON.stringify(bad)}`, ...bad });
    }
    expect(listPlacements()).toHaveLength(0);
    acceptPeerPlacement(wire);
    const [got] = listPlacements();
    expect(got.world).toBe(world);
    expect(chordMetres(placementLocalDir(got), dir, world)).toBeLessThan(0.001);
  });

  it('keeps a road from running under a wall', async () => {
    await recordLocalPlacement(put(FIRE_PIT_ID, dir, world));
    await recordLocalPlacement(put('foundation_granite', snapPieceDir(dir, 0, getPrefab('foundation_granite')!, world), world));
    const { tx, tz } = normalToTangent(dir, world);
    const { cx, cz } = tangentToCell(tx, tz);
    expect(builtOn(cx, cz, 'me')).toBe(true);
    expect(builtOn(cx + 3, cz, 'me')).toBe(false);
  });

  it('squares pieces up with the land blocks, walls on their lines', () => {
    const wall = getPrefab('wall_oak')!, slab = getPrefab('foundation_granite')!;
    for (const n of spots(60)) {
      const onLine = (v: number) => Math.abs(v / PLOT_CELL - Math.round(v / PLOT_CELL)) < 0.001;
      const inMiddle = (v: number) => onLine(v - PLOT_CELL / 2);
      const at = normalToTangent(snapPieceDir(n, 0, slab, world), world);
      expect(inMiddle(at.tx) && inMiddle(at.tz)).toBe(true);
      const w = normalToTangent(snapPieceDir(n, Math.PI / 2, wall, world), world);
      expect(onLine(w.tx) && inMiddle(w.tz)).toBe(true);
    }
  });

  it('keeps buildings to the rules of their own world', () => {
    const { tx, tz } = normalToTangent(dir, world);
    const { cx, cz } = tangentToCell(tx, tz);
    const land = (ownerId: string, x = cx) => [{
      plotId: 'p', ownerId, cellRect: { cx0: x - 8, cz0: cz - 8, cx1: x + 8, cz1: cz + 8 }, claimedAt: 1,
    }] as unknown as LandPlot[];
    const ask = (over: Partial<StructureCheck>) => checkStructure({
      prefabId: USER_HOUSE_ID, dir, yaw: 0, world, actorId: 'me', others: [], plots: land('me'), ...over,
    });
    expect(ask({})).toEqual({ ok: true });
    expect(ask({ prefabId: 'wall_oak' })).toEqual({ ok: true });
    for (const plots of [[], land('someone'), land('me', cx + 100)]) {
      expect(ask({ plots }).ok).toBe(false);
      expect(ask({ prefabId: 'wall_oak', plots }).ok).toBe(false);
    }
    const refused = ask({ prefabId: JETTY_ID });
    expect(refused.ok === false && refused.reason).toMatch(/no water/);
    const mine = { placementId: 'a', prefabId: BLANK_BAR_ID, actorId: 'x', localNormal: dir, yaw: 0, createdAt: 1 };
    const beside = ask({ prefabId: BLANK_BAR_ID, others: [{ ...mine, world }] });
    expect(beside.ok).toBe(false);
    // The same direction of the Earth is somewhere else altogether.
    const reasons = [ask({ prefabId: BLANK_BAR_ID, others: [mine] }), ask({ prefabId: BLANK_BAR_ID })];
    expect(reasons[0]).toEqual(reasons[1]);
  });

  it('holds you up on a floor and out at a wall, inside the frame that carries you', () => {
    const frame = structureFrame(dir, 0, world);
    const fit = fitToGround(frame, HOUSE);
    registerDeckSurface(structureDeck('house', frame, HOUSE, fit));
    expect(deckElevationAt(dir, fit.floor + 0.1)).toBe(-Infinity);
    const walk = (r: number, seconds: number) => {
      setEarthPoseTime(T0); endEarthFrame();
      const p = new UqrcPhysics();
      const n = siteToNormal(frame, r, -HOUSE.halfD - 4);
      const h = drawnGroundRadius(n, world) + BODY_LIFT_M + 0.02;
      p.addBody({
        id: 'self', kind: 'self', pos: pointToScene([n[0] * h, n[1] * h, n[2] * h], world),
        vel: [0, 0, 0], mass: 1, trust: 0.5, meta: { attachedTo: 'earth-surface' },
      });
      const tick = (p as unknown as { tick(): void }).tick.bind(p);
      let at = { r, f: -HOUSE.halfD - 4, feet: 0 };
      for (let i = 0; i < PHYSICS_HZ * seconds; i++) {
        setEarthPoseTime(T0 + (i + 1) / PHYSICS_HZ); endEarthFrame(); beginEarthFrame();
        const w = (v: Vec3) => dirToScene(v, world);
        p.setIntent('self', { fwd: 1, right: Math.max(-1, Math.min(1, 2 * (r - at.r))), yaw: 0, basis: { forward: w(frame.forward), right: w(frame.right), up: w(frame.normal) } } as never);
        tick();
        const c = toFrame(landWorldFrame(world), worldToEarthLocal(p.getBody('self')!.pos, getEarthPose()));
        at = { ...normalToSite(frame, unit(c))!, feet: Math.hypot(...c) - BODY_LIFT_M - frame.radius! + fit.centre };
      }
      return at;
    };
    const inside = walk(0, 9);
    expect(inside.f).toBeGreaterThan(0);
    expect(inside.f).toBeLessThan(HOUSE.halfD - HOUSE.wallT);
    expect(Math.abs(inside.feet - fit.floor)).toBeLessThan(0.1);
    const outside = walk(2, 4);
    expect(outside.f).toBeLessThan(-HOUSE.halfD - 0.2);
  });

  it('pushes a walker round a single piece', () => {
    put(FIRE_PIT_ID, dir, world);
    const p = getBrainPhysics();
    const tick = (p as unknown as { tick(): void }).tick.bind(p);
    // The world before this one left the physics a moment ahead of the clock.
    tick();
    const n = siteToNormal(structureFrame(dir, 0, world), 0.2, 0);
    const h = drawnGroundRadius(n, world) + BODY_LIFT_M + 0.02;
    p.addBody({
      id: 'walker', kind: 'self', pos: pointToScene([n[0] * h, n[1] * h, n[2] * h], world),
      vel: [0, 0, 0], mass: 1, trust: 0.5, meta: { attachedTo: 'earth-surface' },
    });
    for (let i = 0; i < 20; i++) { setEarthPoseTime(T0 + i / PHYSICS_HZ); endEarthFrame(); beginEarthFrame(); tick(); }
    const { n: at } = landUnder(p.getBody('walker')!.pos as Vec3);
    p.removeBody('walker');
    expect(chordMetres(at, dir, world)).toBeGreaterThan(0.45);
    expect(chordMetres(at, dir, world)).toBeLessThan(4);
  });

  it('raises what its land is worth, moves the fence aside, and is seen by the ship', async () => {
    const c = tangentToCell(...(Object.values(normalToTangent(dir, world)) as [number, number]));
    const bare = appraiseBlock(c.cx, c.cz).price;
    await recordLocalPlacement(put(USER_HOUSE_ID, dir, world));
    expect(standingStructures()).toHaveLength(1);
    expect(appraiseBlock(c.cx, c.cz).price).toBeGreaterThan(bare);
    expect(readObstacles(world)).toHaveLength(1);
    expect(readObstacles('earth')).toHaveLength(0);
    expect(builtOn(c.cx, c.cz, 'me')).toBe(true);
    expect(builtOn(c.cx + 6, c.cz, 'me')).toBe(false);
    expect(roadConnects(c.cx + 1, c.cz, 'me', [])).toBe(true);
    expect(roadConnects(c.cx + 9, c.cz, 'me', [])).toBe(false);
    const [rec] = listPlacements();
    const print = placementFootprint(rec, getPrefab(USER_HOUSE_ID)!)!;
    const edge = { key: 'e', ownerId: 'me', cx: c.cx, cz: c.cz, ox: 1, oz: 0, open: false, gate: false } as FenceEdge;
    expect(edgeBlocked(edge, [print])).toBe(true);
    expect(edgeBlocked({ ...edge, cx: c.cx + 6 }, [print])).toBe(false);
  });
});

describe('pieces on another world', () => {
  it.each(AWAY)('close up into one room on %s, and stack on what lies under them', (world) => {
    const wall = getPrefab('wall_oak')!, slab = getPrefab('foundation_granite')!;
    for (const n of spots(40)) {
      const built: { normal: Vec3; forward: Vec3; size: typeof wall }[] = [];
      const add = (from: Vec3, r: number, f: number, turn: number, size: typeof wall) => {
        const aim = siteToNormal(pieceFrame(from, 0, world).frame, r + 0.4, f - 0.4);
        const { frame } = pieceFrame(snapPieceDir(aim, turn, size, world, built), turn, world);
        built.push({ normal: frame.normal, forward: frame.forward, size });
        return { frame, size };
      };
      const ground = add(n, 0, 0, 0, slab);
      const c = ground.frame.normal;
      const q = Math.PI / 2;
      const sides = [add(c, 0, 1.25, 0, wall), add(c, 1.25, 0, q, wall), add(c, 0, -1.25, 0, wall), add(c, -1.25, 0, q, wall)];
      const spotsAt = sides.map((w) => normalToSite(ground.frame, w.frame.normal)!);
      [[0, 1.25], [1.25, 0], [0, -1.25], [-1.25, 0]].forEach(([r, f], i) => {
        expect(Math.hypot(spotsAt[i].r - r, spotsAt[i].f - f)).toBeLessThan(0.02);
        expect(piecesOverlap(sides[i], ground)).toBe(true);
        expect(piecesOverlap(sides[i], sides[(i + 1) % 4])).toBe(false);
      });
      expect(piecesOverlap(add(c, 1.25, 0, q, getPrefab('window_pane')!), sides[1])).toBe(true);
      const next = add(c, 2.5, 0, 0, slab);
      expect(normalToSite(ground.frame, next.frame.normal)!.r).toBeCloseTo(2.5, 1);
      expect(piecesOverlap(next, ground)).toBe(false);
    }
  });

  it('leave a walker on the Earth alone', () => {
    const handle = put(FIRE_PIT_ID, houseSpot('moon'), 'moon');
    expect(getBrainPhysics().getBody(blockId(handle))?.footing?.id).toBe('moon');
    const home = placePrefabAtHit({ hitPoint: groundToScene([0, 1, 0], 'earth'), prefabId: FIRE_PIT_ID, actorId: 'me', noLabour: true })!;
    expect(home.world).toBeUndefined();
    expect(getBrainPhysics().getBody(blockId(home))?.footing).toBeUndefined();
  });
});
