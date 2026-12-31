import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMBER_ISLE_CENTRE } from '../emberIsle/emberIsleSite';
import { emberCrops } from '../emberIsle/emberCrops';
import { emberHouseSites } from '../emberIsle/emberHouses';
import { bridgeAxis, bridgeRiseAt, EMBER_BRIDGES, EMBER_FENCES, EMBER_PLACES, EMBER_PROPS, EMBER_SCARECROW, EMBER_TRACES, emberIsleNormal, emberMetres, fenceLine, onEmberTrace, planMetres, planNormal, traceLine } from '../emberIsle/emberIslePlan';
import { EMBER_SIGNS, emberWalk, signArms } from '../emberIsle/emberSigns';
import { emberSolidDeck, emberSolids } from '../emberIsle/emberSolids';
import { EMBER_HOUSES } from '../emberIsle/emberHouses';
import { EMBER_FOLK, placeSpot } from '../emberIsle/emberFolk';
import { DRAGON_GENESIS_S } from '../dragons';
import { groundElevationAt } from '../groundHeight';
import { isGroundCleared, registerClearedGround } from '../nature/clearedGround';
import { wildPatch, wildPatchesNear, wildPieceNormal } from '../nature/wildLand';
import { normalToSite } from '@/lib/world/structureFrame';

const trace = (id: string) => EMBER_TRACES.find((t) => t.id === id)!;
/** Walk straight from one spot to another (m right, m north), pushed aside by whatever is solid. */
function walk(from: [number, number], to: [number, number]): [number, number] {
  const deck = emberSolidDeck();
  let [x, z] = from;
  for (let i = 0; i < 2000; i++) {
    const l = Math.hypot(to[0] - x, to[1] - z);
    if (l < 0.05) break;
    const n = emberIsleNormal(x + ((to[0] - x) / l) * Math.min(0.1, l), z + ((to[1] - z) / l) * Math.min(0.1, l));
    const m = emberMetres(deck.confine!(n, groundElevationAt(n), 0.3) ?? n)!;
    if (Math.hypot(m[0] - x, m[1] - z) < 1e-4) break;
    [x, z] = m;
  }
  return [x, z];
}

