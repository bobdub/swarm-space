/**
 * gallery — the pictures on The Raven's walls: which one hangs where, in the
 * ship frame of `shipLayout.ts`. All of it is the DWMW art that already ships
 * in `public/raven/`. To hang another, add a line here; `gallery.test.ts` says
 * so if it covers a doorway, a fitting or the picture beside it.
 */
import { SCENE_ART } from '@/lib/raven/scenes';
import { portraitFor } from '@/lib/raven/portraits';
import { BULKHEADS, BULKHEAD_T, CORRIDOR_T, CORRIDOR_X, STERN_Z } from './shipLayout';

/** Every picture is as wide to its height as a cinema screen. */
export const PICTURE_ASPECT = 16 / 9;
/** How far a picture's frame reaches past it (m), and the drop to the middle of its name plate. */
export const FRAME_M = 0.06;
export const PLATE_DROP_M = 0.13;

export interface Picture {
  id: string;
  /** On its name plate. */
  title: string;
  src: string;
  /** The middle of the picture, on the face of its wall. */
  x: number;
  y: number;
  z: number;
  /** Which way it looks, about the vertical: 0 looks aft. */
  turn: number;
  width: number;
}

const AFT = 0;
const FORE = Math.PI;
const STARBOARD = Math.PI / 2;
const PORT = -Math.PI / 2;

const [BRIDGE_WALL, GALLEY_WALL, ENGINE_WALL] = BULKHEADS;
const T = BULKHEAD_T / 2;
const INNER = CORRIDOR_X - CORRIDOR_T / 2;
const OUTER = CORRIDOR_X + CORRIDOR_T / 2;

/** One of the crew: still `n` of their portraits. */
const crew = (name: string, n: number) => ({ title: name, src: portraitFor(name)!.clips[n].still });
const ship = (file: string) => `/raven/ship/${file}.webp`;

/** The crew, along the passage between the bunk rooms: port and starboard, bow to stern. */
const PASSAGE = [
  ['Captain Otto', 'Mike'],
  ['Bob the Green Cat', 'Roger'],
  ['Robert the Wizard', 'Lord Edworthy'],
  ['Storyella', 'Death'],
] as const;
const PASSAGE_Z = [-1.13, 0.31, 3.69, 5.13] as const;

export const PICTURES: readonly Picture[] = [
  // Bridge, either side of the gauges and the clock. Botty hangs over his own chest.
  { id: 'botty', ...crew('Botty', 0), x: -3.35, y: 1.9, z: BRIDGE_WALL - T, turn: FORE, width: 1.5 },
  { id: 'at-the-controls', title: 'At the Controls', src: SCENE_ART.milestone.src, x: 3.35, y: 1.9, z: BRIDGE_WALL - T, turn: FORE, width: 1.7 },
  // Galley, across the door from the calendar, and both sides of the way aft.
  { id: 'flower-song', title: 'Flower Song', src: SCENE_ART.flower.src, x: -2.6, y: 1.97, z: BRIDGE_WALL + T, turn: AFT, width: 2.4 },
  { id: 'out-of-the-vortex', title: 'Out of the Vortex', src: SCENE_ART.morning.src, x: -2.75, y: 1.95, z: GALLEY_WALL - T, turn: FORE, width: 2.5 },
  { id: 'tavern', title: 'The Tavern', src: SCENE_ART.tavern.src, x: 2.75, y: 1.95, z: GALLEY_WALL - T, turn: FORE, width: 2.5 },
  // The passage.
  ...PASSAGE.flatMap((pair, i) => pair.map((name, k): Picture => ({
    id: `crew-${portraitFor(name)!.id}`, ...crew(name, name === 'Lord Edworthy' ? 1 : 0),
    x: k ? INNER : -INNER, y: 1.87, z: PASSAGE_Z[i], turn: k ? PORT : STARBOARD, width: 1.2,
  }))),
  // Bunk rooms.
  { id: 'coming-aboard', title: 'Coming Aboard', src: SCENE_ART.boarding.src, x: -2.75, y: 1.95, z: GALLEY_WALL + T, turn: AFT, width: 2.3 },
  { id: 'edworthy-mirror', title: 'A Man of Taste', src: portraitFor('Lord Edworthy')!.clips[0].still, x: -2.6, y: 1.95, z: ENGINE_WALL - T, turn: FORE, width: 1.8 },
  { id: 'vortex', title: 'The Way Through', src: ship('vortex'), x: -OUTER, y: 1.94, z: -0.45, turn: PORT, width: 1.8 },
  { id: 'umbrella', title: 'Lost Umbrella', src: ship('umbrella'), x: OUTER, y: 1.94, z: -0.45, turn: STARBOARD, width: 1.8 },
  { id: 'cruise', title: 'Homeward', src: SCENE_ART.homecoming.src, x: OUTER, y: 1.94, z: 4.42, turn: STARBOARD, width: 1.8 },
  { id: 'words', title: 'The Argument', src: portraitFor('Roger')!.clips[1].still, x: -OUTER, y: 1.94, z: 4.42, turn: PORT, width: 1.8 },
  // Engine room and shower. Bob has never cared for water.
  { id: 'mike-at-work', title: 'Night Shift', src: portraitFor('Mike')!.clips[1].still, x: 2.6, y: 1.9, z: ENGINE_WALL + T, turn: AFT, width: 1.9 },
  { id: 'golden-gate', title: 'The Golden Gate', src: '/raven/scenes/bridge-portal.webp', x: 3.3, y: 1.9, z: STERN_Z, turn: FORE, width: 1.3 },
  { id: 'bob-bath', title: 'Bath Time', src: portraitFor('Bob')!.clips[2].still, x: -2.85, y: 1.9, z: ENGINE_WALL + T, turn: AFT, width: 1.4 },
];
