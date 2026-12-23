import { afterEach, describe, expect, it } from 'vitest';
import {
  BODY_SHELL_RADIUS, EARTH_EPOCH_MS, EARTH_RADIUS, FOOT_CUSHION, SHARED_VILLAGE_ISLAND_ANCHOR,
  beginEarthFrame, earthLocalToWorld, endEarthFrame, getEarthPose, setEarthPoseTime, worldPosToLocalNormal,
} from '../../earth';
import { groundElevationAt, groundWalkScaleAt, isSwimmingAt, supportElevationAt, SWIM_FEET_DEPTH } from '../../groundHeight';
import { waterLevelAt } from '../../waterLevel';
import { buildPondPatchGeometry, buildPondSurfaceGeometry, buildTerrainGeometry } from '../../terrainGeometry';
import { sampleTerrainLift } from '../../terrainMesh';
import { sampleMapSurface } from '../../mapSurface';
import { seaLevelAt } from '../../sea/seaSurface';
import { PHYSICS_HZ, UqrcPhysics } from '../../uqrcPhysics';
import { blockWorldPos } from '../../builderBlockEngine';
import { routeAround } from '../../npc/villagePaths';
import { groundToolTargetAt, projectToGround } from '@/lib/world/groundPick';
import { POND_GENESIS_S, SPAWN_SECONDS, replacementId } from '../../evolution/pondFishLife';
import { _resetNatureEventsForTest, listNatureEvents, recordNatureEvent } from '@/lib/world/natureEventsStore';
import { fishBlockId, fishIdOf, syncPondFish } from '../pondShoal';
import { seedDefaultBiome } from '../natureSeed';
import { getBuilderBlockEngine } from '../../builderBlockEngine';
import { POND_CENTRE, POND_RIM_M } from '../pond';
import { POND_DEPTH_M, getPondCarve, pondDepthAt, pondNormal } from '../pondCarve';
import * as THREE from 'three';
import { blockWorldBasis } from '../../blockFrame';
import { FISH_MARGIN_M, FISH_WANDER_M, fishScale, pondFishAt, pondFishInBlock } from '../pondFish';

const at = (s: number, phi: number) => pondNormal(getPondCarve(), Math.cos(phi) * s, Math.sin(phi) * s);
const AZ = [0, 0.9, 2.2, 3.4, 4.6, 5.7];

afterEach(() => { endEarthFrame(); setEarthPoseTime(null); });

