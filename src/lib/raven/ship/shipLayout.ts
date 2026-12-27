/**
 * shipLayout — the shape of The Raven that you can walk on and bump into,
 * in the ship's own frame. `ShipMesh` draws it and `shipDeck.ts` makes it
 * solid, so what you see and what holds you up are the same numbers.
 *
 * Ship frame, metres: x to starboard, y up from the deck, z towards the
 * stern. The bow (the beak) is at negative z. The frame is rigid: the deck
 * is one flat plane, so the whole ship can be moved as a piece.
 */

/** Inside of the pressure hull, bow to stern. The beak and engines stand outside it. */
export const BOW_Z = -18;
export const STERN_Z = 14;
export const CEILING = 3.4;
export const WALL_T = 0.3;
/** Doorways reach nearly to the ceiling, so the camera follows you through. */
export const DOOR_H = 3.05;
export const DOOR_HALF = 0.9;
/** The ramp and the opening it comes up through. */
export const RAMP_HALF = 1.6;
export const RAMP_SLOPE = 0.3;
/** Above this height over the ramp's foot it has handrails. */
export const RAMP_RAIL_ABOVE = 1.2;

/** How far below the deck feet can be and still count as on it. */
const STEP = 0.45;
/** Just outside the hull at deck level: a fast sprint that jumped the wall. */
const CATCH_M = 1.5;
/** Pressing into a wall this close (m) beside a doorway slides you along to it, this far (m) a step. */
const DOOR_EASE_M = 0.7;
const DOOR_EASE_STEP_M = 0.04;
/** Room a walker needs under the ramp (m). */
const HEADROOM = 1.85;

/** Inner half-width of the hull at stations along its length. */
export const HULL_STATIONS: ReadonlyArray<{ z: number; half: number }> = [
  { z: STERN_Z, half: 4.5 },
  { z: 6, half: 4.5 },
  { z: -2, half: 4.5 },
  { z: -10, half: 4.5 },
  { z: -13, half: 4.2 },
  { z: BOW_Z, half: 2.6 },
];

export function hullHalfWidthAt(z: number): number {
  const s = HULL_STATIONS;
  if (z >= s[0].z) return s[0].half;
  for (let i = 1; i < s.length; i++) {
    if (z >= s[i].z) {
      const t = (z - s[i].z) / (s[i - 1].z - s[i].z);
      return s[i].half + t * (s[i - 1].half - s[i].half);
    }
  }
  return s[s.length - 1].half;
}

export type ShipRoomId = 'bridge' | 'galley' | 'bunks' | 'engine' | 'shower';

/** The rooms, bow to stern, one doorway after another on the centreline. */
export const SHIP_ROOMS: ReadonlyArray<{ id: ShipRoomId; name: string; from: number; to: number }> = [
  { id: 'bridge', name: 'BRIDGE', from: BOW_Z, to: -10 },
  { id: 'galley', name: 'GALLEY', from: -10, to: -2 },
  { id: 'bunks', name: 'BUNKS', from: -2, to: 6 },
  { id: 'engine', name: 'ENGINE ROOM', from: 6, to: STERN_Z },
];

/** The port half of the engine room, walled off as the shower compartment, with a doorway in its long wall. */
export const SHOWER = { x: -1.7, t: 0.16, door: { from: 8.4, to: 10 }, stall: 11.6, opening: -3.1 } as const;

export function roomAt(x: number, z: number): ShipRoomId | null {
  if (Math.abs(x) > hullHalfWidthAt(z)) return null;
  const room = SHIP_ROOMS.find((r) => z >= r.from && z < r.to)?.id ?? null;
  return room === 'engine' && x < SHOWER.x ? 'shower' : room;
}

/** Something solid standing on the deck: a rectangle from the deck up to `top`. */
export interface Solid {
  id: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  top: number;
  /** Half-width of the doorway beside this wall on the centreline, if it has one. */
  door?: number;
}

/** Past the hull, so nobody is pushed out of a fitting into the wall behind it. */
const OUT = 7;

