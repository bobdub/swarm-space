import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { EARTH_RADIUS, GAME_DAY_SECONDS, SHARED_VILLAGE_ISLAND_ANCHOR, getEarthLocalSiteFrame, worldPosToLocalNormal } from '@/lib/brain/earth';
import * as THREE from 'three';
import { blockWorldBasis } from '@/lib/brain/blockFrame';
import { normalToTangent } from '@/lib/world/landGrid';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { TIDE_MAX_M } from '@/lib/brain/sea/seaSurface';
import { wildPatch, wildPatchesNear } from '@/lib/brain/nature/wildLand';
import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { solidRadiusFor } from '@/lib/brain/uqrcPhysics';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { INITIAL_NPCS } from '../seedCommunity';
import { seedFromString } from '../personalitySeed';
import { VILLAGE_CENTRE, onVillagePlot, outwardFrom } from '../villageSite';
import { gardenSide, gardenSpot, homeHutSpots, homePlots } from '../villageHomeSlots';
import { craftStations, workshopSite, WORKSHOP_CLEAR_M } from '../villageCraftYard';
import { HARVEST_CRATE, HUT_DOOR_W, HUT_R, HUT_ROOF_R, WALL_COLLIDER_R, drawnOffset, drawnTurn, wallColliderOffsets } from '../villageHomeShape';
import { routeAround, villageObstacles } from '../villagePaths';
import { bedSpot, firstBuildDay, homeSpot, villageNoonSeconds, villagePlan, villagerClock, BUILD_EVENINGS } from '../villageSchedule';
import { hutPlacement } from '../villageHomes';
import {
  HOME_WALL_KIND, STATION_BLOCK_KIND, STATION_SOLID_KIND, WORKSHOP_BLOCK_ID,
  syncCraftYard, syncVillageHomes, _resetVillageHomesForTest,
} from '../villageHomeBlocks';
import { PUB_PHASES, pubRole } from '../villagePub';
import type { Npc } from '../npcTypes';

const AVATAR_R = 0.45;
const inBar = (x: number, z: number, pad = 0) =>
  Math.abs(x - BAR_RIGHT_M) < BAR_HALF_W_M + pad && Math.abs(z - BAR_FORWARD_M) < BAR_HALF_D_M + pad;

describe('the village quarter', () => {
  it('stands every home on the village plot, well above the tide, far from the bar', () => {
    const frame = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR);
    const huts = homeHutSpots();
    expect(huts.length).toBe(homePlots().length);
    for (const h of huts) {
      expect(onVillagePlot(h.x, h.z, -HUT_ROOF_R)).toBe(true);          // eaves and all inside the fence
      expect(inBar(h.x, h.z, 55)).toBe(false);                          // well away from the bar
      const v = [0, 1, 2].map((i) => frame.normal[i] * EARTH_RADIUS + frame.right[i] * h.x + frame.forward[i] * h.z);
      const r = Math.hypot(v[0], v[1], v[2]);
      expect(groundElevationAt([v[0] / r, v[1] / r, v[2] / r])).toBeGreaterThan(TIDE_MAX_M + 1.5);
    }
  });

  it('has one workshop, with its four bays under one roof', () => {
    const w = workshopSite();
    expect(craftStations().length).toBe(4);
    for (const st of craftStations()) expect(Math.hypot(st.tx - w.tx, st.tz - w.tz)).toBeLessThan(WORKSHOP_CLEAR_M);
    expect(inBar(w.tx, w.tz, 50)).toBe(false);
    expect(onVillagePlot(w.tx, w.tz)).toBe(true);
  });

  it('lets nothing wild grow on the plot', () => {
    const f = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR);
    const at = (n: readonly number[], a: readonly number[]) => n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
    const mid = [0, 1, 2].map((i) => f.normal[i] * EARTH_RADIUS + f.right[i] * VILLAGE_CENTRE.tx + f.forward[i] * VILLAGE_CENTRE.tz);
    const r = Math.hypot(mid[0], mid[1], mid[2]);
    let grown = 0;
    for (const i of wildPatchesNear([mid[0] / r, mid[1] / r, mid[2] / r], 100)) {
      const p = wildPatch(i);
      for (const o of p?.pieces ?? []) {
        const v = [0, 1, 2].map((k) => p!.normal[k] * EARTH_RADIUS + p!.right[k] * o.x + p!.forward[k] * o.z);
        const up = at(v, f.normal);
        expect(onVillagePlot((at(v, f.right) / up) * EARTH_RADIUS, (at(v, f.forward) / up) * EARTH_RADIUS, 2)).toBe(false);
        grown += 1;
      }
    }
    expect(grown).toBeGreaterThan(10);
  });
});

