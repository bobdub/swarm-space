import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/uqrc/fieldEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/uqrc/fieldEngine')>()),
  getSharedFieldEngine: () => ({ getCurvatureForText: () => 0, getQScore: () => 0, isWarmedUp: () => false }),
}));
vi.mock('../npcPersistence', () => ({
  scheduleNpcStoresSave: () => {}, flushNpcStoresSave: () => {}, loadNpcStores: async () => null,
}));
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { EARTH_EPOCH_MS, EARTH_RADIUS, GAME_DAY_SECONDS, getEarthLocalSiteFrame, setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { getCraterCarve } from '@/lib/brain/craterCarve';
import { dragonHabitat } from '@/lib/brain/dragons';
import { EMBER_ISLE_LANDS } from '@/lib/brain/emberIsle/emberIsleSite';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { travel } from '@/lib/brain/sea/greatCircle';
import { getBuilderBlockEngine, blockWorldPos } from '@/lib/brain/builderBlockEngine';
import { worldPosToLocalNormal } from '@/lib/brain/earth';
import { _resetDroppedToolsForTest, listDroppedToolFacts } from '@/lib/world/droppedToolsStore';
import { _resetWorldPlacementsForTest, acceptPeerPlacement, setActiveUniverse } from '@/lib/world/worldPlacementsStore';
import { _resetNpcSceneGateForTest, reportNpcViewerDistance, retainNpcScene } from '../npcSceneGate';
import { listNpcs, _resetRegistryForTest } from '../npcRegistry';
import { startNpcTickScheduler, _resetTickSchedulerForTest } from '../npcTickScheduler';
import { listLooseTools, TOOL_PICKUP_RADIUS_M } from '../npcTools';
import { isFarOff, isInVent, metresBetween, spotAt, spotNormal, swimLift, travelToward, type EarthSpot } from '../npcTravel';
import { villageNoonSeconds } from '../villageSchedule';
import { VILLAGE_CENTRE } from '../villageSite';

const HOME: EarthSpot = { tx: VILLAGE_CENTRE.tx, tz: VILLAGE_CENTRE.tz };
const arc = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * EARTH_RADIUS;

/** An even spread of directions over the whole planet. */
const all: Vec3[] = Array.from({ length: 300 }, (_, i) => {
  const y = 1 - (2 * i + 1) / 300;
  const a = i * Math.PI * (3 - Math.sqrt(5));
  const r = Math.sqrt(1 - y * y);
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});
const volcano = getCraterCarve().center;
const side = (n: Vec3): Vec3 => {
  const f = getEarthLocalSiteFrame('swarm-shared-village').right;
  const d = n[0] * f[0] + n[1] * f[1] + n[2] * f[2];
  const t = f.map((v, k) => v - n[k] * d);
  const l = Math.hypot(...t);
  return t.map((v) => v / l) as Vec3;
};
const named: [string, Vec3][] = [
  ["the volcano's island", travel(volcano, side(volcano), getCraterCarve().rimR + 20)],
  ...EMBER_ISLE_LANDS.map((l, i): [string, Vec3] => [`Ember's Brew ${i}`, l.center as Vec3]),
  ["the dragons' mountain", dragonHabitat()],
  ['the other side of the planet', spotNormal(HOME).map((v) => -v) as Vec3],
];

/** Go from `from` to `to` in beats of half a second; returns where it ends and the metres covered. */
function go(from: EarthSpot, to: EarthSpot): { at: EarthSpot; metres: number } {
  const straight = metresBetween(from, to);
  let at = from;
  let metres = 0;
  while (metresBetween(at, to) > TOOL_PICKUP_RADIUS_M) {
    const next = travelToward(at, to, 2.4);
    metres += metresBetween(at, next);
    at = next;
    if (isInVent(spotNormal(at))) throw new Error('walked into the vent');
    if (metres > straight * 1.25 + 120) throw new Error(`lost on the way to ${JSON.stringify(to)}`);
  }
  return { at, metres };
}

describe('dropped tools all over the Earth', () => {
  it('every point of land and sea has a spot, which leads back to it', () => {
    let land = 0;
    for (const n of all) {
      if (isInVent(n)) continue;
      expect(arc(spotNormal(spotAt(n)), n)).toBeLessThan(0.01);
      if (groundElevationAt(n) > 0) land += 1;
    }
    expect(land).toBeGreaterThan(20);
    expect(land).toBeLessThan(all.length - 20);
  });

  it('a villager gets to every continent, island and sea, and home again', () => {
    const places = [...named.map(([, n]) => n), ...all.filter((_, i) => i % 12 === 0)];
    for (const n of places) {
      const to = spotAt(n);
      const there = go(HOME, to);
      expect(metresBetween(there.at, to)).toBeLessThanOrEqual(TOOL_PICKUP_RADIUS_M);
      expect(go(there.at, HOME).at.face).toBeUndefined();
    }
  });

  it('goes round the vent when it is in the way', () => {
    const a = spotAt(travel(volcano, side(volcano), 60));
    const b = spotAt(travel(volcano, side(volcano).map((v) => -v) as Vec3, 60));
    expect(go(a, b).metres).toBeGreaterThan(118);
  });

  it('swims with its head out of deep water and stands on land', () => {
    expect(swimLift(HOME)).toBe(0);
    const deep = all.find((n) => groundElevationAt(n) < -10)!;
    const lift = swimLift(spotAt(deep));
    const feet = groundElevationAt(deep) + lift;
    expect(feet).toBeLessThan(0.5);
    expect(feet).toBeGreaterThan(-2);
  });
});

describe('the village comes for a tool', () => {
  const noon = villageNoonSeconds() + 400 * GAME_DAY_SECONDS;
  afterEach(() => {
    _resetTickSchedulerForTest();
    setEarthPoseTime(null);
    vi.useRealTimers();
  });

  function drop(n: Vec3, extra: object = {}): void {
    acceptPeerPlacement({
      placementId: 'bucket', anchorId: 'anchor:bucket', prefabId: 'tool_bucket_wood', actorId: 'dropper', hitPoint: [0, 0, 0],
      localNormal: n, placedAtPoseTime: 0, yaw: 0, createdAt: Date.now(), universeKey: 'global', ...extra,
    } as never);
  }

  /** Run the village from solar 08:00 with the viewer `away` metres off, until `done` or `seconds` are over. */
  function run(away: number, n: Vec3, seconds: number, done: () => boolean, extra: object = {}): void {
    vi.useFakeTimers();
    let t = noon - GAME_DAY_SECONDS / 6;
    vi.setSystemTime(EARTH_EPOCH_MS + Math.round(t * 1000));
    setEarthPoseTime(t);
    _resetRegistryForTest();
    _resetTickSchedulerForTest();
    _resetNpcSceneGateForTest();
    _resetWorldPlacementsForTest();
    _resetDroppedToolsForTest();
    setActiveUniverse('global');
    retainNpcScene();
    reportNpcViewerDistance(away);
    drop(n, extra);
    startNpcTickScheduler();
    for (let i = 0; i < seconds && !done(); i++) {
      t += 1;
      setEarthPoseTime(t);
      vi.advanceTimersByTime(1000);
    }
  }
  const taken = () => listDroppedToolFacts().some((f) => f.outcome === 'pickup');

  it('from the sea off its own beach', () => {
    // The first water out from the village over its head.
    const out = side(spotNormal(HOME));
    let n = spotNormal(HOME);
    for (let m = 10; groundElevationAt(n) > -1.5; m += 2) n = travel(spotNormal(HOME), out, m);
    run(0, n, 900, taken);
    expect(taken()).toBe(true);
  });

  it('from far across the sea, with the player standing there, and then goes home', () => {
    const n = named[1][1];
    expect(isFarOff(spotAt(n))).toBe(true);
    run(3000, n, 3600, taken);
    expect(taken()).toBe(true);
    const finder = listNpcs().find((v) => v.name === listDroppedToolFacts()[0].npcName)!;
    // Its body is drawn there, not in the village.
    const core = getBuilderBlockEngine().getBlock(`npc:core:${finder.id}:core`)!;
    expect(arc(worldPosToLocalNormal(blockWorldPos(core)) as Vec3, n)).toBeLessThan(3);
    let t = (Date.now() - EARTH_EPOCH_MS) / 1000;
    for (let i = 0; i < 1800 && listNpcs().some(isFarOff); i++) {
      t += 1;
      setEarthPoseTime(t);
      vi.advanceTimersByTime(1000);
    }
    expect(listNpcs().some(isFarOff)).toBe(false);
  });

  it('but not from another world, nor from down the volcano', () => {
    run(0, spotNormal(HOME), 60, taken, { world: 'moon' });
    expect(taken()).toBe(false);
    run(0, volcano, 1, taken);
    expect(listLooseTools()[0].at).toBeNull();
  });
});