export const BULKHEADS: readonly number[] = [-10, -2, 6];
export const BULKHEAD_T = 0.24;
/** The after face of the bulkhead between the galley and the bunks. */
const BULKHEAD_FACE_AFT = -2 + BULKHEAD_T / 2;
export const CORRIDOR_X = 1.1;
export const CORRIDOR_T = 0.16;
/** The gap in each corridor wall that lets you into the bunk rooms. */
export const BUNK_DOOR = { from: 1.1, to: 2.9 } as const;
/** `inner` is the edge you stand at. */
export const BUNK = { inner: 3.45, length: 1.9, top: 0.6 } as const;
/** Seven bunks, four to starboard and three to port, where Lord Edworthy has his desk. */
export const BUNKS: ReadonlyArray<{ id: BunkId; side: 1 | -1; z: number }> = [
  { id: 'bunk0', side: 1, z: -0.9 }, { id: 'bunk1', side: 1, z: 1.04 }, { id: 'bunk2', side: 1, z: 2.98 }, { id: 'bunk6', side: 1, z: 4.92 },
  { id: 'bunk3', side: -1, z: -0.65 }, { id: 'bunk4', side: -1, z: 2 }, { id: 'bunk5', side: -1, z: 4.65 },
];
export const COUNTER = { x0: 3.6, z0: -9, z1: -3.4, top: 0.95 } as const;
/** The gym, along the galley's port side: a treadmill facing the bow, a weight rack and a mat. */
export const TREADMILL = { x: -3.1, half: 0.5, z0: -7.4, z1: -5.2, rail: 0.18, top: 1.2 } as const;
export const WEIGHTS = { x1: -4, z0: -4.5, z1: -2.7, top: 0.95 } as const;
export const DESK = { x0: -3.3, x1: -1.5, z0: 5.2, z1: 6, top: 0.8 } as const;
export const CONSOLE = { half: 2.05, z0: -17.5, z1: -16.5, top: 1 } as const;
export const SIDE_CONSOLE = { inner: 3.1, z0: -14.2, z1: -11, top: 0.95 } as const;
export const PILOT_SEAT = { x: 0, z: -15.3 } as const;
/** Both reactors stand to starboard: the shower has the port half. */
export const REACTORS = [{ x: 3.3, z: 7.9 }, { x: 3.3, z: 10.9 }] as const;
/** The valves and gauges you work to keep the engines sweet. */
export const VALVES = { x0: 4.1, z0: 12.2, z1: 13.6, top: 1.9 } as const;
export const BASIN = { x1: -3.85, z0: 6.7, z1: 7.8, top: 0.9 } as const;
export const REACTOR_R = 0.8;
export const LOG_SCREEN = { x: 1.75, z: -12.4 } as const;
/** The tavern door, on the starboard wall of the bridge: ahead of you as you come in. `turn` faces it into the room. */
export const TAVERN_DOOR = (() => {
  const z = -15;
  const slope = (hullHalfWidthAt(-13) - hullHalfWidthAt(BOW_Z)) / (-13 - BOW_Z);
  return { x: hullHalfWidthAt(z), z, turn: Math.atan2(-1, slope), half: 0.65 } as const;
})();
/** Where you stand once you have come through it from the tavern. */
export const TAVERN_LANDING = { x: 2.55, y: 0, z: -14.6 } as const;
/** The DWMW screen, on the forward wall of the starboard bunk room, across from the star chart. */
export const EPISODE_SCREEN = { x: 2.3, y: 1.8, z: BULKHEAD_FACE_AFT, width: 2, height: 1.125 } as const;
export const CHEST = { x: -3.5, z: -10.55 } as const;

export type AboardCrewId = 'otto' | 'roger' | 'bob' | 'robert' | 'dan' | 'edworthy' | 'mike';