describe('walls are solid', () => {
  beforeEach(() => { _resetVillageHomesForTest(); });

  it('rings a home with colliders nobody can squeeze between, except at the door', () => {
    const ring = wallColliderOffsets(0);
    let widest = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const gap = Math.hypot(a.dx - b.dx, a.dz - b.dz) - WALL_COLLIDER_R * 2;
      const isDoor = i === ring.length - 1;
      if (isDoor) {
        expect(gap).toBeCloseTo(HUT_DOOR_W, 6);
        expect(gap).toBeGreaterThan(AVATAR_R * 2 + 0.3); // a player fits through
        // The doorway is on local +z.
        expect((a.dz + b.dz) / 2).toBeGreaterThan(0);
        expect(Math.abs(a.dx + b.dx)).toBeLessThan(1e-6);
      } else {
        widest = Math.max(widest, gap);
      }
    }
    expect(widest).toBeLessThan(AVATAR_R * 2);          // a player does not fit anywhere else
    expect(HUT_R - WALL_COLLIDER_R - AVATAR_R).toBeGreaterThan(1.5); // and there is room to stand inside
  });

  it('stands the harvest crate on the side away from the garden gate', () => {
    for (const { name } of INITIAL_NPCS) {
      const hut = hutPlacement(name);
      const { gate, stand } = gardenSpot(name);
      const seen = (side: number) => {
        const a = HARVEST_CRATE.angle * side;
        const o = drawnOffset(Math.sin(a) * HARVEST_CRATE.r, Math.cos(a) * HARVEST_CRATE.r, hut.yaw);
        return { tx: hut.tx + o.dx, tz: hut.tz + o.dz };
      };
      const crate = seen(gardenSide(name));
      for (const p of [gate, stand]) expect(Math.hypot(crate.tx - p.tx, crate.tz - p.tz), name).toBeGreaterThan(4);
    }
  });

  it('draws each home and its doorway where the wall leaves it open', () => {
    for (const { name } of INITIAL_NPCS) {
      const hut = hutPlacement(name);
      const block = getBuilderBlockEngine().placeBlock({
        id: `door-${name}`, kind: 'npc-home', anchorPeerId: SHARED_VILLAGE_ISLAND_ANCHOR,
        rightOffset: hut.tx, forwardOffset: hut.tz, upOffset: 0, yaw: hut.yaw, mass: 1, basin: 0, meta: {},
      });
      const { worldPos, m } = blockWorldBasis(block);
      /** Where the point drawn at local (x, z) really is on the tangent plane. */
      const seen = (x: number, z: number) => {
        const v = new THREE.Vector3(x, 0, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), drawnTurn(hut.yaw)).applyMatrix4(m);
        return normalToTangent(worldPosToLocalNormal([worldPos[0] + v.x, worldPos[1] + v.y, worldPos[2] + v.z]));
      };
      const mid = seen(0, 0);
      for (const [x, z] of [[0, HUT_R], [HUT_R, 0], [-1, -2]]) {
        const p = seen(x, z);
        const o = drawnOffset(x, z, hut.yaw);
        expect(Math.hypot(p.tx - mid.tx - o.dx, p.tz - mid.tz - o.dz)).toBeLessThan(0.3);
      }
      // The doorway is on the door step's side.
      const door = seen(0, HUT_R);
      const step = homeSpot(name);
      expect(Math.hypot(door.tx - step.tx, door.tz - step.tz)).toBeLessThan(HUT_R);
      getBuilderBlockEngine().removeBlock(block.bodyId);
    }
  });

  it('places those colliders round a built home and takes them down with it', () => {
    const engine = getBuilderBlockEngine();
    const name = INITIAL_NPCS[0].name;
    const npc = { id: 'npc-wall-test', name, seed: seedFromString(INITIAL_NPCS[0].baseString), anchorPeerId: SHARED_VILLAGE_ISLAND_ANCHOR, indoors: false } as unknown as Npc;
    const { day, hour } = villagerClock(name, villageNoonSeconds());
    const done = villageNoonSeconds() + (firstBuildDay(name) + BUILD_EVENINGS + 1 - (day + hour / 24)) * GAME_DAY_SECONDS;
    syncVillageHomes([npc], done);
    const walls = engine.listBlocks((b) => b.kind === HOME_WALL_KIND);
    expect(walls.length).toBe(wallColliderOffsets(0).length);
    const hut = hutPlacement(name);
    const physics = getBrainPhysics();
    for (const w of walls) {
      expect(Math.hypot(w.rightOffset - hut.tx, w.forwardOffset - hut.tz)).toBeCloseTo(HUT_R, 6);
      // The physics engine treats each one as solid.
      expect(solidRadiusFor(physics.getBody(w.bodyId)!)).toBe(WALL_COLLIDER_R);
    }
    // None of them stands in the doorway, which faces the door step.
    const step = homeSpot(name);
    for (const w of walls) expect(Math.hypot(w.rightOffset - step.tx, w.forwardOffset - step.tz)).toBeGreaterThan(HUT_DOOR_W / 2 + WALL_COLLIDER_R);
    syncVillageHomes([], done);
    expect(engine.listBlocks((b) => b.kind === HOME_WALL_KIND).length).toBe(0);
  });

  it('puts the workshop back whenever it is missing', () => {
    const engine = getBuilderBlockEngine();
    const body = `${STATION_BLOCK_KIND}:${WORKSHOP_BLOCK_ID}`;
    syncCraftYard(SHARED_VILLAGE_ISLAND_ANCHOR);
    expect(engine.listBlocks((b) => b.kind === STATION_BLOCK_KIND).length).toBe(1);
    const solids = engine.listBlocks((b) => b.kind === STATION_SOLID_KIND).length;
    expect(solids).toBeGreaterThan(4);
    engine.removeBlock(body);
    expect(engine.getBlock(body)).toBeFalsy();
    syncCraftYard(SHARED_VILLAGE_ISLAND_ANCHOR);
    expect(engine.getBlock(body)).toBeTruthy();
    expect(engine.listBlocks((b) => b.kind === STATION_BLOCK_KIND).length).toBe(1);
    expect(engine.listBlocks((b) => b.kind === STATION_SOLID_KIND).length).toBe(solids);
  });
});