describe('the pond is a hollow holding water', () => {
  it('meets the meadow at the rim and falls all the way to the middle', () => {
    for (const a of AZ) {
      expect(groundElevationAt(at(POND_RIM_M + 0.01, a))).toBe(sampleTerrainLift(at(POND_RIM_M + 0.01, a)));
      expect(groundElevationAt(at(POND_RIM_M - 0.01, a))).toBeCloseTo(sampleTerrainLift(at(POND_RIM_M, a)), 3);
      let last = Infinity;
      for (let s = POND_RIM_M; s >= 1.5; s -= 0.25) {
        const e = groundElevationAt(at(s, a));
        expect(e).toBeLessThanOrEqual(last + 0.005);
        // Never steeper than a walkable bank.
        if (last < Infinity) expect(last - e).toBeLessThan(0.25 * 0.8);
        last = e;
      }
    }
    expect(pondDepthAt(getPondCarve().center)).toBeCloseTo(POND_DEPTH_M, 6);
  });

  it('keeps its own level, below every point of the rim, whatever the tide does', () => {
    const k = getPondCarve();
    for (const a of AZ) expect(sampleTerrainLift(at(POND_RIM_M, a))).toBeGreaterThan(k.level);
    expect(waterLevelAt(k.center)).toBe(k.level);
    const out = at(POND_RIM_M + 1, 1);
    expect(waterLevelAt(out)).toBeCloseTo(seaLevelAt(out), 3);
  });

  it('is waded at the edge, swum in the middle, and dry beside', () => {
    const k = getPondCarve();
    expect(isSwimmingAt(k.center)).toBe(true);
    expect(supportElevationAt(k.center)).toBeCloseTo(k.level - SWIM_FEET_DEPTH, 6);
    const edge = at(5.2, 1);
    expect(pondDepthAt(edge)).toBeGreaterThan(0.1);
    expect(isSwimmingAt(edge)).toBe(false);
    expect(groundWalkScaleAt(edge)).toBeLessThan(1);
    expect(groundWalkScaleAt(k.center)).toBeCloseTo(0.45, 6);
    expect(groundWalkScaleAt(at(POND_RIM_M - 0.05, 1))).toBe(1);
    expect(groundWalkScaleAt(at(POND_RIM_M + 0.5, 1))).toBe(1);
  });

  it('floats a body dropped into the middle, head out of the water', () => {
    setEarthPoseTime(1000);
    beginEarthFrame();
    const phys = new UqrcPhysics();
    const n = getPondCarve().center;
    const pos = earthLocalToWorld(n.map((c) => c * (BODY_SHELL_RADIUS + getPondCarve().level + 1)) as [number, number, number], getEarthPose());
    phys.addBody({ id: 'me', kind: 'self', pos, vel: [0, 0, 0], mass: 1, trust: 1, meta: { attachedTo: 'earth-surface' } });
    for (let i = 0; i < PHYSICS_HZ * 4; i++) (phys as unknown as { tick(): void }).tick();
    const b = phys.getBody('me')!;
    const c = getEarthPose().center;
    const feet = Math.hypot(b.pos[0] - c[0], b.pos[1] - c[1], b.pos[2] - c[2]) - BODY_SHELL_RADIUS - FOOT_CUSHION;
    expect(pondDepthAt(worldPosToLocalNormal(b.pos))).toBeGreaterThan(1.5);
    expect(Math.abs(feet - (getPondCarve().level - SWIM_FEET_DEPTH))).toBeLessThan(0.25);
  });

  it('is water to tools and the map, and villagers walk round it', () => {
    const k = getPondCarve();
    const target = groundToolTargetAt(projectToGround(earthLocalToWorld(k.center.map((c) => c * EARTH_RADIUS) as [number, number, number], getEarthPose())));
    expect(target).toMatchObject({ kind: 'surface', surfaceKind: 'water' });
    expect(sampleMapSurface(k.center)).toBe('shallow');
    const from = { tx: POND_CENTRE.right - 15, tz: POND_CENTRE.forward };
    const pts = [from, ...routeAround(from, { tx: POND_CENTRE.right + 15, tz: POND_CENTRE.forward + 1 })];
    for (let i = 1; i < pts.length; i++) {
      for (let f = 0; f <= 1; f += 0.05) {
        const x = pts[i - 1].tx + (pts[i].tx - pts[i - 1].tx) * f, z = pts[i - 1].tz + (pts[i].tz - pts[i - 1].tz) * f;
        expect(Math.hypot(x - POND_CENTRE.right, z - POND_CENTRE.forward)).toBeGreaterThan(6);
      }
    }
  });
});

