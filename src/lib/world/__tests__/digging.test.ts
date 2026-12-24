/**
 * The digging rules: only on your own claimed land, holes elsewhere are
 * removed, the next high tide smooths a salt mark, each depth stage takes
 * its own tool, and a hole is real ground you stand in and climb out of.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BODY_CENTER_HEIGHT, BODY_SHELL_RADIUS, EARTH_ORBIT_PERIOD, EARTH_RADIUS, beginEarthFrame, earthLocalToWorld, endEarthFrame,
  getEarthPose, setEarthPoseTime, type Vec3,
} from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { PHYSICS_HZ, UqrcPhysics } from '@/lib/brain/uqrcPhysics';
import { tideAt } from '@/lib/brain/sea/seaSurface';
import { canDigAtNormal } from '../landPermissions';
import { digSpotAt, sweepUnownedPits } from '../digPit';
import { DIG_MAX_DEPTH_M, PIT_RADIUS_M, getCarvedDepth, hydrateCarvedCells, _resetCarvedCellsForTest, carveCell, carvedPits, listCarvedCells } from '../carvedCellsStore';
import { WORLD_GRID_ORIGIN_ANCHOR } from '../buildGrid';
import { PLOT_CELL, clearLandPlotsCache, replaceLegacyLandPlots, type LandPlot } from '../landPlots';
import { tangentToSurfaceLocal } from '../landGrid';
import { digStageRefusal, digYieldForShell } from '../toolActions';
import { DIG_STRATA, GOLD_TOP_M, ROCK_TOP_M, shellAtDepth } from '../digStrata';
import { EARTH_SHELLS } from '@/lib/brain/earthShells';
import { avatarLocalTarget } from '@/lib/brain/avatarTracking';
import { _resetSaltScoopsForTest, addSaltScoop, listSaltScoops } from '../saltScoops';

const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
const chord = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * EARTH_RADIUS;
const spotAtGrid = (tx: number, tz: number) => digSpotAt(unit(tangentToSurfaceLocal(tx, tz)));
const HOME = () => spotAtGrid(40 * PLOT_CELL + 0.2, 16 * PLOT_CELL + 2.2);

function claim(cells: { cx: number; cz: number }[], ownerId = 'me', kind: 'private' | 'commons' = 'private') {
  replaceLegacyLandPlots(cells.map((c): LandPlot => ({
    id: `${ownerId}:${c.cx}:${c.cz}`, ownerId, cellRect: { cx0: c.cx, cz0: c.cz, cx1: c.cx + 1, cz1: c.cz + 1 },
    anchorId: WORLD_GRID_ORIGIN_ANCHOR, priceSwarm: 3, claimedAt: 1, unlocksLandmarks: false, kind,
  })));
}

beforeEach(() => {
  localStorage.clear();
  clearLandPlotsCache();
  _resetCarvedCellsForTest();
  _resetSaltScoopsForTest();
});

describe('digging is only for your own land', () => {
  it('lets the owner of a single block dig there, wherever on it they swing', () => {
    // Spots all round the planet, each swung at near a corner of its block.
    for (let i = 0; i < 24; i++) {
      const y = 1 - (2 * i + 1) / 24, r = Math.sqrt(1 - y * y), a = i * 2.399963;
      const spot = digSpotAt([r * Math.cos(a), y, r * Math.sin(a)]);
      claim([spot]);
      expect(canDigAtNormal(spot.normal, 'me').ok).toBe(true);
    }
  });

  it('refuses unclaimed ground, another player, public land and a missing player', () => {
    const spot = HOME();
    expect(canDigAtNormal(spot.normal, 'me').ok).toBe(false);
    claim([spot], 'them');
    expect(canDigAtNormal(spot.normal, 'me').ok).toBe(false);
    claim([spot], 'me', 'commons');
    expect(canDigAtNormal(spot.normal, 'me').ok).toBe(false);
    claim([spot]);
    expect(canDigAtNormal(spot.normal, undefined).ok).toBe(false);
  });
});

describe('old holes', () => {
  it('are removed off claimed land and kept on it', () => {
    const home = HOME();
    const wild = spotAtGrid(60 * PLOT_CELL, 30 * PLOT_CELL);
    claim([home]);
    carveCell(home.normal);
    carveCell(wild.normal);
    expect(sweepUnownedPits()).toBe(1);
    expect(listCarvedCells().map((c) => c.cellKey)).toEqual([home.cellKey]);
  });
});

describe('salt marks', () => {
  it('stay until the next high tide, then are gone', () => {
    const n = HOME().normal;
    const now = 30_000_000;
    const { until } = addSaltScoop(n, now);
    expect(until).toBeGreaterThan(now);
    // High water: the tide is no higher a little before or after.
    expect(tideAt(n, until)).toBeGreaterThanOrEqual(tideAt(n, until - 300));
    expect(tideAt(n, until)).toBeGreaterThanOrEqual(tideAt(n, until + 300));
    expect(listSaltScoops(until - 1)).toHaveLength(1);
    expect(listSaltScoops(until)).toHaveLength(0);
  });
});

describe('depth stages', () => {
  const SHOVEL = 'tool_shovel_stone';
  const BUCKET = 'tool_bucket_wood';
  const PICK = 'tool_pick_stone';
  const may = (tool: string, depth: number, shell: string) => digStageRefusal(tool, depth, shell) === null;

  it('untouched ground takes a shovel or a bucket', () => {
    expect([SHOVEL, BUCKET, PICK].map((t) => may(t, 0, 'grass'))).toEqual([true, true, false]);
  });

  it('a hole already begun takes a shovel', () => {
    expect([SHOVEL, BUCKET, PICK].map((t) => may(t, 20, 'soil'))).toEqual([true, false, false]);
  });

  it('rock, from the bedrock down to the gold, takes a pick', () => {
    for (const shell of ['bedrock', 'coal', 'oil', 'mixed_minerals', 'gold']) {
      expect([SHOVEL, BUCKET, PICK].map((t) => may(t, 40, shell))).toEqual([false, false, true]);
    }
  });

  it('goes through the planet\'s own layers in order, and takes no tool past its last one', () => {
    const planet = EARTH_SHELLS.filter((s) => s.side === 'outer' && s.n > 0).map((s) => s.id);
    expect(DIG_STRATA.map((s) => s.id)).toEqual([...planet.slice(0, DIG_STRATA.length - 1), 'diamond_upper']);
    const { cellKey, normal } = HOME();
    const goods: (string | null)[] = [];
    const floors = [0];
    // The deepest cut a swing can make, every time.
    for (let cell = carveCell(normal, 6.8, cellKey); cell; cell = carveCell(normal, 6.8, cellKey)) {
      goods.push(digYieldForShell(shellAtDepth(floors[floors.length - 1])!.id));
      floors.push(cell.depth);
    }
    expect(floors).toContain(ROCK_TOP_M);
    expect(floors).toContain(GOLD_TOP_M);
    expect(floors[floors.length - 1]).toBe(DIG_MAX_DEPTH_M);
    for (const good of ['dirt', 'clay', 'gold']) expect(goods).toContain(good);
  });

  it('ends on diamond that no tool digs', () => {
    const { cellKey, normal } = HOME();
    while (carveCell(normal, 6.8, cellKey)) { /* down to the bottom */ }
    const depth = getCarvedDepth(cellKey);
    const floor = shellAtDepth(depth)!.id;
    expect(floor).toBe('diamond_upper');
    expect([SHOVEL, BUCKET, PICK, 'tool_pick_prospector'].map((t) => may(t, depth, floor))).toEqual([false, false, false, false]);
    expect(carveCell(normal, 100, cellKey)).toBeNull();
  });

  it('a hole a shovel took through rock before now ends on the rock', () => {
    const at = (tx: number, depth: number) => ({ ...spotAtGrid(tx * PLOT_CELL, 16 * PLOT_CELL), depth, shellId: 'x', updatedAt: 1 });
    const old = [at(40, 3.4), at(44, 200), at(48, 600)];
    localStorage.setItem('brain.carvedCells.v1', JSON.stringify(old));
    hydrateCarvedCells();
    expect(old.map((c) => getCarvedDepth(c.cellKey))).toEqual([3.4, ROCK_TOP_M, GOLD_TOP_M]);
  });
});