describe('villagers walk round walls', () => {
  it('bends a route round a home that stands in the way', () => {
    const hut = homeHutSpots()[0];
    const { ux, uz } = outwardFrom({ tx: hut.x, tz: hut.z });
    const from = { tx: hut.x - ux * 8, tz: hut.z - uz * 8 };
    const to = { tx: hut.x + ux * 8, tz: hut.z + uz * 8 };
    const pts = routeAround(from, to);
    expect(pts.length).toBeGreaterThan(1);
    expect(pts[pts.length - 1]).toEqual(to);
  });

  it('never crosses a home wall, the workshop bench or the bar through a whole week', () => {
    const huts = homeHutSpots();
    const w = workshopSite();
    expect(villageObstacles().length).toBeGreaterThan(huts.length + 2);
    for (const spec of INITIAL_NPCS) {
      const v = { name: spec.name, seed: seedFromString(`npc:${spec.name}`) };
      // A week that starts after this villager's home is finished.
      const c = villagerClock(spec.name, villageNoonSeconds());
      const t0 = villageNoonSeconds() + (firstBuildDay(spec.name) + BUILD_EVENINGS + 2 - (c.day + c.hour / 24)) * GAME_DAY_SECONDS;
      const own = hutPlacement(spec.name);
      const step = homeSpot(spec.name);
      let slept = false;
      for (let s = 0; s < 7 * GAME_DAY_SECONDS; s += 2) {
        const p = villagePlan(v, t0 + s, 4.8);
        // The pub is `villagePub.test.ts`'s: here, only that nobody is in it without an evening out.
        const out = pubRole(spec.name, p.day) && villagerClock(spec.name, t0 + s).hour >= PUB_PHASES[0];
        if (!out && inBar(p.tx, p.tz)) throw new Error(`${spec.name} walked into the bar at ${p.tx.toFixed(1)}, ${p.tz.toFixed(1)} (${p.drive} ${p.siteId})`);
        for (const h of huts) {
          const d = Math.hypot(p.tx - h.x, p.tz - h.z);
          if (d > HUT_R + 0.3) continue;
          // Inside or at a wall: only its own home, and only through the doorway.
          expect(Math.hypot(h.x - own.tx, h.z - own.tz)).toBeLessThan(1e-6);
          if (d < HUT_R - 0.3) continue;
          const side = Math.hypot(p.tx - step.tx, p.tz - step.tz);
          expect(side).toBeLessThan(HUT_DOOR_W / 2 + 0.65);
        }
        // At the bench only on the village side of it, never through it.
        const bx = (p.tx - w.tx) * -w.uz + (p.tz - w.tz) * w.ux;
        const front = (p.tx - w.tx) * -w.ux + (p.tz - w.tz) * -w.uz;
        if (Math.abs(bx) < 3.2 && Math.abs(front) < 0.5) throw new Error(`${spec.name} walked through the bench`);
        if (p.drive === 'rest' && p.arrived) {
          expect(Math.hypot(p.tx - bedSpot(spec.name).tx, p.tz - bedSpot(spec.name).tz)).toBeLessThan(1e-6);
          slept = true;
        }
      }
      expect(slept).toBe(true);
    }
  }, 60_000);
});
