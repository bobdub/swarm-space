import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BODY_SHELL_RADIUS, EARTH_EPOCH_MS, EARTH_RADIUS, FOOT_CUSHION, earthLocalToWorld, endEarthFrame, getEarthLocalSiteFrame, getEarthPose, quatRotate,
  setEarthPoseTime, type Vec3,
} from '../../earth';
import { getBuilderBlockEngine } from '../../builderBlockEngine';
import { syncPondFish } from '../../nature/pondShoal';
import { fishGrowth } from '../../nature/pondFish';
import { listNatureEvents } from '@/lib/world/natureEventsStore';
import { groundElevationAt } from '../../groundHeight';
import { waterLevelAt } from '../../waterLevel';
import { registerFooting } from '../../footing';
import { isOverDeck, registerDeckSurface } from '../deckSupport';
import { tideAt } from '../seaSurface';
import { POND_CENTRE, POND_RADIUS } from '../../nature/pond';
import { getBrainPhysics } from '../../uqrcPhysics';
import { WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { siteToNormal } from '@/lib/world/structureFrame';
import { _resetCrewForTest, takeRole } from '../crew';
import { JETTY_TOP, getVillageDockSite, starboardOf, travel } from '../dockSite';
import { FIGHT_SWEEP_S, _resetFishingForTest, cast, getFishing, markerInZone, setFishingRandom, setFishingReward, setSharkCheck } from '../fishing';
import * as evolved from '@/lib/world/evolvedHarvest';
import {
  CAST_REACH_M, _resetHandRodForTest, castSpotFor, findCastSpot, handFloat, handRodPress, putHandRodAway, tickHandRod, waterAt,
} from '../handRod';

import { fishingLine } from '@/components/brain/sea/FishingHud';
import { registerCustomTool } from '../../toolCatalog';
import { deriveForgedTool } from '../../toolForge';
import { compositionToMolecule } from '@/lib/remix/labMaterials';
import { setHeldTool } from '@/lib/world/heldToolStore';
import { _resetNatureEventsForTest } from '@/lib/world/natureEventsStore';
import { getSeaLife, seaPoseAt, arcMetres } from '../seaLife';
import { recordSharkCaught } from '../sharks';
import { _resetSharkLureForTest, sharkDrawPose, stepSharkLure } from '../sharkLure';
import { handRodSharkStillThere, heldRod, isFishingRod, sharkAhead, sharkNearFloat } from '../handRod';

/** The shark a line cast with Lab rod `id` finds from a float at `n`, over deep water. */
function sharkNearFloatOn(id: string, n: Vec3) {
  setHeldTool({ prefabId: id, source: {} as never });
  cast(T0, 30, false, null, false, heldRod());
  return sharkNearFloat(n, 30, T0);
}

const T0 = 28_000_000;
const time = (t: number) => { setEarthPoseTime(t); endEarthFrame(); };
const site = getVillageDockSite()!;
/** The last dry spot walking down to the sea along the jetty. */
const shore = (() => {
  let last = site.jettyStart;
  for (let m = -20; m < 40; m += 0.5) {
    const n = travel(site.jettyStart, site.jettyDir, m);
    if (groundElevationAt(n) < 0) break;
    last = n;
  }
  return last;
})();
const flip = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];

function stand(n: Vec3, facing: Vec3, lift = 0) {
  const pose = getEarthPose();
  const r = BODY_SHELL_RADIUS + FOOT_CUSHION + Math.max(0, groundElevationAt(n)) + lift;
  const p = earthLocalToWorld([n[0] * r, n[1] * r, n[2] * r], pose);
  const forward = quatRotate(pose.spinQuat, facing);
  const w = getBrainPhysics();
  vi.spyOn(w, 'getBody').mockReturnValue({ pos: [...p] } as never);
  vi.spyOn(w, 'getIntent').mockReturnValue({ basis: { forward } } as never);
}

beforeEach(() => {
  _resetCrewForTest(); _resetFishingForTest(); _resetHandRodForTest();
  time(T0);
  setFishingRandom(() => 0.5);
});
afterEach(() => { vi.restoreAllMocks(); setFishingRandom(null); setFishingReward(null); setSharkCheck(null); time(T0); setEarthPoseTime(null); });

