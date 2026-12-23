import { describe, expect, it } from 'vitest';
import { confineToLounge, loungeCameraReach, LOUNGE, LOUNGE_FLOOR, loungeDeck, loungeHeight, STAIRS, stairHeight } from '@/lib/pub/pubLounge';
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

  it('sits where the pub is on the planet', () => {
    const deck = loungeDeck('t', 'swarm-shared-village', BAR_RIGHT_M, BAR_FORWARD_M);
    const { normal, right, forward } = getEarthLocalSiteFrame('swarm-shared-village');
    const at = (r: number, f: number) => {
      const v = [0, 1, 2].map((i) => normal[i] * EARTH_RADIUS + right[i] * (BAR_RIGHT_M + r) + forward[i] * (BAR_FORWARD_M + f));
      const l = Math.hypot(...v);
      return v.map((x) => x / l) as [number, number, number];
    };
    const floor = deck.elevationAt(at(6, 3))!;
    expect(deck.elevationAt(at(-6, 3))).toBeNull();
    expect(floor - deck.elevationAt(at(STAIRS.west + 0.1, MID))!).toBeCloseTo(LOUNGE_FLOOR - stairHeight(STAIRS.west)!);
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
