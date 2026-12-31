/**
 * Settlers reshape the ground of their own land off the Earth: they dig it down,
 * raise it and make it level, everybody sees and walks on the same new ground,
 * and nobody else's land moves with it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import { isCindraLava, veinAt } from '@/lib/brain/cindraLava';
import { endEarthFrame, setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { BODY_LIFT_M } from '@/lib/brain/footing';
import { FINE } from '@/lib/brain/globe';
import { fineCellGeometry, globeGeometry, leaveOutCells } from '@/lib/brain/globeGeometry';
import { PLANET_POOLS } from '@/lib/brain/planetPools';
import { PLANETS, type PlanetId } from '@/lib/brain/planets';
import { groundOver, groundToScene, upAt } from '@/lib/brain/worldGround';
import { _resetHarvestedForTest, getHarvested, listOfflineHarvested, recordHarvest } from '@/lib/remix/harvestedInventory';
import { LAND_CLAIM_TYPE, _resetLandClaimsForTest, recordLocalLandClaims, signLandClaim, type LandClaim } from '../landClaimsStore';
import { DIG_MAX_DEPTH_M } from '../digStrata';
import { landWorldOfBlock, normalToTangent, tangentDirection, type LandWorldId } from '../landGrid';
import { PLOT_CELL, tangentToCell } from '../landPlots';
import { recordPlayerHarvest } from '../playerHarvest';
import { _resetPlayModeForTest } from '../playMode';
import {
  SHAPE_REACH_M, _resetShapesForTest, acceptPeerShapes, fixedGround, isReshaped, listShapes, naturalHeight, recheckShapes,
  deepestDug, reshapeBlock, shapedHeight, shareOwnShapes, type LandShape,
} from '../terraform';
import { mayReshape, setRavenOver, workGround } from '../terraformActions';
import { applyToolToTarget } from '../toolActions';

interface Player { id: string; publicKey: string; key: string }
const auth = vi.hoisted(() => ({ user: null as { id: string; publicKey: string } | null, key: null as string | null }));
vi.mock('@/lib/auth', async (load) => ({
  ...(await load<object>()),
  getCurrentUser: () => auth.user,
  getCachedPrivateKey: async () => auth.key,
}));
const walker = vi.hoisted(() => ({ pos: [0, 0, 0] as [number, number, number], forward: [0, 0, 1] as [number, number, number] }));
vi.mock('@/lib/brain/uqrcPhysics', async (load) => ({
  ...(await load<object>()),
  getBrainPhysics: () => ({
    getBody: () => ({ pos: walker.pos }),
    getIntent: () => ({ yaw: 0, basis: { forward: walker.forward } }),
    pitOf: () => null,
    sampleSwingAt: () => ({ intensity: 0, curvatureLoad: 0 }),
  }),
}));

async function newPlayer(): Promise<Player> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  return { id: await computeUserId(publicKey), publicKey, key: arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey)) };
}

type Block = { cx: number; cz: number };
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return v.map((x) => x / l) as Vec3; };
const blockAt = (n: Vec3, world: PlanetId): Block => { const t = normalToTangent(unit(n), world); return tangentToCell(t.tx, t.tz); };
const at = (c: Block, x = 0.5, z = 0.5): Vec3 => tangentDirection((c.cx + x) * PLOT_CELL, (c.cz + z) * PLOT_CELL);
const HOME = blockAt([0.62, 0.3, 0.7], 'nivara');
const beside = (x: number, z: number): Block => ({ cx: HOME.cx + x, cz: HOME.cz + z });
const height = (c: Block, x?: number, z?: number) => groundOver(at(c, x, z), landWorldOfBlock(c.cx));
const claimFor = (p: Player, c: Block, claimedAt = 1000): Promise<LandClaim> =>
  signLandClaim({ type: LAND_CLAIM_TYPE, ...c, ownerId: p.id, claimedAt, priceSwarm: 3 }, p.key, p.publicKey);

let sent: LandShape[] = [];
function device(p: Player, claims: LandClaim[]): void {
  localStorage.clear();
  _resetLandClaimsForTest();
  sent = [];
  _resetShapesForTest((s) => sent.push(s));
  recordLocalLandClaims(claims);
  auth.user = p;
  auth.key = p.key;
}
/** Stand in the middle of a block, facing the next one along. */
function stand(c: Block): void {
  setEarthPoseTime(0); endEarthFrame();
  const world = landWorldOfBlock(c.cx);
  const [from, to] = [groundToScene(at(c), world, BODY_LIFT_M), groundToScene(at({ cx: c.cx + 1, cz: c.cz }), world, BODY_LIFT_M)];
  walker.pos = from;
  // Level, however far up or down the next block lies.
  const up = upAt(from);
  const way = to.map((v, i) => v - from[i]);
  const rise = way.reduce((sum, v, i) => sum + v * up[i], 0);
  walker.forward = unit(way.map((v, i) => v - rise * up[i]) as Vec3);
}
const dirt = () => getHarvested('good:dirt');
/** A block whose ground, and the next one's, may be reshaped. */
function clearBlock(world: Exclude<LandWorldId, 'earth'>): Block {
  if (world === 'nivara') return HOME;
  for (let a = 0.3; a < 6; a += 0.1) {
    const t = normalToTangent(unit([Math.cos(a), 0.3, Math.sin(a)]), world);
    const c = tangentToCell(t.tx, t.tz);
    if (!fixedGround(c) && !fixedGround({ cx: c.cx + 1, cz: c.cz })) return c;
  }
  throw new Error(`no clear ground on ${world}`);
}

