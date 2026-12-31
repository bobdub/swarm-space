import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { earthLocalToWorld, getEarthPose, setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { earthLocalPointToWorld, fromFrame } from '@/lib/brain/footing';
import { isCindraLava } from '@/lib/brain/cindraLava';
import { blockLines, paintRelief, plotsOn } from '@/lib/brain/groundMap';
import { canvasToMap, getNorthFrame, unprojectFromMap } from '@/lib/brain/mapProjection';
import { groundOver, groundToScene, worldRadius } from '@/lib/brain/worldGround';
import { GroundMapView } from '@/components/brain/groundMapDraw';
import { getOwnLand, getOwnLandLandmarks } from '@/lib/brain/mapLandmarks';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import { WORLDS } from '@/lib/raven/ship/worlds';
import type { ShipPose } from '@/lib/raven/ship/berth';
import { chartFrom } from '@/lib/raven/ship/spaceChart';
import { starboardOf } from '@/lib/brain/sea/dockSite';
import { blockStatus, claimBlockWithMarker, installLandClaimRules, isWaterBlock, type ClaimDeps } from '../boundaryMarker';
import { fencePanelMatrix, landHoldings, saleSignEdge } from '../landFences';
import {
  LAND_FACE_COUNT, LAND_WORLDS, blockExists, blockIsWhole, blocksAcrossJoin, blocksOnWorld, chordMetres, drawnGroundRadius,
  gridToWorldPoint, groundMetres, landFaceAt, landFaceOfTangent, landFaces, landUnder, landWorldFrame, landWorldOfBlock, normalToTangent,
  tangentDirection, tangentToSurfaceLocal, type LandWorldId,
} from '../landGrid';
import { _resetLandClaimsForTest, acceptPeerLandClaim, isLandClaimShape, listLandClaims } from '../landClaimsStore';
import { canBuildAtWorldPoint, worldPointToTangent } from '../landPermissions';
import { appraiseBlock, metresBetween } from '../realEstateAppraisal';
import { _resetLandRoadsForTest } from '../landRoads';
import { breakRoadBlock, layRoadBlock, roadConnects } from '../roads';
import { PLOT_CELL, clearLandPlotsCache, loadLandPlots, tangentToCell } from '../landPlots';

const AWAY = LAND_WORLDS.filter((w) => w !== 'earth');
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
const spots = (count: number): Vec3[] => Array.from({ length: count }, (_, i) => {
  const y = 1 - (2 * i + 1) / count, r = Math.sqrt(1 - y * y), a = i * 2.399963;
  return [r * Math.cos(a), y, r * Math.sin(a)];
});
const cellAt = (n: Vec3, world: LandWorldId) => { const t = normalToTangent(n, world); return tangentToCell(t.tx, t.tz); };
/** Where someone standing on a world's ground is in the scene. */
const standing = (n: Vec3, world: LandWorldId): Vec3 => {
  const r = drawnGroundRadius(n, world) + 1;
  return earthLocalPointToWorld(fromFrame(landWorldFrame(world), [n[0] * r, n[1] * r, n[2] * r]), getEarthPose());
};

async function buyer() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const priv = arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  const id = await computeUserId(publicKey);
  const burned: number[] = [];
  const deps: ClaimDeps = {
    getUser: () => ({ id, publicKey }), getPrivateKey: async () => priv, getBalance: async () => 100,
    burn: async ({ amount }) => { burned.push(amount); }, now: () => 1_000_000,
  };
  return { id, deps, burned };
}

beforeEach(() => { localStorage.clear(); _resetLandRoadsForTest(); clearLandPlotsCache(); _resetLandClaimsForTest(); setEarthPoseTime(12_345); });
afterEach(() => { setEarthPoseTime(null); _resetLandClaimsForTest(); });

