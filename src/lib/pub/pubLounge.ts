/**
 * pubLounge — the pub's second floor and the stairs up to it: the viewing
 * lounge, and through a doorway the games arcade (`pubArcade.ts`). The shape
 * everything else reads. `PubLounge` and `PubArcade` draw it, and `loungeDeck`
 * makes it solid, using the same walkable-deck surface as the village jetty,
 * so the physics floor, avatars' feet and the camera agree.
 *
 * Metres in the bar's site frame: r = right (east), f = forward (north),
 * heights above the ground under the middle of the bar.
 */
import { EARTH_RADIUS, getEarthLocalSiteFrame } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { DECK_STEP_UP, type DeckSurface } from '@/lib/brain/sea/deckSupport';
import { BAR_HALF_D_M, BAR_HALF_W_M } from '@/lib/brain/barSite';
import { ARCADE, ARCADE_SOLIDS, DOORWAY, throughDoorway } from '@/lib/pub/pubArcade';
import { SNACK_SOLIDS } from '@/lib/pub/snackStands';
import { pushOutOfBoxes } from '@/lib/world/structureDeck';

type Vec3 = [number, number, number];

const UPSTAIRS_SOLIDS = [...ARCADE_SOLIDS, ...SNACK_SOLIDS];

const WALL_T = 0.5;
/** Top of the ground floor's roof slab, which is the lounge floor. */
export const LOUNGE_FLOOR = 4.3;
export const LOUNGE_WALL_H = 3.6;
/** Inside faces: the lounge covers the east half of the bar. */
export const LOUNGE = {
  west: 0.25,
  east: BAR_HALF_W_M - WALL_T / 2,
  south: -BAR_HALF_D_M + WALL_T / 2,
  north: BAR_HALF_D_M - WALL_T / 2,
} as const;

/** One straight flight along the front wall, right of the door, rising east. */
export const STAIRS = {
  west: 2.6,
  east: 10.2,
  south: LOUNGE.south,
  north: LOUNGE.south + 1.7,
  steps: 22,
} as const;
const TREAD = (STAIRS.east - STAIRS.west) / STAIRS.steps;
const RISE = LOUNGE_FLOOR / STAIRS.steps;
/** The first steps are open at the side; past this they are railed. */
const RAIL_FROM = STAIRS.west + 2 * TREAD;

/** The front wall right of the door, which the stairs run against. */
const FRONT_WALL = { west: 1.4, east: BAR_HALF_W_M + WALL_T / 2, south: -BAR_HALF_D_M - WALL_T / 2, north: LOUNGE.south };

/** Where the screen hangs: the lounge's east wall, on your right. */
export const SCREEN_F = 1.2;

/** Two rows of two sofas facing the screen; each sofa seats two. */
export const SOFA_W = 2.6;
export const SEAT_H = 0.5;
export const SOFAS = [6.4, 3.2].flatMap((r) => [-1.6, 1.6].map((df) => ({ r, f: SCREEN_F + df })));
export const LOUNGE_SEATS = SOFAS.flatMap((s) => [-0.6, 0.6].map((df) => ({ r: s.r, f: s.f + df })));

/** Height of the stair tread at `r`, or null off either end of the flight. */
export function stairHeight(r: number): number | null {
  if (r < STAIRS.west || r >= STAIRS.east) return null;
  return Math.min(STAIRS.steps, Math.floor((r - STAIRS.west) / TREAD + 1e-9) + 1) * RISE;
}

/** Each step's west edge and top, for drawing. */
export function stairSteps(): Array<{ r: number; top: number; tread: number }> {
  return Array.from({ length: STAIRS.steps }, (_, i) => ({ r: STAIRS.west + i * TREAD, top: (i + 1) * RISE, tread: TREAD }));
}

/** Walkable height at a point (the highest one), or null outside the rooms upstairs. */
export function loungeHeight(r: number, f: number): number | null {
  if (r < ARCADE.west - WALL_T || r > LOUNGE.east + WALL_T || f < LOUNGE.south - WALL_T || f > LOUNGE.north + WALL_T) return null;
  if (f < STAIRS.north) {
    const step = stairHeight(r);
    if (step !== null) return step;
  }
  return LOUNGE_FLOOR;
}

/**
 * Keep a walker of the given body radius out of the walls, stair side, rails
 * arcade cabinets and snack stands. `feet` is their height above the bar's ground. Null when clear.
 */