/** Where each of the crew stands. `turn` is about the vertical: 0 looks aft, towards the door you came in by. */
export const CREW_SPOTS: ReadonlyArray<{ id: AboardCrewId; name: string; x: number; y: number; z: number; turn: number }> = [
  { id: 'otto', name: 'Captain Otto', x: -1.7, y: 0, z: -13.4, turn: 0.45 },
  { id: 'roger', name: 'Roger', x: 1.7, y: 0, z: -15.6, turn: -0.4 },
  { id: 'bob', name: 'Bob the Green Cat', x: -1.15, y: CONSOLE.top, z: -16.95, turn: 0.2 },
  { id: 'robert', name: 'Robert the Wizard', x: 2.7, y: 0, z: -5.6, turn: -0.7 },
  { id: 'dan', name: 'Dan', x: -3.2, y: 0, z: -8.7, turn: 0.9 },
  { id: 'edworthy', name: 'Lord Edworthy', x: -2.5, y: 0, z: 4.3, turn: 2.5 },
  { id: 'mike', name: 'Mike', x: 2.05, y: 0, z: 9.4, turn: -0.9 },
];

const both = (id: string, x0: number, x1: number, z0: number, z1: number, top: number): Solid[] => [
  { id: `${id}-port`, x0: -x1, x1: -x0, z0, z1, top },
  { id: `${id}-starboard`, x0, x1, z0, z1, top },
];
const box = (id: string, x: number, z: number, half: number, top: number): Solid => ({
  id, x0: x - half, x1: x + half, z0: z - half, z1: z + half, top,
});

/** The shared stew pot, on the stove. */
export const STEW_POT_Z = -6.5;
/** The sink, with drinking water at its tap. */
export const SINK_Z = -8.5;
/** Things to do aboard: stand within `reach` (m) of the spot, facing it, and hold. */
export type StationId = 'pilot' | 'eat' | 'exercise' | 'shower' | 'engine' | 'home' | 'stew' | 'water' | 'morning' | 'calendar' | 'anchor';
/** The bridge clock, on the starboard side of the door to the galley, and the board of gauges on the other. */
export const BRIDGE_CLOCK = { x: 1.72, y: 2.05, z: BULKHEADS[0] - BULKHEAD_T / 2 - 0.05 } as const;
export const GAUGE_BOARD = { x: -1.72, y: 2.05, z: BRIDGE_CLOCK.z, width: 0.95, height: 0.72 } as const;
/** The crew's calendar, on the galley side of the wall the bridge clock hangs on. */
export const CREW_CALENDAR = { x: 2.35, y: 1.85, z: BULKHEADS[0] + BULKHEAD_T / 2 + 0.03, width: 2.1 } as const;
/** The button beside the back door that takes you home to the village. */
export const HOME_BUTTON = { x: RAMP_HALF + 0.55, y: 1.35 } as const;
/** The anchor's button, on the shower wall: across the back door from the way out, facing starboard. */
export const ANCHOR_BUTTON = { x: SHOWER.x + SHOWER.t / 2, y: 1.35, z: STERN_Z - 0.6 } as const;
export const STATIONS: ReadonlyArray<{ id: StationId; x: number; y: number; z: number; reach: number }> = [
  { id: 'pilot', x: 0, y: 1.75, z: -15.8, reach: 2.2 },
  { id: 'eat', x: COUNTER.x0, y: 1.6, z: -7.4, reach: 1.7 },
  { id: 'water', x: COUNTER.x0, y: 1.6, z: SINK_Z, reach: 1.6 },
  { id: 'stew', x: COUNTER.x0, y: 1.6, z: STEW_POT_Z, reach: 1.5 },
  { id: 'exercise', x: TREADMILL.x, y: 1.55, z: TREADMILL.z0, reach: 1.6 },
  { id: 'shower', x: -3.4, y: 1.9, z: 13.5, reach: 1.7 },
  { id: 'engine', x: VALVES.x0, y: 1.7, z: 12.9, reach: 1.6 },
  { id: 'morning', x: BRIDGE_CLOCK.x, y: 1.6, z: BRIDGE_CLOCK.z, reach: 1.8 },
  { id: 'calendar', x: CREW_CALENDAR.x, y: 1.4, z: CREW_CALENDAR.z, reach: 1.9 },
  { id: 'home', x: HOME_BUTTON.x, y: HOME_BUTTON.y + 0.45, z: STERN_Z - 0.05, reach: 1.5 },
  // A step out from the wall, so it counts as in the engine room.
  { id: 'anchor', x: ANCHOR_BUTTON.x + 0.05, y: ANCHOR_BUTTON.y + 0.45, z: ANCHOR_BUTTON.z, reach: 1.5 },
];
/** Panels on the engine room's side of the shower wall: life support forward, the engines aft. */
export const WALL_PANEL = { x0: SHOWER.x + SHOWER.t / 2, x1: -1.32, top: 1.9, life: { z0: 6.4, z1: 7.8 }, engines: { z0: 11.4, z1: 12.8 } } as const;
/** Posts for the players who are not flying her (`crew.ts`): stand by one and hold to take it. */
export type PostId = 'navigator' | 'engineer' | 'cook' | 'life' | 'lookout' | 'copilot';
export const POST_SPOTS: ReadonlyArray<{ id: PostId; x: number; y: number; z: number; reach: number }> = [
  { id: 'navigator', x: -SIDE_CONSOLE.inner, y: 1.5, z: -12, reach: 1.7 },
  { id: 'copilot', x: -SIDE_CONSOLE.inner, y: 1.5, z: -13.9, reach: 1.7 },
  { id: 'lookout', x: SIDE_CONSOLE.inner, y: 1.5, z: -13.9, reach: 1.7 },
  { id: 'cook', x: COUNTER.x0, y: 1.6, z: -4.2, reach: 1.6 },
  { id: 'engineer', x: WALL_PANEL.x1, y: 1.6, z: 12.1, reach: 1.6 },
  { id: 'life', x: WALL_PANEL.x1, y: 1.6, z: 7.1, reach: 1.6 },
];
/** The bunks, one sleeper to each: where you stand to lie down (`x`, `z`), and where your feet are while you sleep, your head aft on the pillow. */
export type BunkId = 'bunk0' | 'bunk1' | 'bunk2' | 'bunk3' | 'bunk4' | 'bunk5' | 'bunk6';
export const BUNK_SPOTS: ReadonlyArray<{ id: BunkId; x: number; y: number; z: number; reach: number; lie: { x: number; z: number }; up: { x: number; z: number } }> =
  BUNKS.map(({ id, side, z }) => ({
    id, x: side * BUNK.inner, y: 1.2, z, reach: 1.4,
    lie: { x: side * (BUNK.inner + hullHalfWidthAt(z)) / 2, z: z - 0.65 },
    up: { x: side * (BUNK.inner - 0.4), z },
  }));
