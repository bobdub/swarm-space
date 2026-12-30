import { describe, expect, it } from 'vitest';
import { confineToLounge, loungeCameraReach, LOUNGE, LOUNGE_FLOOR, loungeDeck, loungeHeight, STAIRS, stairHeight } from '@/lib/pub/pubLounge';
import { ARCADE, ARCADE_CABINETS, ARCADE_DESK, ARCADE_TAG, arcadeSlot, arcadeTableId, DOORWAY, houseInSlot } from '@/lib/pub/pubArcade';
import { isSnackTable, SNACK_STANDS, SNACK_TAG, snackTableId, STAND } from '@/lib/pub/snackStands';
import { findBarInteractionByTag } from '@/lib/world/barInteractions';
import { DECK_STEP_UP } from '@/lib/brain/sea/deckSupport';
import { barTableForStool, isBarStoolTable, isLoungeSeat, loungeSeatTableId } from '@/lib/pub/barStools';
import { EARTH_RADIUS, getEarthLocalSiteFrame } from '@/lib/brain/earth';
import { BAR_FORWARD_M, BAR_RIGHT_M } from '@/lib/brain/barSite';

const R = 0.35;
const MID = (STAIRS.south + STAIRS.north) / 2;

/** Walk in small strides the way the physics does: move, hold to a surface, be pushed out. */
function walk(from: { r: number; f: number; feet: number }, dr: number, df: number, strides: number) {
  let { r, f, feet } = from;
  for (let i = 0; i < strides; i++) {
    r += dr; f += df;
    const fixed = confineToLounge(r, f, feet, R);
    if (fixed) ({ r, f } = fixed);
    const h = loungeHeight(r, f);
    feet = h !== null && feet >= h - DECK_STEP_UP ? h : 0;
  }
  return { r, f, feet };
}