describe('a rod off the Earth', () => {
  it('casts into no sea and hears of no shark, in space or on another world', () => {
    stand(shore, site.jettyDir);
    expect(castSpotFor('self').ok).toBe(true);
    const off = registerFooting({ id: 'far-off', holds: () => true } as never);
    try {
      expect(castSpotFor('self')).toEqual({ ok: false, reason: 'There is no water to fish out here.' });
      expect(sharkAhead('self')).toBeNull();
    } finally { off(); }
  });
});

describe('evolved life on the line', () => {
  it.each(['fish', 'shark'] as const)('casts right at %s-kin ashore, and they are gone once landed', (kin) => {
    const inland = flip(site.jettyDir);
    let there = true;
    vi.spyOn(evolved, 'strandedCatch').mockImplementation(() => (there ? { n: travel(shore, inland, 4), ref: 'evolved:s:1', kin } : null));
    vi.spyOn(evolved, 'evolvedStillThere').mockImplementation(() => there);
    const landed = vi.spyOn(evolved, 'landEvolvedFish').mockImplementation(() => {});
    const got: string[] = [];
    setFishingReward((_food, kind, id) => { got.push(`${kind} ${id}`); });
    setSharkCheck(() => there);
    stand(shore, inland);
    const fight = () => {
      expect(handRodPress('self')).toBeNull();
      let t = getFishing().biteAt + 0.1;
      time(t); stand(shore, inland); tickHandRod('self');
      expect(getFishing()).toMatchObject({ phase: 'bite', on: kin });
      expect(handRodPress('self')).toBeNull();
      for (let i = 0; i < 4000 && getFishing().phase === 'fight'; i++) {
        t += 0.05; time(t);
        if (markerInZone(t)) handRodPress('self');
      }
    };
    fight();
    expect(got).toEqual([kin === 'shark' ? 'shark evolved:s:1' : 'fish null']);
    expect(landed).toHaveBeenCalledTimes(kin === 'fish' ? 1 : 0);
    there = false;
    putHandRodAway();
    expect(castSpotFor('self').ok).toBe(false);
  });
});