describe.each(AWAY)('land on %s', (world) => {
  it('has a number for every spot, and finds the spot again', () => {
    for (const n of spots(4000)) {
      const t = normalToTangent(n, world);
      const c = tangentToCell(t.tx, t.tz);
      expect(chordMetres(unit(tangentToSurfaceLocal(t.tx, t.tz)), n, world)).toBeLessThan(0.001);
      expect(landWorldOfBlock(c.cx)).toBe(world);
      expect(blockExists(c.cx, c.cz)).toBe(true);
      expect(isWaterBlock(c.cx, c.cz)).toBe(false);
    }
  });

  it('keeps blocks close to square', () => {
    for (const n of spots(1000)) {
      const { cx, cz } = cellAt(n, world);
      const at = (x: number, z: number) => tangentDirection((cx + x) * PLOT_CELL, (cz + z) * PLOT_CELL);
      for (const side of [chordMetres(at(0, 0), at(1, 0), world), chordMetres(at(0, 0), at(0, 1), world)]) {
        expect(side).toBeGreaterThan(2.45);
        expect(side).toBeLessThan(3.25);
      }
    }
  });

  it('is found under the feet of whoever stands there, wherever the world has turned to', () => {
    for (const seconds of [0, 777, 90_000]) {
      setEarthPoseTime(seconds);
      for (const n of spots(40)) {
        const here = standing(n, world);
        expect(landUnder(here).world).toBe(world);
        const t = worldPointToTangent(here)!;
        const asked = normalToTangent(n, world);
        expect(t.tx).toBeCloseTo(asked.tx, 3);
        expect(t.tz).toBeCloseTo(asked.tz, 3);
        // Drawn where they stand, too.
        const p = gridToWorldPoint(t.tx, t.tz);
        expect(Math.hypot(p[0] - here[0], p[1] - here[1], p[2] - here[2])).toBeCloseTo(1, 1);
      }
    }
  });

  it('can be bought, fenced and passed on to peers', async () => {
    installLandClaimRules();
    const { id, deps, burned } = await buyer();
    const t = worldPointToTangent(standing(unit([0.3, 0.5, -0.8]), world))!;
    const cell = tangentToCell(t.tx, t.tz);
    expect(blockStatus(cell.cx, cell.cz, id).status).toBe('free');
    const res = await claimBlockWithMarker({ ...cell, ownerId: id }, deps);
    expect(res.ok).toBe(true);
    expect(burned).toEqual([3]);
    expect(blockStatus(cell.cx, cell.cz, id).status).toBe('own');
    expect(blockStatus(cell.cx, cell.cz, 'someone').status).toBe('foreign');
    expect(canBuildAtWorldPoint(gridToWorldPoint(t.tx, t.tz), 'someone').ok).toBe(false);

    const [holding] = landHoldings(loadLandPlots()).filter((h) => h.ownerId === id);
    expect(holding.world).toBe(world);
    expect(holding.edges).toHaveLength(4);
    const m = fencePanelMatrix(holding.edges[0]);
    const foot: Vec3 = [m[12], m[13], m[14]];
    expect(Math.hypot(...foot)).toBeCloseTo(drawnGroundRadius(unit(foot), world), 3);

    expect(getOwnLand(id).map((l) => l.world)).toEqual([world]);
    expect(getOwnLandLandmarks(id)).toEqual([]);

    const [claim] = listLandClaims();
    _resetLandClaimsForTest();
    installLandClaimRules();
    expect(await acceptPeerLandClaim(JSON.parse(JSON.stringify(claim)), 1_000_000)).toBe(true);
  });
});

describe('the numbers of the worlds', () => {
  it('never overlap, and stop after the last world', () => {
    expect(landFaces()).toHaveLength(LAND_WORLDS.length * LAND_FACE_COUNT);
    expect(LAND_WORLDS).toEqual(['earth', 'moon', 'cindra', 'verdane', 'nivara']);
    const last = landFaces().length - 1;
    const claim = {
      type: 'land_claim', cx: last * 2000 + 200, cz: 0, ownerId: 'a', claimedAt: 1, priceSwarm: 3, signerPublicKey: 'k', signature: 's',
    };
    expect(isLandClaimShape(claim)).toBe(true);
    expect(blockExists(last * 2000, 0)).toBe(true);
    expect(blockExists((last + 1) * 2000, 0)).toBe(false);
  });

  it('carry land over the joins of the Moon, but never onto another world', () => {
    let joins = 0;
    for (let cx = 24_000; cx < 24_200; cx++) {
      for (const o of blocksAcrossJoin(cx, 2, 1, 0)) {
        if (!blockIsWhole(cx, 2)) continue;
        joins += 1;
        expect(landWorldOfBlock(o.cx)).toBe('moon');
        expect(landFaceOfTangent((o.cx + 0.5) * PLOT_CELL)).not.toBe(12);
      }
    }
    expect(joins).toBeGreaterThan(0);
  });

  it('leave a point over the Earth to the Earth', () => {
    expect(landUnder(earthLocalToWorld([0, 1700, 0], getEarthPose())).world).toBe('earth');
  });
});