export function confineToLounge(r0: number, f0: number, feet: number, radius: number): { r: number; f: number } | null {
  let r = r0;
  let f = f0;
  const upstairs = feet > LOUNGE_FLOOR - DECK_STEP_UP;

  // The front wall, from either side.
  if (feet < LOUNGE_FLOOR + LOUNGE_WALL_H && r > FRONT_WALL.west && r < FRONT_WALL.east
    && f > FRONT_WALL.south - radius && f < FRONT_WALL.north + radius) {
    f = f > (FRONT_WALL.south + FRONT_WALL.north) / 2 ? FRONT_WALL.north + radius : FRONT_WALL.south - radius;
  }

  // Beside, on or under the stairs.
  if (f > LOUNGE.south && r > RAIL_FROM && r < STAIRS.east) {
    const onStairs = f < STAIRS.north && feet >= stairHeight(r)! - DECK_STEP_UP;
    if (onStairs) f = Math.min(f, STAIRS.north - radius);
    else if (f < STAIRS.north + radius) f = STAIRS.north + radius;
  }

  if (upstairs && r > ARCADE.west - WALL_T && r < LOUNGE.east + WALL_T && f > LOUNGE.south - WALL_T && f < LOUNGE.north + WALL_T) {
    const inDoorway = r > ARCADE.east - radius && r < LOUNGE.west + radius && f > DOORWAY.south && f < DOORWAY.north;
    if (inDoorway) f = Math.min(DOORWAY.north - radius, Math.max(DOORWAY.south + radius, f));
    else {
      const room = r < 0 ? ARCADE : LOUNGE;
      r = Math.min(room.east - radius, Math.max(room.west + radius, r));
      f = Math.min(room.north - radius, Math.max(room.south + radius, f));
      const clear = pushOutOfBoxes(UPSTAIRS_SOLIDS, r, f, feet - LOUNGE_FLOOR, radius);
      if (clear) ({ r, f } = clear);
    }
    // The rail across the open end of the stairwell.
    if (f < STAIRS.north && r > STAIRS.west - radius && r < STAIRS.west + 1) r = STAIRS.west - radius;
  }
  return r === r0 && f === f0 ? null : { r, f };
}

/** Room kept between the camera and a lounge wall. */
const EYE_GAP = 0.3;

/**
 * How far (0..1) the camera may pull back from a walker at `a` towards `b`
 * before it would leave the room they are in through a wall. Always 1 downstairs.
 */
export function loungeCameraReach(a: { r: number; f: number }, b: { r: number; f: number }, feet: number): number {
  if (feet <= LOUNGE_FLOOR - DECK_STEP_UP) return 1;
  if (a.r < ARCADE.west || a.r > LOUNGE.east || a.f < LOUNGE.south || a.f > LOUNGE.north) return 1;
  const room = a.r < 0 ? ARCADE : LOUNGE;
  // Through the doorway the two rooms are one.
  const { west, east } = throughDoorway(a, b) ? { west: ARCADE.west, east: LOUNGE.east } : room;
  const along = (from: number, to: number, min: number, max: number) => {
    const edge = to < min ? min : to > max ? max : null;
    return edge === null ? 1 : Math.min(1, Math.max(0, (edge - from) / (to - from)));
  };
  return Math.min(
    along(a.r, b.r, west + EYE_GAP, east - EYE_GAP),
    along(a.f, b.f, LOUNGE.south + EYE_GAP, LOUNGE.north - EYE_GAP),
  );
}

/** The lounge floor and stairs as walkable ground for the physics. */
export function loungeDeck(id: string, anchorPeerId: string, barRight: number, barForward: number): DeckSurface {
  const { normal, right, forward } = getEarthLocalSiteFrame(anchorPeerId);
  const toNormal = (r: number, f: number): Vec3 => {
    const v = [0, 1, 2].map((i) => normal[i] * EARTH_RADIUS + right[i] * (barRight + r) + forward[i] * (barForward + f));
    const len = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / len, v[1] / len, v[2] / len];
  };
  /** Site position of an Earth-local normal, or null when it is more than `margin` outside the bar. */
  const toSite = (n: Vec3, margin = 2): { r: number; f: number } | null => {
    const up = n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2];
    if (up < 0.99) return null;
    const k = EARTH_RADIUS / up;
    const r = (n[0] * right[0] + n[1] * right[1] + n[2] * right[2]) * k - barRight;
    const f = (n[0] * forward[0] + n[1] * forward[1] + n[2] * forward[2]) * k - barForward;
    return Math.abs(r) > BAR_HALF_W_M + margin || Math.abs(f) > BAR_HALF_D_M + margin ? null : { r, f };
  };
  // The same ground the roof block stands on, so floor and drawing agree.
  const base = groundElevationAt(toNormal(0, 0));
  return {
    id,
    elevationAt(n) {
      const at = toSite(n);
      const h = at && loungeHeight(at.r, at.f);
      return h === null ? null : base + h;
    },
    confine(n, feet, radius) {
      const at = toSite(n);
      const fixed = at && confineToLounge(at.r, at.f, feet - base, radius);
      return fixed ? toNormal(fixed.r, fixed.f) : null;
    },
    cameraReach(from, to, feet) {
      const a = toSite(from);
      // Someone by a wall has the camera well outside it until this pulls it in.
      const b = a && toSite(to, 30);
      return a && b ? loungeCameraReach(a, b, feet - base) : 1;
    },
  };
}