describe('the Fishing Rod in the hand', () => {
  it('casts into the sea from the beach, and not inland', () => {
    const spot = findCastSpot(shore, site.jettyDir)!;
    expect(spot.pond).toBe(false);
    expect(waterLevelAt(spot.n) - groundElevationAt(spot.n)).toBeCloseTo(spot.depth, 6);
    expect(Math.acos(shore[0] * spot.n[0] + shore[1] * spot.n[1] + shore[2] * spot.n[2]) * EARTH_RADIUS).toBeLessThanOrEqual(CAST_REACH_M + 0.01);
    expect(findCastSpot(shore, flip(site.jettyDir))).toBeNull();
  });

  it('casts off the whole jetty, seaward or to either side, at any tide, and never under the planks', () => {
    const side = starboardOf(site.jettyStart, site.jettyDir);
    const off = registerDeckSurface({
      id: 'test-jetty',
      elevationAt: (n) => {
        const d = [0, 1, 2].map((i) => (n[i] - site.jettyStart[i]) * EARTH_RADIUS);
        const out = d[0] * site.jettyDir[0] + d[1] * site.jettyDir[1] + d[2] * site.jettyDir[2];
        const across = d[0] * side[0] + d[1] * side[1] + d[2] * side[2];
        return out >= 0 && out <= site.jettyLength && Math.abs(across) <= 1.1 ? JETTY_TOP : null;
      },
    });
    const refused: string[] = [];
    // One in-game day, high water to low.
    for (let k = 0; k < 6; k++) {
      time(T0 + k * 2000);
      for (let m = 0; m <= site.jettyLength; m += 3) {
        const n = travel(site.jettyStart, site.jettyDir, m);
        // From where the planks reach the wet sand, both sides fish as well.
        for (const [name, dir] of [['sea', site.jettyDir], ...(m >= 30 ? [['right', side], ['left', flip(side)]] : [])] as [string, Vec3][]) {
          stand(n, dir, JETTY_TOP - Math.max(0, groundElevationAt(n)));
          const at = castSpotFor('self');
          if (at.ok === false) refused.push(`${name} at ${m} m, tide ${tideAt(n).toFixed(2)}: ${at.reason}`);
          else if (isOverDeck(at.spot.n)) refused.push(`${name} at ${m} m: under the planks`);
        }
      }
    }
    off();
    expect(refused).toEqual([]);
  });

  it('throws a long cast from up the beach, turned half away, but never inland', () => {
    const up = travel(shore, flip(site.jettyDir), 12);
    const side = starboardOf(up, site.jettyDir);
    expect(findCastSpot(up, site.jettyDir)).toBeNull();
    stand(up, site.jettyDir);
    expect(castSpotFor('self').ok).toBe(true);
    stand(shore, [0, 1, 2].map((i) => site.jettyDir[i] * 0.5 + side[i] * 0.87) as Vec3);
    expect(castSpotFor('self').ok).toBe(true);
    stand(up, flip(site.jettyDir));
    expect(castSpotFor('self').ok).toBe(false);
  });

  it('casts into the village pond', () => {
    const g = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
    const bank = siteToNormal(g, POND_CENTRE.right, POND_CENTRE.forward - POND_RADIUS - 1.5);
    expect(waterAt(bank)).toBeNull();
    expect(findCastSpot(bank, g.forward)).toMatchObject({ pond: true });
    // Never past the far bank.
    expect(waterAt(findCastSpot(bank, g.forward)!.n)).not.toBeNull();
  });

  it('casts the way the player has turned, not the way the village faces', () => {
    stand(shore, flip(site.jettyDir));
    const intent = getBrainPhysics().getIntent('self')!;
    const up = quatRotate(getEarthPose().spinQuat, shore);
    const f = intent.basis!.forward;
    const right: Vec3 = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]];
    expect(castSpotFor('self').ok).toBe(false);
    vi.spyOn(getBrainPhysics(), 'getIntent').mockReturnValue({ yaw: Math.PI, basis: { forward: f, right, up } } as never);
    expect(castSpotFor('self').ok).toBe(true);
  });

  it('waits, hooks, fights and lands the catch with the fishing engine', () => {
    const got: string[] = [];
    setFishingReward((kind: string) => { got.push(kind); return null as never; });
    stand(shore, site.jettyDir);
    expect(castSpotFor('self').ok).toBe(true);
    expect(handRodPress('self')).toBeNull();
    expect(getFishing().phase).toBe('waiting');
    expect(handFloat()).not.toBeNull();
    let t = T0;
    const step = (dt: number) => { t += dt; time(t); stand(shore, site.jettyDir); tickHandRod('self'); };
    for (let i = 0; i < 600 && getFishing().phase === 'waiting'; i++) step(0.2);
    expect(getFishing().phase).toBe('bite');
    handRodPress('self');
    expect(getFishing().phase).toBe('fight');
    for (let i = 0; i < 40 * FIGHT_SWEEP_S && getFishing().phase === 'fight'; i++) {
      step(0.05);
      if (getFishing().phase === 'fight' && markerInZone(t)) handRodPress('self');
    }
    expect(getFishing().phase).toBe('caught');
    expect(got).toHaveLength(1);
    expect(handFloat()).toBeNull();
  });

  it('catches a grown fish that lives in the pond, and takes it out for everyone', () => {
    const now = Date.UTC(2026, 11, 23, 12);
    const t0 = (now - EARTH_EPOCH_MS) / 1000;
    const fish = () => getBuilderBlockEngine().listBlocks((b) => b.kind === 'fish');
    const g = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
    const bank = siteToNormal(g, POND_CENTRE.right, POND_CENTRE.forward - POND_RADIUS - 1.5);
    time(t0);
    stand(bank, g.forward);
    // No grown fish, no cast.
    expect(handRodPress('self')).toMatch(/fry/);
    for (let i = 0; i < 200 && !syncPondFish(WORLD_GRID_ORIGIN_ANCHOR, now); i++);
    const before = fish();
    expect(before.length).toBeGreaterThan(0);
    expect(handRodPress('self')).toBeNull();
    let t = t0;
    const step = (dt: number) => { t += dt; time(t); stand(bank, g.forward); tickHandRod('self'); };
    for (let i = 0; i < 600 && getFishing().phase === 'waiting'; i++) step(0.2);
    handRodPress('self');
    for (let i = 0; i < 40 * FIGHT_SWEEP_S && getFishing().phase === 'fight'; i++) {
      step(0.05);
      if (getFishing().phase === 'fight' && markerInZone(t)) handRodPress('self');
    }
    expect(getFishing().phase).toBe('caught');
    const gone = before.filter((b) => !fish().some((f) => f.bodyId === b.bodyId));
    expect(gone).toHaveLength(1);
    expect(fishGrowth(gone[0].meta, t)).toBe(1);
    expect(listNatureEvents().filter((e) => e.kind === 'fish-caught').map((e) => e.blockId)).toEqual([gone[0].bodyId]);
  });

  it('pays nothing when someone else takes the last grown fish mid-fight', () => {
    const got: string[] = [];
    setFishingReward((kind: string) => { got.push(kind); return null as never; });
    const now = Date.UTC(2026, 11, 23, 12);
    let t = (now - EARTH_EPOCH_MS) / 1000;
    const g = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
    const bank = siteToNormal(g, POND_CENTRE.right, POND_CENTRE.forward - POND_RADIUS - 1.5);
    time(t);
    stand(bank, g.forward);
    for (let i = 0; i < 200 && !syncPondFish(WORLD_GRID_ORIGIN_ANCHOR, now); i++);
    expect(handRodPress('self')).toBeNull();
    for (let i = 0; i < 600 && getFishing().phase === 'waiting'; i++) { t += 0.2; time(t); stand(bank, g.forward); tickHandRod('self'); }
    handRodPress('self');
    expect(getFishing().phase).toBe('fight');
    const engine = getBuilderBlockEngine();
    for (const b of engine.listBlocks((x) => x.kind === 'fish')) engine.removeBlock(b.bodyId);
    expect(handRodPress('self')).toMatch(/got away/);
    expect(getFishing().phase).toBe('idle');
    expect(got).toEqual([]);
  });

  it('winds in when you walk off, put it away, or take a station aboard', () => {
    stand(shore, site.jettyDir);
    handRodPress('self');
    stand(travel(shore, flip(site.jettyDir), 3), site.jettyDir);
    tickHandRod('self');
    expect(handFloat()).toBeNull();
    expect(getFishing().phase).toBe('idle');

    stand(shore, site.jettyDir);
    handRodPress('self');
    putHandRodAway();
    expect(getFishing().phase).toBe('idle');

    handRodPress('self');
    takeRole('helm', 'self');
    tickHandRod('self');
    expect(handFloat()).toBeNull();
    expect(handRodPress('self')).toMatch(/aboard/);
  });

  it('will not fish while you swim or face dry land', () => {
    stand(shore, site.jettyDir, -3);
    expect(handRodPress('self')).toMatch(/swim/);
    stand(shore, flip(site.jettyDir));
    expect(handRodPress('self')).toMatch(/water/);
  });
});