let me: Player, other: Player;
beforeEach(async () => { [me, other] = [await newPlayer(), await newPlayer()]; _resetHarvestedForTest(); });
afterEach(() => { _resetShapesForTest(); setEarthPoseTime(null); endEarthFrame(); });

describe('reshaped ground', () => {
  it('goes down in the middle of the block and stays as it was from its edges out', async () => {
    device(me, [await claimFor(me, HOME)]);
    const around = [-0.4, 0, 0.3, 1, 1.2, 1.7].flatMap((x) => [-0.3, 0, 0.6, 1, 1.4].map((z) => [x, z] as const))
      .filter(([x, z]) => x <= 0 || x >= 1 || z <= 0 || z >= 1);
    const before = around.map(([x, z]) => height(HOME, x, z));
    reshapeBlock(HOME, me.id, naturalHeight(HOME) - 3);
    expect(height(HOME)).toBeCloseTo(naturalHeight(HOME) - 3, 2);
    // The fine triangles are half a metre wide, so one can reach a little over the line.
    around.forEach(([x, z], i) => {
      const clear = x <= -0.25 || x >= 1.25 || z <= -0.25 || z >= 1.25;
      if (clear) expect(height(HOME, x, z)).toBeCloseTo(before[i], 3);
    });
    reshapeBlock(HOME, me.id, null);
    expect(height(HOME)).toBeCloseTo(naturalHeight(HOME), 6);
    expect([...PLANETS.nivara.globe.reshaped()]).toHaveLength(0);
  });

  it('never moves ground that is not the owner’s, by a hair, on any world and however deep', async () => {
    let looked = 0;
    for (const world of ['moon', 'cindra', 'verdane', 'nivara'] as const) {
      for (let i = 0; i < 12; i++) {
        const y = 0.85 - i * 0.15, a = i * 2.4 + 0.3, s = Math.sqrt(1 - y * y);
        const t = normalToTangent([s * Math.cos(a), y, s * Math.sin(a)], world);
        const c = tangentToCell(t.tx, t.tz);
        // Three of a square of four, so that a neighbour lies in the crook of a mine as well.
        const mine = [[0, 0], [1, 0], [0, 1]].map(([x, z]) => ({ cx: c.cx + x, cz: c.cz + z }));
        if (mine.some((m) => fixedGround(m))) continue;
        device(me, await Promise.all(mine.map((m) => claimFor(me, m))));
        const around: Vec3[] = [];
        for (let x = -1; x <= 3; x += 0.09) for (let z = -1; z <= 3; z += 0.09) {
          if (!mine.some((m) => x >= m.cx - c.cx && x <= m.cx - c.cx + 1 && z >= m.cz - c.cz && z <= m.cz - c.cz + 1)) around.push(at(c, x, z));
        }
        const before = around.map((n) => groundOver(n, world));
        for (const m of mine) reshapeBlock(m, me.id, naturalHeight(m) - DIG_MAX_DEPTH_M);
        for (const m of mine) expect(height(m)).toBeCloseTo(naturalHeight(m) - DIG_MAX_DEPTH_M, 1);
        const moved = Math.max(...around.map((n, k) => Math.abs(groundOver(n, world) - before[k])));
        expect(moved).toBeLessThan(0.001);
        looked += 1;
      }
    }
    expect(looked).toBeGreaterThan(20);
  });

  it('is one level field where a settler’s blocks have one height, but not across to another’s', async () => {
    const mine = [0, 1, 2].flatMap((x) => [0, 1, 2].map((z) => beside(x, z)));
    const theirs = beside(3, 1);
    device(me, [...await Promise.all(mine.map((c) => claimFor(me, c))), await claimFor(other, theirs)]);
    const level = naturalHeight(HOME) + 2;
    for (const c of mine) reshapeBlock(c, me.id, level);
    reshapeBlock(theirs, other.id, level);
    // All but the slope at the rim, and the one fine triangle that turns onto it.
    for (let x = 0.75; x < 2.25; x += 0.17) for (let z = 0.75; z < 2.25; z += 0.17) expect(height(HOME, x, z)).toBeCloseTo(level, 2);
    expect(Math.abs(height(HOME, 3, 1.5) - PLANETS.nivara.globe.naturalAt(at(HOME, 3, 1.5)))).toBeLessThan(0.6);
  });

  it('is drawn with the triangles that are stood on, with no gap to the ground round it', async () => {
    device(me, [await claimFor(me, HOME), await claimFor(me, beside(1, 0))]);
    reshapeBlock(HOME, me.id, naturalHeight(HOME) - 4);
    reshapeBlock(beside(1, 0), me.id, naturalHeight(beside(1, 0)) + 1);
    const { globe, radius } = PLANETS.nivara;
    const plain = globeGeometry(globe, 1);
    const cells = [...globe.reshaped()];
    leaveOutCells(plain, globe, cells);
    const meshes = [plain, ...cells.map((c) => fineCellGeometry(globe, c, plain))].map((g) => new THREE.Mesh(g, new THREE.MeshBasicMaterial()));
    for (let i = 0; i < 60; i++) {
      const n = at(HOME, -2.3 + ((i * 0.37) % 6), -2.1 + ((i * 0.61) % 5));
      const ray = new THREE.Raycaster(new THREE.Vector3(...n).multiplyScalar(radius + 50), new THREE.Vector3(...n).negate());
      // Front faces only, so it also shows which way they are turned.
      const hits = ray.intersectObjects(meshes);
      expect(hits[0]?.point.length()).toBeCloseTo(radius + globe.groundAt(n), 2);
    }
    leaveOutCells(plain, globe, []);
    expect(plain.getIndex()!.array).toEqual(globeGeometry(globe, 1).getIndex()!.array);
    expect(FINE).toBeGreaterThan(10);
  });

  it('leaves Cindra’s lava where it runs', async () => {
    let n: Vec3 = [1, 0, 0];
    for (let i = 0; i < 20_000; i++) {
      const y = 0.8 - (1.6 * i) / 20_000, a = i * 2.39996, s = Math.sqrt(1 - y * y);
      n = [s * Math.cos(a), y, s * Math.sin(a)];
      if (isCindraLava(n) && !fixedGround(blockAt(n, 'cindra'))) break;
    }
    const c = blockAt(n, 'cindra');
    device(me, [await claimFor(me, c)]);
    const before = veinAt(at(c));
    reshapeBlock(c, me.id, naturalHeight(c) + 5);
    expect(height(c)).toBeCloseTo(naturalHeight(c) + 5, 1);
    expect(veinAt(at(c))).toBe(before);
  });

  it('never touches the banks of a life pool, nor the poles', () => {
    for (const world of ['cindra', 'verdane', 'nivara'] as const) {
      for (const p of PLANET_POOLS[world]) expect(fixedGround(blockAt(p.n, world))).toMatch(/life pool/);
      expect(fixedGround(blockAt([0.01, 1, 0.01], world))).toMatch(/pole/);
    }
    expect(fixedGround(HOME)).toBeNull();
    expect(fixedGround({ cx: 40, cz: 16 })).not.toBeNull(); // the Earth has holes instead
  });
});