describe('standing in a hole', () => {
  afterEach(() => { endEarthFrame(); setEarthPoseTime(null); });

  const TIMES = [0, 1, 2, 3].map((i) => 30_000_000 + (i * EARTH_ORBIT_PERIOD) / 4);

  it.each(TIMES)('falls to the floor, is held by the walls and climbs out (clock %d)', (T0) => {
    const spot = HOME();
    carveCell(spot.normal, 3.4, spot.cellKey);
    setEarthPoseTime(T0); endEarthFrame();
    const p = new UqrcPhysics();
    p.setPits(carvedPits);
    const rim = groundElevationAt(spot.normal);
    const h = BODY_SHELL_RADIUS + rim + 0.05;
    p.addBody({
      id: 'self', kind: 'self', pos: [...earthLocalToWorld([spot.normal[0] * h, spot.normal[1] * h, spot.normal[2] * h], getEarthPose())] as Vec3,
      vel: [0, 0, 0], mass: 1, trust: 0.5, meta: { attachedTo: 'earth-surface' },
    });
    const tick = (p as unknown as { tick(): void }).tick.bind(p);
    let clock = 0;
    const run = (seconds: number, fwd: number) => {
      for (let i = 0; i < PHYSICS_HZ * seconds; i++) {
        clock += 1;
        setEarthPoseTime(T0 + clock / PHYSICS_HZ); endEarthFrame(); beginEarthFrame();
        const up = p.getBody('self')!.pos.map((v, k) => v - getEarthPose().center[k]) as Vec3;
        const u = unit(up);
        const forward = unit([1 - u[0] * u[0], -u[0] * u[1], -u[0] * u[2]]);
        const right: Vec3 = [forward[1] * u[2] - forward[2] * u[1], forward[2] * u[0] - forward[0] * u[2], forward[0] * u[1] - forward[1] * u[0]];
        p.setIntent('self', { fwd, right: 0, yaw: 0, basis: { forward, right, up: u } } as never);
        tick();
      }
      const pose = getEarthPose();
      const rel = p.getBody('self')!.pos.map((v, k) => v - pose.center[k]) as Vec3;
      const [x, y, z, w] = pose.invSpinQuat;
      const tx = 2 * (y * rel[2] - z * rel[1]), ty = 2 * (z * rel[0] - x * rel[2]), tz = 2 * (x * rel[1] - y * rel[0]);
      const local = unit([
        rel[0] + w * tx + y * tz - z * ty,
        rel[1] + w * ty + z * tx - x * tz,
        rel[2] + w * tz + x * ty - y * tx,
      ]);
      return { feet: Math.hypot(...rel) - BODY_CENTER_HEIGHT - EARTH_RADIUS, fromCentre: chord(local, spot.normal) };
    };

    const down = run(3, 0);
    expect(down.feet).toBeLessThan(rim - 3.4 + 0.3);
    expect(down.feet).toBeGreaterThan(rim - 3.4 - 0.05);
    const walked = run(3, 1);
    expect(walked.fromCentre).toBeLessThan(PIT_RADIUS_M);
    expect(walked.feet).toBeLessThan(rim - 3);

    // Another player's screen draws them down there too, not on the grass above.
    const seen = Math.hypot(...avatarLocalTarget([...p.getBody('self')!.pos] as Vec3, getEarthPose(), false, false, carvedPits));
    expect(seen - BODY_CENTER_HEIGHT - EARTH_RADIUS).toBeLessThan(rim - 3);

    expect(p.climbOut('self', [1, 0, 0])).toBe(true);
    const out = run(1, 0);
    expect(p.pitOf('self')).toBeNull();
    expect(out.fromCentre).toBeGreaterThan(PIT_RADIUS_M);
    expect(out.feet).toBeGreaterThan(rim - 0.3);
  });
});