/** Where the pilot's feet are held, between the seat and the console. */
export const HELM = { x: 0, z: -16.08 } as const;

export const SOLIDS: readonly Solid[] = [
  ...BULKHEADS.flatMap((z) => both(`bulkhead${z}`, DOOR_HALF, OUT, z - BULKHEAD_T / 2, z + BULKHEAD_T / 2, CEILING))
    .map((s) => ({ ...s, door: DOOR_HALF })),
  ...both('stern', RAMP_HALF, OUT, STERN_Z - 0.05, STERN_Z + WALL_T, CEILING).map((s) => ({ ...s, door: RAMP_HALF })),
  ...both('corridor-fore', CORRIDOR_X - CORRIDOR_T / 2, CORRIDOR_X + CORRIDOR_T / 2, -2, BUNK_DOOR.from, CEILING),
  ...both('corridor-aft', CORRIDOR_X - CORRIDOR_T / 2, CORRIDOR_X + CORRIDOR_T / 2, BUNK_DOOR.to, 6, CEILING),
  ...BUNKS.map(({ id, side, z }) => ({
    id, x0: side > 0 ? BUNK.inner : -OUT, x1: side > 0 ? OUT : -BUNK.inner, z0: z - BUNK.length / 2, z1: z + BUNK.length / 2, top: BUNK.top,
  })),
  { id: 'counter', x0: COUNTER.x0, x1: OUT, z0: COUNTER.z0, z1: COUNTER.z1, top: COUNTER.top },
  { id: 'treadmill', x0: TREADMILL.x - TREADMILL.half, x1: TREADMILL.x + TREADMILL.half, z0: TREADMILL.z0, z1: TREADMILL.z0 + TREADMILL.rail, top: TREADMILL.top },
  { id: 'weights', x0: -OUT, x1: WEIGHTS.x1, z0: WEIGHTS.z0, z1: WEIGHTS.z1, top: WEIGHTS.top },
  { id: 'shower-fore', x0: SHOWER.x - SHOWER.t / 2, x1: SHOWER.x + SHOWER.t / 2, z0: 6, z1: SHOWER.door.from, top: CEILING },
  { id: 'shower-aft', x0: SHOWER.x - SHOWER.t / 2, x1: SHOWER.x + SHOWER.t / 2, z0: SHOWER.door.to, z1: STERN_Z, top: CEILING },
  { id: 'shower-screen', x0: -OUT, x1: SHOWER.opening, z0: SHOWER.stall - 0.04, z1: SHOWER.stall + 0.04, top: 2.1 },
  { id: 'panel-life', x0: WALL_PANEL.x0, x1: WALL_PANEL.x1, ...WALL_PANEL.life, top: WALL_PANEL.top },
  { id: 'panel-engines', x0: WALL_PANEL.x0, x1: WALL_PANEL.x1, ...WALL_PANEL.engines, top: WALL_PANEL.top },
  { id: 'basin', x0: -OUT, x1: BASIN.x1, z0: BASIN.z0, z1: BASIN.z1, top: BASIN.top },
  { id: 'valves', x0: VALVES.x0, x1: OUT, z0: VALVES.z0, z1: VALVES.z1, top: VALVES.top },
  { id: 'desk', ...DESK },
  { id: 'console', x0: -CONSOLE.half, x1: CONSOLE.half, z0: BOW_Z - 1, z1: CONSOLE.z1, top: CONSOLE.top },
  ...both('side-console', SIDE_CONSOLE.inner, OUT, SIDE_CONSOLE.z0, SIDE_CONSOLE.z1, SIDE_CONSOLE.top),
  box('pilot-seat', PILOT_SEAT.x, PILOT_SEAT.z, 0.38, 1.3),
  ...REACTORS.map((r, i) => box(`reactor${i}`, r.x, r.z, REACTOR_R, CEILING)),
  box('log-screen', LOG_SCREEN.x, LOG_SCREEN.z, 0.3, 1.6),
  { id: 'chest', x0: -OUT, x1: CHEST.x + 0.55, z0: CHEST.z - 0.35, z1: CHEST.z + 0.45, top: 0.6 },
  ...CREW_SPOTS.filter((c) => c.y === 0).map((c) => box(`crew-${c.id}`, c.x, c.z, 0.22, 1.8)),
];