describe('sharing it', () => {
  const wire = () => JSON.parse(JSON.stringify(sent)) as LandShape[];

  it('reaches another player at the same height, survives a reload, and goes back to natural for all', async () => {
    const claim = await claimFor(me, HOME);
    device(me, [claim]);
    reshapeBlock(HOME, me.id, naturalHeight(HOME) - 2);
    expect(await shareOwnShapes()).toBe(1);
    expect(await shareOwnShapes()).toBe(0);
    const dug = wire();
    const down = height(HOME);
    reshapeBlock(HOME, me.id, null);
    await shareOwnShapes();
    const back = wire().slice(1);

    device(other, [claim]);
    expect(await acceptPeerShapes(dug)).toBe(1);
    expect(height(HOME)).toBeCloseTo(down, 6);
    const saved = localStorage.getItem('brain-land-shapes-v1')!;
    _resetShapesForTest();
    localStorage.setItem('brain-land-shapes-v1', saved);
    expect(shapedHeight(HOME)).toBeCloseTo(naturalHeight(HOME) - 2, 2);
    expect(height(HOME)).toBeCloseTo(down, 6);
    expect(await acceptPeerShapes(back)).toBe(1);
    expect(await acceptPeerShapes(dug)).toBe(0);
    expect(height(HOME)).toBeCloseTo(naturalHeight(HOME), 6);
  });

  it('is refused on land that is not the signer’s, when changed on the way, and past the limit', async () => {
    const claim = await claimFor(me, HOME);
    // Someone digging on land they do not hold.
    device(other, [claim]);
    reshapeBlock(HOME, other.id, naturalHeight(HOME) - 2);
    expect(await shareOwnShapes()).toBe(0);
    // They say they hold it.
    device(other, [await claimFor(other, HOME)]);
    reshapeBlock(HOME, other.id, naturalHeight(HOME) - 2);
    await shareOwnShapes();
    const theirs = wire();
    device(me, [claim]);
    expect(await acceptPeerShapes(theirs)).toBe(0);
    reshapeBlock(HOME, me.id, naturalHeight(HOME) - 2);
    await shareOwnShapes();
    const mine = wire()[0];
    reshapeBlock(HOME, me.id, naturalHeight(HOME) - DIG_MAX_DEPTH_M - 5);
    await shareOwnShapes();
    const deep = wire()[1];
    reshapeBlock(HOME, me.id, naturalHeight(HOME) + SHAPE_REACH_M + 1);
    await shareOwnShapes();
    const high = { ...wire()[2], dug: 0 };
    device(other, [claim]);
    expect(await acceptPeerShapes([{ ...mine, height: mine.height! + 1 }])).toBe(0);
    expect(await acceptPeerShapes([deep, high])).toBe(0);
    // Its mine is deeper than it says it was ever dug.
    expect(await acceptPeerShapes([{ ...mine, dug: 0 }])).toBe(0);
    expect(await acceptPeerShapes([mine])).toBe(1);
  });

  it('never forgets how deep a block was mined, whichever of the owner’s devices wrote last', async () => {
    const claim = await claimFor(me, HOME);
    device(me, [claim]);
    reshapeBlock(HOME, me.id, naturalHeight(HOME) - 60, 2000);
    await shareOwnShapes();
    const mined = wire();
    // The other device had not heard of the mine.
    device(me, [claim]);
    reshapeBlock(HOME, me.id, naturalHeight(HOME) + 1, 3000);
    await shareOwnShapes();
    const raised = wire();
    expect(raised[0].dug).toBe(0);
    for (const order of [[mined, raised], [raised, mined]]) {
      device(other, [claim]);
      for (const records of order) await acceptPeerShapes(records);
      expect(shapedHeight(HOME)).toBeCloseTo(naturalHeight(HOME) + 1, 2);
      expect(deepestDug(HOME)).toBeCloseTo(60, 2);
    }
    // It is still known after a reload.
    const kept = ['brain-land-shapes-v1', 'brain-land-deepest-v1'].map((k) => [k, localStorage.getItem(k)!]);
    _resetShapesForTest();
    for (const [k, v] of kept) localStorage.setItem(k, v);
    expect(deepestDug(HOME)).toBeCloseTo(60, 2);
    // The owner's device says it again with the depth, for those who only hear the last record.
    device(me, [claim]);
    await acceptPeerShapes(raised);
    await acceptPeerShapes(mined);
    sent = [];
    expect(await shareOwnShapes()).toBe(1);
    expect(wire()[0]).toMatchObject({ height: raised[0].height, dug: mined[0].dug });
  });

  it('waits for the land claim it rests on', async () => {
    const claim = await claimFor(me, HOME);
    device(me, [claim]);
    reshapeBlock(HOME, me.id, naturalHeight(HOME) - 2);
    await shareOwnShapes();
    const early = wire();
    device(other, []);
    expect(await acceptPeerShapes(early)).toBe(0);
    expect(listShapes()).toHaveLength(0);
    recordLocalLandClaims([claim]);
    await recheckShapes();
    expect(isReshaped(HOME)).toBe(true);
  });
});