describe('the land market off the Earth', () => {
  it('counts the blocks of a world by what its sheets come to', () => {
    const all = landFaces().slice(12, 24);
    const lean = spots(50_000).map((n) => Math.max(...all.map(({ normal: f }) => n[0] * f[0] + n[1] * f[1] + n[2] * f[2])));
    const share = lean.reduce((a, b) => a + b, 0) / lean.length;
    const { radius } = WORLDS.moon;
    expect(blocksOnWorld('moon') / ((4 * Math.PI * radius ** 2 * share) / PLOT_CELL ** 2)).toBeCloseTo(1, 1);
  });

  it('prices a block by its own world alone', async () => {
    const { id, deps } = await buyer();
    const cell = cellAt(unit([0.3, 0.5, -0.8]), 'moon');
    const wild = appraiseBlock(cell.cx, cell.cz);
    expect(wild.price).toBe(3);
    expect(wild.factors).toMatchObject({ bar: 0, jetty: 0, village: 0 });
    // The same way out from the middle of the Earth and of Cindra.
    const home = cellAt(unit([0.3, 0.5, -0.8]), 'earth');
    const before = appraiseBlock(home.cx, home.cz).price;
    for (let i = 0; i < 16; i++) {
      const res = await claimBlockWithMarker({ cx: cell.cx + (i % 4), cz: cell.cz + 1 + Math.floor(i / 4), ownerId: id }, deps);
      expect(res.ok).toBe(true);
    }
    expect(appraiseBlock(cell.cx, cell.cz).tier).toBe('settlement');
    expect(appraiseBlock(home.cx, home.cz).price).toBe(before);
    const far = cellAt(unit([0.3, 0.5, -0.8]), 'cindra');
    expect(appraiseBlock(far.cx, far.cz).price).toBe(3);
    expect(metresBetween(cell, { cx: cell.cx + 4, cz: cell.cz })).toBeGreaterThan(9.9);
    expect(metresBetween(cell, { cx: cell.cx + 4, cz: cell.cz })).toBeLessThan(13);
    expect(metresBetween(cell, home)).toBe(Infinity);
    expect(landWorldOfBlock(saleSignEdge([cell]).cx)).toBe('moon');
  });

  it('starts a road from your own land, not from a building on the Earth', async () => {
    const { id, deps } = await buyer();
    const cell = cellAt(unit([0.3, 0.5, -0.8]), 'nivara');
    expect(roadConnects(cell.cx, cell.cz, id, [], [{ n: tangentDirection((cell.cx + 0.5) * PLOT_CELL, (cell.cz + 0.5) * PLOT_CELL), reachM: 25 }])).toBe(false);
    for (const dx of [0, 1, 9]) await claimBlockWithMarker({ cx: cell.cx + dx, cz: cell.cz, ownerId: id }, deps);
    const lay = (dx: number) => layRoadBlock({ cx: cell.cx + dx, cz: cell.cz, ownerId: id }, deps);
    expect(await lay(1)).toMatchObject({ ok: true });
    expect(await lay(9)).toMatchObject({ ok: false, reason: expect.stringMatching(/Start a road/) });
    expect(await breakRoadBlock({ cx: cell.cx + 1, cz: cell.cz, actorId: id }, deps)).toMatchObject({ ok: true });
    expect(await lay(1)).toMatchObject({ ok: true });
  });
});

describe('the space map', () => {
  it('shows your land on the side of the Moon towards you, and hides it behind the Moon', async () => {
    const { id, deps } = await buyer();
    const n = unit([0.3, 0.5, -0.8]);
    await claimBlockWithMarker({ ...cellAt(n, 'moon'), ownerId: id }, deps);
    const { frame, radius } = WORLDS.moon;
    /** From `k` m out over the land, looking down on it. */
    const from = (k: number): ShipPose => {
      const { x: heading } = frame();
      const origin = fromFrame(frame(), [n[0] * k, n[1] * k, n[2] * k]);
      const up = unit(origin.map((v, i) => v - frame().origin[i]) as Vec3);
      return { up, heading, starboard: starboardOf(up, heading), deckRadius: 0, origin };
    };
    expect(chartFrom(from(radius + 960), id).land).toHaveLength(1);
    expect(chartFrom(from(-radius - 960), id).land).toHaveLength(0);
    expect(chartFrom(from(radius + 960), 'someone').land).toHaveLength(0);
  });
});