describe("the finished village of Ember's Brew", () => {
  it('has the thing itself at every place, and a signpost only where it has not', () => {
    const things = [...EMBER_PROPS.map((p) => p.at), ...emberHouseSites().map((s) => {
      const p = trace(s.house.id).points;
      return [(p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2] as const;
    }), ...EMBER_BRIDGES.map((b) => b.at), [480, 386] as const];
    const crops = [...Object.values(emberCrops()).flat(), ...traceLine(trace('lake')).map(([x, z]) => ({ x, z }))];
    for (const p of EMBER_PLACES.filter((q) => !q.signed)) {
      const [x, z] = planMetres(p.at);
      const near = Math.min(...things.map((t) => Math.hypot(planMetres(t)[0] - x, planMetres(t)[1] - z)), ...crops.map((c) => Math.hypot(c.x - x, c.z - z)));
      expect(near, p.id).toBeLessThan(12);
    }
    expect(EMBER_PLACES.filter((p) => p.signed).map((p) => p.id)).toEqual([]);
  });

  it('has no more blueberry bushes than it was given: twelve in the patch and the last two by the tobacco', () => {
    expect(EMBER_PROPS.filter((p) => p.kind === 'blueberry').length).toBe(2);
    // The owner found the patch sparse with twelve bushes (1 January 2027).
    expect(emberCrops().blueberry.length).toBeGreaterThan(80);
  });

  it('names who lies in every grave', () => {
    for (const p of EMBER_PROPS) expect(!!p.name, p.id).toBe(p.kind === 'grave' || p.kind === 'mailbox');
    // A mailbox by every front door but the shed's and the barn's.
    expect(EMBER_PROPS.filter((p) => p.kind === 'mailbox').map((p) => p.name)).toHaveLength(EMBER_HOUSES.length - 2);
  });

  it('has a signpost at each crossing that tells the way and how far it is', () => {
    expect(Object.keys(EMBER_SIGNS)).toEqual(EMBER_PROPS.filter((p) => p.kind === 'signpost').map((p) => p.id));
    // Down the main road and up the throne road.
    const walk = emberWalk([430, 641], [955, 640]).metres;
    expect(walk).toBeGreaterThan(180);
    expect(walk).toBeLessThan(560);
    for (const id of Object.keys(EMBER_SIGNS)) for (const arm of signArms(id)) {
      // The books' own miles, or nothing: never the island's metres.
      if (arm.far !== undefined) expect(arm.far, `${id} ${arm.name}`).toMatch(/^(just over )?\d+½? miles$/);
      expect(Math.hypot(...arm.dir)).toBeCloseTo(1);
    }
    const [toBar] = signArms('signpost-farm').filter((a) => a.name === 'Potions of Ale');
    expect(toBar.dir[0]).toBeGreaterThan(0.9);
    // The two halves of the main road add up as they do in the book.
    const far = (id: string, name: string) => signArms(id).find((a) => a.name === name)?.far;
    expect([far('signpost-farm', "Sue's Hut"), far('signpost-sue', 'Potions of Ale'), toBar.far]).toEqual(['2 miles', '3 miles', '5 miles']);
    expect(far('signpost-bar', "Ember's Throne")).toBe('60 miles');
    expect(far('signpost-forest', "Cane's Cottage")).toBeUndefined();
  });

  it('has everything where the books have it', () => {
    const at = (id: string) => EMBER_PROPS.find((p) => p.id === id)!.at;
    const box = (id: string) => { const p = trace(id).points; return { x0: p[0][0], y0: p[0][1], x1: p[2][0], y1: p[2][1] }; };
    // From the scarecrow through the pumpkins to the stump, then past the toad's bridge to the lake (plan: x right, y down).
    const patch = box('pumpkin-field'), bridge = EMBER_BRIDGES.find((b) => b.id === 'toad-bridge')!.at;
    const [sx, sy] = EMBER_SCARECROW.at;
    expect(sx > patch.x0 && sx < patch.x1 && sy > patch.y0 && sy < patch.y1).toBe(true);
    expect([patch.x1, at('hatch-stump')[0], bridge[0], at('plug')[0]]).toEqual([patch.x1, at('hatch-stump')[0], bridge[0], at('plug')[0]].sort((a, b) => a - b));
    // The bartender lies behind the bar, whose front looks up the plan.
    expect(at('bartender')[1]).toBeGreaterThan(box('bar-floor').y1);
    // The tablet is on the left as you come out of the gate, down the plan.
    expect(at('tablet')[0]).toBeGreaterThan(at('gateway')[0]);
    // Going down from the throne the pumpkins are on the right of the road.
    expect(box('road-pumpkins').x1).toBeLessThan(950);
    // Jack lies next to the shed, and Sue next to Jack.
    expect(Math.hypot(at('jack')[0] - 745, at('jack')[1] - 590)).toBeLessThan(35);
  });

  it('grows its crops inside their fields and off the way to the cabin', () => {
    const crops = emberCrops();
    for (const [kind, ...ids] of [['corn', 'corn-field'], ['wheat', 'corn-field'], ['pumpkin', 'pumpkin-field', 'road-pumpkins'], ['tobacco', 'tobacco-field'], ['blueberry', 'blueberry-field']] as const) {
      const fields = ids.map((id) => trace(id).points.map(planMetres));
      expect(crops[kind].length, kind).toBeGreaterThan(60);
      // The last two bushes stand by the tobacco, not in the patch.
      for (const c of crops[kind].slice(kind === 'blueberry' ? 2 : 0)) {
        expect(fields.some((p) => c.x > p[0][0] && c.x < p[2][0] && c.z < p[0][1] && c.z > p[2][1]), kind).toBe(true);
        expect(groundElevationAt(emberIsleNormal(c.x, c.z))).toBeGreaterThan(1);
      }
    }
    const way = traceLine(trace('cabin-path'), 1);
    for (const c of [...crops.corn, ...crops.wheat]) expect(Math.min(...way.map(([x, z]) => Math.hypot(c.x - x, c.z - z)))).toBeGreaterThan(1.2);
  });

  it('leaves every road, path and bridge open past the fences and all that is solid', () => {
    for (const t of EMBER_TRACES) {
      if (t.kind !== 'road' && t.kind !== 'path' && t.kind !== 'gold') continue;
      const line = traceLine(t, 1);
      for (const [x, z] of line) for (const s of emberSolids()) {
        // The troll is under the road, not on it.
        if (EMBER_BRIDGES.some((b) => (bridgeRiseAt(b, emberIsleNormal(x, z)) ?? 0) > s.h)) continue;
        const [dx, dz] = [s.bx - s.ax, s.bz - s.az], l2 = dx * dx + dz * dz;
        const u = l2 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2)) : 0;
        expect(Math.hypot(x - s.ax - dx * u, z - s.az - dz * u) - s.r, `${t.id} at ${Math.round(x)},${Math.round(z)}`).toBeGreaterThan(0.35);
      }
    }
    for (const b of EMBER_BRIDGES) {
      const [x, z] = planMetres(b.at), [ax, az] = bridgeAxis(b), l = b.halfM + 1.5;
      const end = walk([x - ax * l, z - az * l], [x + ax * l, z + az * l]);
      expect(Math.hypot(end[0] - x - ax * l, end[1] - z - az * l), b.id).toBeLessThan(0.1);
    }
  });

  it('stops you at a fence, a stump and the well, and lets you in at the farm gate', () => {
    const [x, z] = planMetres([470, 722]);
    expect(walk([x, z + 4], [x, z - 4])[1]).toBeGreaterThan(z + 0.3);
    for (const id of ['hatch-stump', 'well']) {
      const at = planMetres(EMBER_PROPS.find((p) => p.id === id)!.at);
      const end = walk([at[0] - 5, at[1]], at);
      expect(Math.hypot(end[0] - at[0], end[1] - at[1]), id).toBeGreaterThan(0.7);
    }
    const g = planMetres([411, 722]);
    const inn = walk([g[0], g[1] + 4], [g[0], g[1] - 5]);
    expect(Math.hypot(inn[0] - g[0], inn[1] - g[1] + 5)).toBeLessThan(0.1);
  });

  it('keeps everyone clear of the fences and stalls', () => {
    for (const f of EMBER_FOLK) {
      const n = placeSpot(f, DRAGON_GENESIS_S + 5000).normal;
      if (f.drawn) expect(emberSolidDeck().confine!(n, groundElevationAt(n), 0.1), f.npc.name).toBeNull();
    }
  });

  it('stands its fences on dry land', () => {
    for (const f of EMBER_FENCES) for (const [x, z] of fenceLine(f.points)) expect(groundElevationAt(emberIsleNormal(x, z)), f.id).toBeGreaterThan(1);
  });
});