describe('working the ground', () => {
  const NEXT = beside(1, 0);

  it('digs with a shovel or a pick, raises with Dirt, and never makes Dirt from nothing', async () => {
    device(me, [await claimFor(me, NEXT)]);
    stand(HOME);
    expect(await applyToolToTarget('tool_shovel_stone', null, me.id)).toBe(true);
    expect(await applyToolToTarget('tool_pick_stone', null, me.id)).toBe(true);
    expect(shapedHeight(NEXT)).toBeCloseTo(naturalHeight(NEXT) - 1, 2);
    expect(dirt()).toBe(2);
    workGround('raise', 'tool_shovel_stone', me.id);
    workGround('raise', 'tool_shovel_stone', me.id);
    expect(isReshaped(NEXT)).toBe(false);
    expect(dirt()).toBe(0);
    expect(workGround('raise', 'tool_shovel_stone', me.id)).toBe(false);
    for (let i = 0; i < SHAPE_REACH_M * 2; i++) workGround('dig', 'tool_shovel_stone', me.id);
    expect(shapedHeight(NEXT)).toBeCloseTo(naturalHeight(NEXT) - SHAPE_REACH_M, 2);
    expect(dirt()).toBe(SHAPE_REACH_M * 2);
  });

  it('gives Dirt back to the bag it came from: offline Dirt never comes out of the ground as tradable', async () => {
    device(me, [await claimFor(me, NEXT)]);
    stand(HOME);
    const bags = () => [getHarvested('good:dirt', { onlineOnly: true }), listOfflineHarvested().find((h) => h.symbol === 'good:dirt')?.count ?? 0];
    recordHarvest('good:dirt', 2, 'offline');
    recordHarvest('good:dirt', 1, 'online');
    _resetPlayModeForTest({ online: false });
    for (let i = 0; i < 3; i++) expect(workGround('raise', 'tool_shovel_stone', me.id)).toBe(true);
    expect(bags()).toEqual([0, 0]);
    _resetPlayModeForTest({ online: true });
    for (let i = 0; i < 3; i++) workGround('dig', 'tool_shovel_stone', me.id);
    expect(bags()).toEqual([1, 2]);
    // New ground dug online is online Dirt.
    workGround('dig', 'tool_shovel_stone', me.id);
    expect(bags()).toEqual([2, 2]);
    // Earth somebody else's device put there.
    reshapeBlock(NEXT, me.id, naturalHeight(NEXT) + 1);
    workGround('dig', 'tool_shovel_stone', me.id);
    expect(bags()).toEqual([2, 3]);
    _resetPlayModeForTest();
  });

  it('makes the block ahead level with where you stand', async () => {
    device(me, [await claimFor(me, HOME), await claimFor(me, NEXT)]);
    recordPlayerHarvest('dirt', 2);
    reshapeBlock(HOME, me.id, naturalHeight(NEXT) + 3);
    stand(HOME);
    // Two Dirt reach only part of the way.
    workGround('level', 'tool_shovel_stone', me.id);
    expect(shapedHeight(NEXT)).toBeLessThan(naturalHeight(NEXT) + 1.3);
    expect(dirt()).toBe(0);
    recordPlayerHarvest('dirt', 10);
    workGround('level', 'tool_shovel_stone', me.id);
    expect(shapedHeight(NEXT)).toBeCloseTo(shapedHeight(HOME), 2);
    expect(dirt()).toBe(6);
    expect(workGround('level', 'tool_shovel_stone', me.id)).toBe(false);
  });

  it('goes on down as a mine: each world’s own minerals in the Earth’s layers, with the Earth’s tools, once', async () => {
    const spots: [Exclude<LandWorldId, 'earth'>, string | null, string][] = [
      ['nivara', 'icecrystal', 'silver'], ['cindra', 'obsidian', 'firegem'], ['verdane', 'copper', 'jade'], ['moon', null, 'gold'],
    ];
    for (const [world, common, rare] of spots) {
      _resetHarvestedForTest();
      const from = clearBlock(world);
      const c = { cx: from.cx + 1, cz: from.cz };
      device(me, [await claimFor(me, c)]);
      stand(from);
      const depth = () => naturalHeight(c) - shapedHeight(c);
      const digWith = (tool: string) => { while (workGround('dig', tool, me.id)); return depth(); };
      expect(digWith('tool_shovel_stone')).toBeCloseTo(20, 1);
      expect([dirt(), getHarvested('good:clay')]).toEqual([20, 4]);
      expect(digWith('tool_pick_stone')).toBeCloseTo(52, 1);
      if (common) expect(getHarvested(`good:${common}`)).toBe(5);
      expect(getHarvested(`good:${rare}`)).toBe(0);
      expect(digWith('tool_pick_prospector')).toBeCloseTo(DIG_MAX_DEPTH_M, 1);
      expect(getHarvested(`good:${rare}`)).toBe(5);
      expect([dirt(), getHarvested('good:clay')]).toEqual([20, 4]);
      // The floor is where the block says, and walked on there.
      expect(height(c)).toBeCloseTo(naturalHeight(c) - DIG_MAX_DEPTH_M, 1);
      // Filled again, it is Dirt all the way: the minerals are gone, and the Dirt is what was put in.
      recordPlayerHarvest('dirt', 500);
      while (workGround('raise', 'tool_shovel_stone', me.id));
      expect(depth()).toBeCloseTo(-SHAPE_REACH_M, 1);
      expect(digWith('tool_shovel_stone')).toBeCloseTo(DIG_MAX_DEPTH_M, 1);
      expect(dirt()).toBe(520);
      expect([getHarvested(`good:${rare}`), getHarvested('good:clay')]).toEqual([5, 4]);
    }
  });

  it('a mine does not pull down the owner’s land beside it, nor is it dug by levelling', async () => {
    device(me, [await claimFor(me, HOME), await claimFor(me, NEXT)]);
    reshapeBlock(HOME, me.id, naturalHeight(HOME) - 60);
    reshapeBlock(NEXT, me.id, naturalHeight(NEXT) + 0.5);
    for (const x of [0.3, 0.5, 0.7, 0.95]) expect(height(NEXT, x)).toBeGreaterThan(naturalHeight(NEXT) - 1);
    stand(HOME);
    workGround('level', 'tool_shovel_stone', me.id);
    expect(shapedHeight(NEXT)).toBeCloseTo(naturalHeight(NEXT) - SHAPE_REACH_M, 1);
  });

  it('not under The Raven', async () => {
    device(me, [await claimFor(me, NEXT)]);
    setRavenOver((world) => (world === 'nivara' ? at(beside(5, 0)) : null));
    expect(mayReshape(NEXT, me.id)).toMatchObject({ ok: false, reason: expect.stringMatching(/Raven/) });
    setRavenOver(() => null);
    expect(mayReshape(NEXT, me.id).ok).toBe(true);
  });

  it('only on your own land', async () => {
    device(me, [await claimFor(other, NEXT)]);
    stand(HOME);
    expect(workGround('dig', 'tool_shovel_stone', me.id)).toBe(false);
    expect(isReshaped(NEXT)).toBe(false);
    expect(mayReshape(NEXT, me.id)).toMatchObject({ ok: false, reason: expect.stringMatching(/another player/) });
    expect(mayReshape(beside(5, 5), me.id)).toMatchObject({ ok: false, reason: expect.stringMatching(/Claim this block/) });
    expect(mayReshape(NEXT, other.id)).toEqual({ ok: true });
    expect(mayReshape(NEXT, undefined).ok).toBe(false);
  });
});