describe.each(AWAY)('the ground map of %s', (world) => {
  const here = unit([0.3, 0.5, -0.8]);

  it('draws block lines on the very edges land is claimed by', () => {
    const { cx, cz } = cellAt(here, world);
    const lines = blockLines(world, here, 30);
    for (const line of lines) {
      for (const n of line) {
        const { tx, tz } = normalToTangent(n, world);
        const off = (m: number) => Math.abs(m / PLOT_CELL - Math.round(m / PLOT_CELL));
        expect(Math.min(off(tx), off(tz))).toBeLessThan(1e-3);
      }
    }
    // All four sides of the block underfoot.
    for (const [x, z] of [[0, 0.5], [1, 0.5], [0.5, 0], [0.5, 1]]) {
      const side = { tx: (cx + x) * PLOT_CELL, tz: (cz + z) * PLOT_CELL };
      const k = x === 0.5 ? 'tz' : 'tx';
      expect(lines.some((l) => l.every((n) => Math.abs(normalToTangent(n, world)[k] - side[k]) < 1e-3))).toBe(true);
    }
  });

  it('draws the lines on both sides of a join of the grid', () => {
    // Midway between two faces that touch.
    const [a, b] = landFaces().slice(landFaceAt([0, 1, 0], world)).slice(0, 2).map((f) => f.normal);
    const n = unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
    const near = blockLines(world, n, 60).flat().filter((p) => groundMetres(p, n, world) < 40);
    const count = (face: Vec3, other: Vec3) =>
      near.filter((p) => p[0] * face[0] + p[1] * face[1] + p[2] * face[2] > p[0] * other[0] + p[1] * other[1] + p[2] * other[2]).length;
    expect(count(a, b)).toBeGreaterThan(200);
    expect(count(b, a)).toBeGreaterThan(200);
  });

  it('shows what you hold, what others hold, and what is open', async () => {
    const { id, deps } = await buyer();
    const at = groundToScene(here, world, 1);
    const view = new GroundMapView(id, 280, 1);
    expect(view.note(world, at)).toEqual({ world, block: 'free', raven: null });
    await claimBlockWithMarker({ ...cellAt(here, world), ownerId: id }, deps);
    expect(view.note(world, at).block).toBe('own');
    expect(new GroundMapView('someone', 280, 1).note(world, at).block).toBe('foreign');
    expect(plotsOn(world, id).map((p) => p.look)).toEqual(['mine']);
    const [plot] = plotsOn(world, 'someone');
    expect(plot.look).toBe('others');
    for (const c of plot.corners) expect(groundMetres(c, here, world)).toBeLessThan(5);
    // Each world shows only its own.
    for (const other of AWAY) if (other !== world) expect(plotsOn(other, id)).toEqual([]);
  });

  it('paints hills lighter than hollows', () => {
    const frame = getNorthFrame(here);
    const [cells, range] = [48, 400];
    const rgba = paintRelief(world, frame, range, cells);
    expect(rgba).toHaveLength(cells * cells * 4);
    const seen = Array.from({ length: cells * cells }, (_, i) => {
      const [e, n] = canvasToMap((i % cells) + 0.5, Math.floor(i / cells) + 0.5, cells, range);
      return { hot: rgba[i * 4] === 255 && rgba[i * 4 + 1] === 96, h: groundOver(unprojectFromMap(frame, e, n, worldRadius(world)), world), light: rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2] };
    }).filter((p) => !p.hot).sort((a, b) => a.h - b.h);
    const mean = (list: typeof seen) => list.reduce((sum, p) => sum + p.light, 0) / list.length;
    const tenth = Math.floor(seen.length / 10);
    expect(mean(seen.slice(-tenth))).toBeGreaterThan(mean(seen.slice(0, tenth)) * 1.1);
  });
});

it('marks the lava on the ground map of Cindra where it burns, and nowhere else', () => {
  const lava = spots(20_000).find(isCindraLava)!;
  const frame = getNorthFrame(lava);
  const [cells, range] = [40, 20]; // a point a metre
  const rgba = paintRelief('cindra', frame, range, cells);
  let hot = 0;
  for (let i = 0; i < cells * cells; i++) {
    const [e, n] = canvasToMap((i % cells) + 0.5, Math.floor(i / cells) + 0.5, cells, range);
    const drawn = rgba[i * 4] === 255 && rgba[i * 4 + 1] === 96;
    expect(drawn).toBe(isCindraLava(unprojectFromMap(frame, e, n, worldRadius('cindra'))));
    if (drawn) hot++;
  }
  expect(hot).toBeGreaterThan(0);
  expect(hot).toBeLessThan(cells * cells);
});