describe('the lounge upstairs', () => {
  it('is reached by walking straight up the stairs, and left the same way', () => {
    const up = walk({ r: 1.6, f: MID, feet: 0 }, 0.05, 0, 185);
    expect(up.feet).toBeCloseTo(LOUNGE_FLOOR);
    expect(up.r).toBeGreaterThan(STAIRS.east);
    const inside = walk(up, 0, 0.05, 160);
    expect(inside).toMatchObject({ feet: LOUNGE_FLOOR });
    expect(inside.f).toBeGreaterThan(-1.5);
    const down = walk(up, -0.05, 0, 200);
    expect(down.feet).toBe(0);
    expect(down.r).toBeLessThan(STAIRS.west);
  });

  it('has steps shallow enough to climb', () => {
    expect(stairHeight(STAIRS.west)!).toBeLessThan(DECK_STEP_UP);
    expect(stairHeight(STAIRS.east - 0.01)).toBeCloseTo(LOUNGE_FLOOR);
    expect(stairHeight(STAIRS.east)).toBeNull();
  });

  it('keeps people on the stairs, and people below out from under them', () => {
    const side = walk({ r: 6, f: MID, feet: stairHeight(6)! }, 0, 0.05, 100);
    expect(side.f).toBeCloseTo(STAIRS.north - R);
    const below = walk({ r: 6, f: -4, feet: 0 }, 0, -0.05, 200);
    expect(below).toMatchObject({ feet: 0 });
    expect(below.f).toBeCloseTo(STAIRS.north + R);
  });

  it('holds people in the lounge at its walls and at the stairwell rails', () => {
    const start = { r: 6, f: 0, feet: LOUNGE_FLOOR };
    expect(walk(start, 0.05, 0, 400).r).toBeCloseTo(LOUNGE.east - R);
    expect(walk(start, -0.05, 0, 400).r).toBeCloseTo(LOUNGE.west + R);
    expect(walk(start, 0, 0.05, 400).f).toBeCloseTo(LOUNGE.north - R);
    expect(walk(start, 0, -0.05, 400)).toMatchObject({ feet: LOUNGE_FLOOR, f: STAIRS.north + R });
    expect(walk({ r: 1, f: MID, feet: LOUNGE_FLOOR }, 0.05, 0, 100)).toMatchObject({ feet: LOUNGE_FLOOR, r: STAIRS.west - R });
  });

  it('leaves everyone on the ground floor alone', () => {
    for (const [r, f] of [[0, 0], [-8, 3], [6, 5], [11, 9], [0, -9.9]]) {
      expect(confineToLounge(r, f, 0, R)).toBeNull();
      expect(loungeHeight(r, f) ?? LOUNGE_FLOOR).toBe(LOUNGE_FLOOR);
    }
  });

  it('keeps the front wall solid from both sides', () => {
    expect(walk({ r: 11, f: -12, feet: 0 }, 0, 0.05, 200).f).toBeLessThan(-10.25);
    expect(walk({ r: 2, f: -5, feet: 0 }, 0, -0.05, 200).f).toBeGreaterThan(-9.75);
  });

  it('keeps the camera inside the lounge walls, and leaves it alone downstairs', () => {
    const you = { r: 1.6, f: 1 };
    const behind = { r: -2.9, f: 1 };
    const k = loungeCameraReach(you, behind, LOUNGE_FLOOR);
    expect(you.r + (behind.r - you.r) * k).toBeCloseTo(LOUNGE.west + 0.3);
    expect(loungeCameraReach(you, { r: 5, f: 1 }, LOUNGE_FLOOR)).toBe(1);
    expect(loungeCameraReach({ r: LOUNGE.west + 0.1, f: 1 }, behind, LOUNGE_FLOOR)).toBe(0);
    expect(loungeCameraReach(you, behind, 0)).toBe(1);
  });

  it('leads through the doorway into the arcade, and only through the doorway', () => {
    const middle = (DOORWAY.south + DOORWAY.north) / 2;
    const through = walk({ r: 1, f: middle, feet: LOUNGE_FLOOR }, -0.05, 0, 100);
    expect(through).toMatchObject({ feet: LOUNGE_FLOOR });
    expect(through.r).toBeLessThan(-3);
    expect(walk(through, 0.05, 0, 100).r).toBeGreaterThan(1);
    expect(walk({ r: -2, f: 5, feet: LOUNGE_FLOOR }, 0.05, 0, 100).r).toBeCloseTo(ARCADE.east - R);
  });

  it('lets you reach the front of every cabinet and the desk, and never walk through one', () => {
    const middle = { r: -6, f: 0, feet: LOUNGE_FLOOR };
    for (const [slot, spot] of [...ARCADE_CABINETS, ARCADE_DESK].entries()) {
      const out = houseInSlot(slot)?.machine === 'pinball' ? 1.2 : 1;
      expect(out).toBeLessThan(findBarInteractionByTag(ARCADE_TAG)!.radiusM);
      const front = { r: spot.r - Math.sin(spot.yaw) * out, f: spot.f + Math.cos(spot.yaw) * out };
      expect(confineToLounge(front.r, front.f, LOUNGE_FLOOR, R)).toBeNull();
      expect(confineToLounge(spot.r, spot.f, LOUNGE_FLOOR, R)).not.toBeNull();
      const steps = Math.ceil(Math.hypot(front.r - middle.r, front.f - middle.f) / 0.05);
      const there = walk(middle, (front.r - middle.r) / steps, (front.f - middle.f) / steps, steps);
      expect(Math.hypot(there.r - front.r, there.f - front.f)).toBeLessThan(0.01);
    }
  });

  it('has a snack stand in both rooms that you can walk up to but not through', () => {
    const reach = STAND.depth / 2 + R + 0.05;
    expect(reach).toBeLessThan(findBarInteractionByTag(SNACK_TAG)!.radiusM);
    for (const { room, spot } of SNACK_STANDS) {
      const start = { r: room === 'arcade' ? -6 : spot.r, f: room === 'arcade' ? spot.f : 5, feet: LOUNGE_FLOOR };
      const front = { r: spot.r - Math.sin(spot.yaw) * reach, f: spot.f + Math.cos(spot.yaw) * reach };
      const there = walk(start, (front.r - start.r) / 100, (front.f - start.f) / 100, 100);
      expect(Math.hypot(there.r - front.r, there.f - front.f)).toBeLessThan(0.01);
      expect(confineToLounge(spot.r, spot.f, LOUNGE_FLOOR, R)).not.toBeNull();
      expect(isSnackTable(snackTableId(room))).toBe(true);
    }
    expect(isSnackTable('pub:bar:bar-01')).toBe(false);
  });

  it('lets the camera look back through the doorway', () => {
    const middle = (DOORWAY.south + DOORWAY.north) / 2;
    expect(loungeCameraReach({ r: -1, f: middle }, { r: 2, f: middle }, LOUNGE_FLOOR)).toBe(1);
    expect(loungeCameraReach({ r: -1, f: 5 }, { r: 2, f: 5 }, LOUNGE_FLOOR)).toBeLessThan(0.5);
  });

  it('knows a cabinet from the desk and from everything else', () => {
    expect([arcadeSlot(arcadeTableId(3)), arcadeSlot(arcadeTableId(null)), arcadeSlot('pub:bar:x'), arcadeSlot(null)]).toEqual([3, null, undefined, undefined]);
  });

  it('sits where the pub is on the planet', () => {
    const deck = loungeDeck('t', 'swarm-shared-village', BAR_RIGHT_M, BAR_FORWARD_M);
    const { normal, right, forward } = getEarthLocalSiteFrame('swarm-shared-village');
    const at = (r: number, f: number) => {
      const v = [0, 1, 2].map((i) => normal[i] * EARTH_RADIUS + right[i] * (BAR_RIGHT_M + r) + forward[i] * (BAR_FORWARD_M + f));
      const l = Math.hypot(...v);
      return v.map((x) => x / l) as [number, number, number];
    };
    const floor = deck.elevationAt(at(6, 3))!;
    expect(deck.elevationAt(at(-6, 3))).toBeCloseTo(floor);
    expect(deck.elevationAt(at(-13, 3))).toBeNull();
    expect(floor - deck.elevationAt(at(STAIRS.west + 0.1, MID))!).toBeCloseTo(LOUNGE_FLOOR - stairHeight(STAIRS.west)!);
    // Back to the wall, the camera wants to be far outside it.
    for (const [r, f, br, bf] of [[ARCADE.west + 1.6, -5, ARCADE.west - 5, -5], [LOUNGE.east - 1, 3, LOUNGE.east + 6, 3]]) {
      expect(deck.cameraReach!(at(r, f), at(br, bf), floor)).toBeLessThan(0.3);
    }
    const pushed = deck.confine!(at(11.7, 3), floor, R)!;
    const want = at(LOUNGE.east - R, 3);
    expect(Math.hypot(pushed[0] - want[0], pushed[1] - want[1], pushed[2] - want[2]) * EARTH_RADIUS).toBeLessThan(0.001);
  });

  it('gives a sofa seat the screen remote, and a bar stool the drinks menu', () => {
    const sofa = loungeSeatTableId('bar-01', 3);
    expect(isBarStoolTable(sofa) && isLoungeSeat(sofa)).toBe(true);
    expect(barTableForStool(sofa)).toBe('pub:screen:bar-01');
    expect(isLoungeSeat('pub:stool:bar-01:3')).toBe(false);
    expect(barTableForStool('pub:stool:bar-01:3')).toBe('pub:bar:bar-01');
  });
});