describe('wild rocks and trees', () => {
  let off = () => {};
  beforeAll(() => { off = registerClearedGround(onEmberTrace); });
  afterAll(() => off());

  it("stay out of Farmer Bill's and every other house, and out of the crops", () => {
    let inside = 0;
    const field = (n: readonly number[]) => {
      const m = emberMetres([n[0], n[1], n[2]])!;
      return EMBER_TRACES.some((t) => {
        const p = t.points.map(planMetres);
        return t.kind === 'field' && m[0] > p[0][0] && m[0] < p[2][0] && m[1] < p[0][1] && m[1] > p[2][1];
      });
    };
    for (const i of wildPatchesNear(EMBER_ISLE_CENTRE, 420)) {
      const patch = wildPatch(i);
      if (!patch) continue;
      for (const piece of patch.pieces) {
        if (piece.kind !== 'stone' && piece.kind !== 'tree') continue;
        const n = wildPieceNormal(patch, piece);
        const girth = piece.kind === 'stone' ? 1.45 * Number(piece.meta?.size) : 0.6;
        const hit = emberHouseSites().some((s) => {
          const at = normalToSite(s.frame, n);
          return at && Math.abs(at.r) < s.house.halfW + girth && Math.abs(at.f) < s.house.halfD + girth;
        });
        if (!hit && !field(n)) continue;
        inside++;
        expect(isGroundCleared(n, piece.kind), piece.id).toBe(true);
      }
    }
    // One boulder's spot is the middle of Farmer Bill's front room.
    expect(inside).toBeGreaterThan(3);
  });
});