describe('the drawn pond', () => {
  it('draws the bed physics stands on, and joins the Earth mesh in height and light', () => {
    const earth = buildTerrainGeometry();
    const g = buildPondPatchGeometry(earth);
    const p = g.getAttribute('position'), nr = g.getAttribute('normal');
    const up = getPondCarve().center;
    for (let i = 0; i < p.count; i += 7) {
      const r = Math.hypot(p.getX(i), p.getY(i), p.getZ(i));
      expect(r - EARTH_RADIUS).toBeCloseTo(groundElevationAt([p.getX(i) / r, p.getY(i) / r, p.getZ(i) / r]), 2);
      expect(nr.getX(i) * up[0] + nr.getY(i) * up[1] + nr.getZ(i) * up[2]).toBeGreaterThan(0.6);
    }
    // Triangles face the sky.
    const ix = g.getIndex()!;
    for (let t = 0; t < ix.count; t += 33) {
      const [a, b, c] = [0, 1, 2].map((j) => [p.getX(ix.getX(t + j)), p.getY(ix.getX(t + j)), p.getZ(ix.getX(t + j))]);
      const u = b.map((v, j) => v - a[j]), w = c.map((v, j) => v - a[j]);
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      expect(n[0] * up[0] + n[1] * up[1] + n[2] * up[2]).toBeGreaterThan(0);
    }
  });

  it('ends its water under the bank, never short of it', () => {
    const g = buildPondSurfaceGeometry();
    const p = g.getAttribute('position');
    for (let i = p.count - 72; i < p.count; i += 5) {
      const r = Math.hypot(p.getX(i), p.getY(i), p.getZ(i));
      expect(r - EARTH_RADIUS).toBeCloseTo(getPondCarve().level, 2);
      expect(groundElevationAt([p.getX(i) / r, p.getY(i) / r, p.getZ(i) / r])).toBeGreaterThan(getPondCarve().level);
    }
  });
});