describe('a rod drawn in the Lab', () => {
  const mix = { gold: 12 };
  const tool = deriveForgedTool(compositionToMolecule(mix, 'Gold', 1)!, { actionKind: 'fish', rodMix: mix });
  const shark = getSeaLife().find((c) => c.kind === 'shark')!;
  beforeEach(() => {
    _resetNatureEventsForTest(); _resetSharkLureForTest();
    registerCustomTool(tool);
    setHeldTool({ prefabId: tool.id, source: {} as never });
  });
  afterEach(() => { setHeldTool(null); _resetNatureEventsForTest(); });

  it('is a fishing rod, and only a Lab one has handling of its own', () => {
    expect(isFishingRod(tool.id)).toBe(true);
    expect(heldRod()!.sharkMisses).toBe(4);
    setHeldTool({ prefabId: 'tool_fishing_rod', source: {} as never });
    expect(heldRod()).toBeNull();
  });

  it('hooks the shark that swims there, draws it to the float, and lands that one', () => {
    const got: unknown[] = [];
    setFishingRandom(() => 0.99); // never a shark by luck
    setFishingReward((_f, kind, id) => { got.push([kind, id]); });
    setSharkCheck((id) => handRodSharkStillThere(id) ?? false);
    const p0 = seaPoseAt(shark, T0);
    // The angler stays where they cast from while the shark swims on.
    const wait = () => stand(travel(p0.n, flip(p0.heading), 20), p0.heading);
    wait();
    expect(sharkAhead('self')).toMatchObject({ id: shark.id });
    expect(sharkAhead('self')!.metres).toBeCloseTo(12, 0);
    expect(handRodPress('self')).toBeNull();
    let t = T0;
    const tick = () => { t += 0.1; time(t); wait(); tickHandRod('self'); stepSharkLure(t); };
    while (getFishing().phase === 'waiting' && t < T0 + 60) tick();
    expect(getFishing()).toMatchObject({ phase: 'bite', on: 'shark', sharkId: shark.id });
    for (let i = 0; i < 40; i++) tick();
    expect(arcMetres(sharkDrawPose(shark, t).n, handFloat()!.n)).toBeLessThan(4);
    handRodPress('self');
    for (let i = 0; i < 4000 && getFishing().phase === 'fight'; i++) {
      t += 0.05; time(t);
      if (markerInZone(t)) handRodPress('self');
    }
    expect(getFishing().phase).toBe('caught');
    expect(got).toEqual([['shark', shark.id]]);
  });

  it('can hook evolved shark-kin, but never announces them', () => {
    vi.spyOn(evolved, 'nearestEvolvedShark').mockReturnValue({ id: 'evolved:s:1', metres: 2 });
    vi.spyOn(evolved, 'evolvedStillThere').mockReturnValue(true);
    stand(shore, site.jettyDir);
    expect(sharkAhead('self')).toBeNull();
    expect(handRodPress('self')).toBeNull();
    let t = T0;
    const told = new Set<string>();
    while (getFishing().phase === 'waiting' && t < T0 + 60) {
      t += 0.2; time(t); stand(shore, site.jettyDir); tickHandRod('self');
      if (getFishing().phase === 'waiting') told.add(fishingLine(getFishing()));
    }
    expect(getFishing()).toMatchObject({ phase: 'bite', on: 'shark', sharkId: 'evolved:s:1' });
    expect([...told]).toEqual(['Waiting for a bite']);
  });

  it('goes for the next shark once one is landed: it says how far and which way, and fish wait', () => {
    // From a boat by day, over deep water, with the only shark about just landed.
    const n = seaPoseAt(shark, T0).n;
    recordSharkCaught(shark.id, Date.now());
    const next = sharkNearFloatOn(tool.id, n);
    expect(next!.id).not.toBe(shark.id);
    expect(next!.toward).toMatch(/^(N|NE|E|SE|S|SW|W|NW)$/);
    const there = getSeaLife().find((c) => c.id === next!.id)!;
    expect(next!.metres).toBeCloseTo(arcMetres(n, seaPoseAt(there, T0).n), 3);
    expect(fishingLine({ ...getFishing(), near: { ...next!, metres: 400 } })).toBe(`Shark 400 m ${next!.toward} · get within 110 m`);
    // Sailed over there, it is in reach.
    expect(sharkNearFloatOn(tool.id, seaPoseAt(there, T0).n)).toMatchObject({ id: next!.id, metres: 0 });
  });

  it('finds no shark where none swims, nor one already caught', () => {
    const p = seaPoseAt(shark, T0);
    stand(travel(p.n, flip(p.heading), 20), p.heading);
    recordSharkCaught(shark.id);
    expect(sharkAhead('self')?.id).not.toBe(shark.id);
    stand(shore, site.jettyDir);
    expect(sharkAhead('self')).toBeNull();
  });
});