/** Height of the ramp (0 at the deck, falling aft) at `z`. */
export const rampHeight = (z: number) => -(z - STERN_Z) * RAMP_SLOPE;

/** Walkable height at (x, z) in the ship frame, or null when off the ship. */
export function deckHeightAt(x: number, z: number, rampLength: number): number | null {
  if (z > STERN_Z) {
    return z <= STERN_Z + rampLength && Math.abs(x) <= RAMP_HALF ? rampHeight(z) : null;
  }
  return z >= BOW_Z - WALL_T && Math.abs(x) <= hullHalfWidthAt(z) + WALL_T ? 0 : null;
}

/**
 * The walls. `y` is the height of a walker's feet above the deck; with no
 * ramp out (`rampLength` 0) the stern is shut. Returns where they may stand, or null when nothing touches them.
 */
export function confineInShip(x0: number, z0: number, y: number, radius: number, rampLength: number): { x: number; z: number } | null {
  let x = x0;
  let z = z0;
  const shut = rampLength === 0;
  if (shut && z > STERN_Z - 0.05 - radius) {
    if (z > STERN_Z + CATCH_M || y < -STEP || y > CEILING || Math.abs(x) > hullHalfWidthAt(STERN_Z) + CATCH_M) return null;
    z = STERN_Z - 0.05 - radius;
  }
  if (z > STERN_Z) {
    // Beside the ramp at deck level: a fast step that jumped the stern wall.
    if (Math.abs(x) >= RAMP_HALF + radius && z < STERN_Z + CATCH_M && y >= -STEP && y <= CEILING
      && Math.abs(x) <= hullHalfWidthAt(STERN_Z) + CATCH_M) {
      const half = hullHalfWidthAt(STERN_Z) - radius;
      return { x: Math.max(-half, Math.min(half, x)), z: STERN_Z - 0.05 - radius };
    }
    if (z > STERN_Z + rampLength || Math.abs(x) >= RAMP_HALF + radius) return null;
    const ramp = rampHeight(z);
    if (y >= ramp - STEP) {
      // On the ramp: a handrail each side where the drop is worth one.
      const railed = ramp + rampLength * RAMP_SLOPE > RAMP_RAIL_ABOVE && y < ramp + 1.5;
      if (railed && Math.abs(x) > RAMP_HALF - radius) x = Math.sign(x) * (RAMP_HALF - radius);
    } else if (ramp - y < HEADROOM) {
      x = (x < 0 ? -1 : 1) * (RAMP_HALF + radius);
    }
    return x === x0 ? null : { x, z };
  }
  // Under the ship, or over the top of her: nothing to touch.
  if (y < -STEP || y > CEILING) return null;
  if (z < BOW_Z - CATCH_M || Math.abs(x) > hullHalfWidthAt(z) + CATCH_M) return null;

  const hull = () => {
    z = Math.max(BOW_Z + radius, z);
    const half = hullHalfWidthAt(z) - radius;
    x = Math.max(-half, Math.min(half, x));
  };
  hull();
  // Twice, for a corner where one push leads into the next piece.
  for (let pass = 0; pass < 2; pass++) {
    for (const s of SOLIDS) {
      if (y >= s.top - 0.05) continue;
      const left = x - (s.x0 - radius);
      const right = s.x1 + radius - x;
      const fore = z - (s.z0 - radius);
      const aft = s.z1 + radius - z;
      if (left <= 0 || right <= 0 || fore <= 0 || aft <= 0) continue;
      const least = Math.min(left, right, fore, aft);
      if (least === left) x -= left;
      else if (least === right) x += right;
      else {
        z += least === fore ? -fore : aft;
        // Not quite lined up with the doorway: slide along to it, not stick on its edge.
        const past = s.door === undefined ? 0 : Math.abs(x) - (s.door - radius);
        if (past > 0 && past < DOOR_EASE_M) x -= Math.sign(x) * Math.min(past, DOOR_EASE_STEP_M);
      }
    }
    hull();
  }
  return x === x0 && z === z0 ? null : { x, z };
}