describe('the fish live in it', () => {
  const now = EARTH_EPOCH_MS + (POND_GENESIS_S + 40 * SPAWN_SECONDS) * 1000;
  syncPondFish(SHARED_VILLAGE_ISLAND_ANCHOR, now);
  const fish = getBuilderBlockEngine().listBlocks((b) => b.kind === 'fish');

  it('are there, always between the surface and the bed, near home and never still', () => {
    expect(fish.length).toBeGreaterThanOrEqual(6);
    for (const f of fish) {
      let moved = 0;
      for (let t = 0; t < 4000; t += 13) {
        const p = pondFishAt(f.id, f.rightOffset, f.forwardOffset, t);
        const water = pondDepthAt(at(Math.hypot(p.x - POND_CENTRE.right, p.z - POND_CENTRE.forward), Math.atan2(p.z - POND_CENTRE.forward, p.x - POND_CENTRE.right)));
        expect(p.depth).toBeGreaterThanOrEqual(FISH_MARGIN_M);
        expect(water - p.depth).toBeGreaterThanOrEqual(FISH_MARGIN_M - 1e-6);
        expect(Math.hypot(p.x - f.rightOffset, p.z - f.forwardOffset)).toBeLessThanOrEqual(FISH_WANDER_M + 0.3);
        const q = pondFishAt(f.id, f.rightOffset, f.forwardOffset, t + 1);
        const v = Math.hypot(q.x - p.x, q.z - p.z);
        expect(v).toBeLessThan(0.5);
        moved += v;
      }
      expect(moved).toBeGreaterThan(5);
    }
  });

  it('grow up from fry, and are replaced for everyone when caught', () => {
    _resetNatureEventsForTest();
    const engine = getBuilderBlockEngine();
    const ids = () => engine.listBlocks((b) => b.kind === 'fish').map((b) => b.bodyId);
    const f = fish.reduce((a, b) => ((a.meta.bornAtS as number) > (b.meta.bornAtS as number) ? a : b));
    const born = f.meta.bornAtS as number;
    expect(fishScale(f.meta, born)).toBeLessThan(0.3 * fishScale(f.meta, born + 1e5));
    recordNatureEvent('fish-caught', f.bodyId, SHARED_VILLAGE_ISLAND_ANCHOR, 0, 0, now);
    expect(listNatureEvents()).toHaveLength(1);
    syncPondFish(SHARED_VILLAGE_ISLAND_ANCHOR, now);
    expect(ids()).toHaveLength(fish.length - 1);
    expect(ids()).not.toContain(f.bodyId);
    syncPondFish(SHARED_VILLAGE_ISLAND_ANCHOR, now + SPAWN_SECONDS * 1000);
    expect(ids()).not.toContain(f.bodyId);
    expect(ids().length).toBeGreaterThanOrEqual(fish.length - 1);
    // Undo, for the tests below.
    _resetNatureEventsForTest();
    syncPondFish(SHARED_VILLAGE_ISLAND_ANCHOR, now);
    expect(ids().sort()).toEqual(fish.map((b) => b.bodyId).sort());
  });

  it('settle on the same replacement whichever catch is heard of first', () => {
    const catchAt = (id: string, spawn: number) =>
      recordNatureEvent('fish-caught', id, SHARED_VILLAGE_ISLAND_ANCHOR, 0, 0, EARTH_EPOCH_MS + (POND_GENESIS_S + (spawn + 0.5) * SPAWN_SECONDS) * 1000);
    const old = fish.reduce((a, b) => ((a.meta.bornAtS as number) < (b.meta.bornAtS as number) ? a : b));
    const id = `fish:${fishBlockId(replacementId(fishIdOf(old.bodyId)!))}`;
    const born = () => getBuilderBlockEngine().getBlock(id)!.meta.bornAtS;
    _resetNatureEventsForTest();
    catchAt(old.bodyId, 38);
    syncPondFish(SHARED_VILLAGE_ISLAND_ANCHOR, now);
    expect(born()).toBe(POND_GENESIS_S + 39 * SPAWN_SECONDS);
    catchAt(old.bodyId, 35);
    syncPondFish(SHARED_VILLAGE_ISLAND_ANCHOR, now);
    expect(born()).toBe(POND_GENESIS_S + 36 * SPAWN_SECONDS);
    _resetNatureEventsForTest();
    syncPondFish(SHARED_VILLAGE_ISLAND_ANCHOR, now);
  });

  it('have their blocks in the water, with the scoops of water at its surface', () => {
    seedDefaultBiome(SHARED_VILLAGE_ISLAND_ANCHOR);
    const k = getPondCarve();
    const blocks = getBuilderBlockEngine().listBlocks((b) => b.kind === 'fish' || b.kind === 'water');
    expect(blocks).toHaveLength(12 + fish.length);
    const c = getEarthPose().center;
    for (const b of blocks) {
      const w = blockWorldPos(b);
      const e = Math.hypot(w[0] - c[0], w[1] - c[1], w[2] - c[2]) - EARTH_RADIUS;
      if (b.kind === 'water') expect(e).toBeCloseTo(k.level, 2);
      else {
        expect(e).toBeLessThan(k.level - 0.1);
        expect(e).toBeGreaterThan(groundElevationAt(worldPosToLocalNormal(w)) + 0.1);
      }
    }
  });

  it('are drawn, in their blocks’ own frame, in the water and nose first', () => {
    setEarthPoseTime(1000);
    seedDefaultBiome(SHARED_VILLAGE_ISLAND_ANCHOR);
    const c = getEarthPose().center;
    for (const b of getBuilderBlockEngine().listBlocks((x) => x.kind === 'fish')) {
      const { worldPos, m } = blockWorldBasis(b);
      const drawn = (t: number) => {
        const p = pondFishInBlock(b, t);
        return new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(m).add(new THREE.Vector3(...worldPos));
      };
      for (let t = 0; t < 3000; t += 47) {
        const w = drawn(t);
        const e = w.distanceTo(new THREE.Vector3(...c)) - EARTH_RADIUS;
        expect(e).toBeLessThan(getPondCarve().level - 0.1);
        expect(e).toBeGreaterThan(groundElevationAt(worldPosToLocalNormal([w.x, w.y, w.z])) + 0.1);
        const nose = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), pondFishInBlock(b, t).yaw).applyMatrix4(m);
        const step = drawn(t + 0.2).sub(w);
        const up = new THREE.Vector3(0, 1, 0).applyMatrix4(m);
        step.addScaledVector(up, -step.dot(up));
        if (step.length() > 1e-3) expect(nose.dot(step.normalize())).toBeGreaterThan(0.95);
      }
    }
  });
});