/** Are feet at this point of the ship frame aboard: on a deck, in the rooms or on the ramp? */
export function isInside(x: number, y: number, z: number, rampLength: number): boolean {
  const floor = z > STERN_Z ? rampHeight(z) : 0;
  if (y < floor - 0.6 || y > floor + CEILING || z < BOW_Z - 0.5 || z > STERN_Z + rampLength) return false;
  return Math.abs(x) <= (z > STERN_Z ? 1.7 : hullHalfWidthAt(z) + 0.3);
}

/** Room kept between the camera and a wall (m). */
const EYE_GAP = 0.22;

function eyeClear(x: number, z: number, shut: boolean): boolean {
  if (z > STERN_Z - EYE_GAP) return !shut && Math.abs(x) < RAMP_HALF - EYE_GAP;
  if (z < BOW_Z + EYE_GAP || Math.abs(x) > hullHalfWidthAt(z) - EYE_GAP) return false;
  return !SOLIDS.some((s) => s.top >= CEILING
    && x > s.x0 - EYE_GAP && x < s.x1 + EYE_GAP && z > s.z0 - EYE_GAP && z < s.z1 + EYE_GAP);
}

/** How far (0..1) the camera may pull back from a walker aboard at `a` towards `b` before a wall. */
export function shipCameraReach(a: { x: number; z: number }, b: { x: number; z: number }, y: number, shut = false): number {
  if (y < -STEP || y > CEILING || a.z > STERN_Z || !roomAt(a.x, a.z)) return 1;
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1));
  let clear = 0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const z = a.z + (b.z - a.z) * t;
    // Out through the open stern and down the ramp side: nothing more in the way.
    if (!shut && z > STERN_Z + WALL_T) return 1;
    if (!eyeClear(a.x + (b.x - a.x) * t, z, shut)) break;
    clear = t;
  }
  return clear;
}
